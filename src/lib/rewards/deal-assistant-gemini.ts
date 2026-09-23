import type { GoogleGenAI } from "@google/genai";
import {
  buildDealAnalysisPrompt,
  isDealAssistantEnabled,
  normalizeDealAnalysis,
  type DealAnalysisRequest,
  type DealAnalysisResult,
} from "./deal-assistant";

export const DEAL_ASSISTANT_GEMINI_MODEL = "gemini-3.5-flash" as const;
export const DEAL_ASSISTANT_GEMINI_LOCATION = "europe-west2" as const;
export const DEAL_ASSISTANT_TIMEOUT_MS = 15_000;

const responseSchema = {
  type: "OBJECT",
  additionalProperties: false,
  required: [
    "title", "description", "type", "discountPercent", "pointsBonus", "cashbackPence",
    "pointsCost", "validFrom", "validTo", "maxRedemptions", "redemptionLimitPerMember",
    "voucherValidityMinutes", "terms", "eligibleDays", "warnings", "confidence",
  ],
  properties: {
    title: { type: ["STRING", "NULL"] },
    description: { type: ["STRING", "NULL"] },
    type: { type: ["STRING", "NULL"], enum: ["discount", "points_bonus", "cashback", "gift", null] },
    discountPercent: { type: ["NUMBER", "NULL"] },
    pointsBonus: { type: ["NUMBER", "NULL"] },
    cashbackPence: { type: ["NUMBER", "NULL"] },
    pointsCost: { type: ["NUMBER", "NULL"], description: "Always null. Accqui decides points." },
    validFrom: { type: ["STRING", "NULL"] },
    validTo: { type: ["STRING", "NULL"] },
    maxRedemptions: { type: ["NUMBER", "NULL"] },
    redemptionLimitPerMember: { type: ["NUMBER", "NULL"] },
    voucherValidityMinutes: { type: ["NUMBER", "NULL"] },
    terms: { type: ["STRING", "NULL"] },
    eligibleDays: {
      anyOf: [
        { type: "ARRAY", items: { type: "STRING" } },
        { type: "NULL" },
      ],
    },
    warnings: { type: "ARRAY", items: { type: "STRING" } },
    confidence: { type: "NUMBER", minimum: 0, maximum: 1 },
  },
} as const;

export interface DealAssistantGeminiResponse {
  text?: string;
  candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string }> } }>;
  promptFeedback?: { blockReason?: string };
}

export interface DealAssistantGeminiTransport {
  generate(prompt: string, signal: AbortSignal): Promise<DealAssistantGeminiResponse>;
}

export interface DealAssistantGeminiOptions {
  project?: string;
  env?: Readonly<Record<string, string | undefined>>;
  transport?: DealAssistantGeminiTransport;
  timeoutMs?: number;
}

export class DealAssistantUnavailableError extends Error {
  constructor(readonly code: "DISABLED" | "MISCONFIGURED" | "TIMEOUT" | "PROVIDER_FAILURE" | "INVALID_RESPONSE") {
    super("Deal analysis is currently unavailable.");
  }
}

function responseText(response: DealAssistantGeminiResponse): string | null {
  if (typeof response.text === "string" && response.text.trim()) return response.text;
  const joined = response.candidates?.flatMap((candidate) => candidate.content?.parts ?? [])
    .map((part) => part.text ?? "").join("").trim();
  return joined || null;
}

function vertexTransport(project: string): DealAssistantGeminiTransport {
  let client: GoogleGenAI | null = null;
  async function getClient(): Promise<GoogleGenAI> {
    if (!client) {
      const { GoogleGenAI } = await import("@google/genai");
      client = new GoogleGenAI({
        vertexai: true,
        project,
        location: DEAL_ASSISTANT_GEMINI_LOCATION,
      });
    }
    return client;
  }

  return {
    async generate(prompt, signal) {
      const ai = await getClient();
      return await ai.models.generateContent({
        model: DEAL_ASSISTANT_GEMINI_MODEL,
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        config: {
          temperature: 0,
          topP: 1,
          candidateCount: 1,
          maxOutputTokens: 8_192,
          responseMimeType: "application/json",
          // Use the SDK's native JSON Schema field. This preserves nullable
          // unions instead of translating them into the narrower Vertex
          // `Schema` dialect.
          responseJsonSchema: responseSchema,
          thinkingConfig: { thinkingLevel: "LOW" as never },
          abortSignal: signal,
          httpOptions: { timeout: DEAL_ASSISTANT_TIMEOUT_MS },
        },
      }) as unknown as DealAssistantGeminiResponse;
    },
  };
}

export async function analyzeDealWithGemini(
  input: DealAnalysisRequest,
  options: DealAssistantGeminiOptions = {},
): Promise<DealAnalysisResult> {
  const env = options.env ?? process.env;
  if (!isDealAssistantEnabled(env)) throw new DealAssistantUnavailableError("DISABLED");

  const project = options.project?.trim()
    || env.GOOGLE_CLOUD_PROJECT?.trim()
    || env.GCLOUD_PROJECT?.trim();
  if (!project && !options.transport) throw new DealAssistantUnavailableError("MISCONFIGURED");

  const prompt = buildDealAnalysisPrompt(input);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEAL_ASSISTANT_TIMEOUT_MS);

  try {
    const response = await (options.transport ?? vertexTransport(project!)).generate(prompt, controller.signal);
    if (response.promptFeedback?.blockReason || response.candidates?.[0]?.finishReason !== "STOP") {
      throw new DealAssistantUnavailableError("INVALID_RESPONSE");
    }
    const output = responseText(response);
    if (!output) throw new DealAssistantUnavailableError("INVALID_RESPONSE");
    try {
      return normalizeDealAnalysis(JSON.parse(output) as unknown);
    } catch (error) {
      if (error instanceof DealAssistantUnavailableError) throw error;
      throw new DealAssistantUnavailableError("INVALID_RESPONSE");
    }
  } catch (error) {
    if (error instanceof DealAssistantUnavailableError) throw error;
    if (controller.signal.aborted) throw new DealAssistantUnavailableError("TIMEOUT");
    throw new DealAssistantUnavailableError("PROVIDER_FAILURE");
  } finally {
    clearTimeout(timeout);
  }
}
