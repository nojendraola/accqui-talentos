// Interview Summary Engine — INTERNAL admin tooling (advisory only).
// Server-only. Uses Claude to produce a structured summary of an interview
// transcript for the hiring team. This ASSISTS a human; it NEVER makes the
// hire/reject decision, and its output is NEVER shown to the candidate.
//
// Do NOT import this from a client component — it reads ANTHROPIC_API_KEY.
// Mirrors the structure of src/lib/ai/review.ts (forced tool-use, defensive
// coercion) so the codebase has one AI pattern.

import Anthropic from "@anthropic-ai/sdk";

const MODEL = "claude-sonnet-4-5";

export interface InterviewSummaryResult {
  summary: string;
  strengths: string[];
  weaknesses: string[];
  risk_flags: string[];
  recommended_next_step: string;
  suggested_follow_up_questions: string[];
  score: number; // 0-100, advisory only — never decides the outcome
}

export interface InterviewSummaryInput {
  candidateName: string;
  roleAppliedFor: string;
  transcript: string;
  applicationAnswers?: { question_key: string; answer: string; step: number }[];
  interviewerNotes?: string;
  scorecard?: { label: string; score: number | null }[] | null;
}

const TOOL_NAME = "submit_interview_summary";

const TOOL: Anthropic.Tool = {
  name: TOOL_NAME,
  description:
    "Submit a structured, evidence-based INTERNAL summary of a candidate interview " +
    "for the hiring team. Advisory only — you never make or imply a final decision.",
  input_schema: {
    type: "object",
    properties: {
      summary: {
        type: "string",
        description:
          "A 3-6 sentence, evidence-based summary of how the interview went, written for the internal hiring team. British spelling.",
      },
      strengths: {
        type: "array",
        items: { type: "string" },
        description: "Specific strengths shown in the interview, grounded in the transcript.",
      },
      weaknesses: {
        type: "array",
        items: { type: "string" },
        description:
          "Specific gaps or concerns from the interview (not generic filler). Empty array if none.",
      },
      risk_flags: {
        type: "array",
        items: { type: "string" },
        description:
          "Genuine risks a reviewer should probe (e.g. availability, commitment, inconsistency). Empty array if none.",
      },
      recommended_next_step: {
        type: "string",
        description:
          "A suggested next step for the TEAM to weigh (e.g. 'a second technical conversation', 'reference check'). Advice, not a decision.",
      },
      suggested_follow_up_questions: {
        type: "array",
        items: { type: "string" },
        description: "3 to 5 sharp follow-up questions tailored to this specific candidate.",
      },
      score: {
        type: "integer",
        minimum: 0,
        maximum: 100,
        description:
          "An overall advisory interview score out of 100. This NEVER decides the outcome; it only helps a human compare notes.",
      },
    },
    required: [
      "summary",
      "strengths",
      "weaknesses",
      "risk_flags",
      "recommended_next_step",
      "suggested_follow_up_questions",
      "score",
    ],
  },
};

const SYSTEM_PROMPT = `You are an expert hiring assistant for Accqui, a company building "the Truth Layer for Renting" — independent, verifiable infrastructure that makes the rental market honest for tenants, landlords and agents alike.

You are summarising a recorded interview for the INTERNAL hiring team. Produce a fair, concise, evidence-based summary grounded ONLY in the material provided (the transcript, and any application answers, interviewer notes, or scorecard given). Do not invent things the candidate did not say. If the transcript is short or partial, say so plainly and base your summary on what is available.

CRITICAL RULES:
- You ASSIST a human reviewer. You NEVER make the hire or reject decision, and you must not phrase anything as a final verdict. "recommended_next_step" is advice for the team to weigh — never an instruction or a decision.
- This summary is INTERNAL ONLY and will never be shown to the candidate.
- List genuine risks only (use an empty array if there are none). Do not speculate about protected characteristics, health, immigration status, or anything not evidenced in the material.
- Use British spelling throughout. Always respond by calling the ${TOOL_NAME} tool — never with prose.`;

function clampScore0to100(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

function toText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function buildUserMessage(input: InterviewSummaryInput): string {
  const parts: string[] = [
    `Candidate name: ${input.candidateName || "(unknown)"}`,
    `Role applied for: ${input.roleAppliedFor || "(unspecified)"}`,
    "",
  ];

  if (input.applicationAnswers && input.applicationAnswers.length > 0) {
    const sorted = [...input.applicationAnswers].sort(
      (a, b) => a.step - b.step || a.question_key.localeCompare(b.question_key),
    );
    parts.push(
      "--- Their application answers (for context) ---",
      sorted
        .map((a) => `[Step ${a.step}] ${a.question_key}:\n${a.answer || "(left blank)"}`)
        .join("\n\n"),
      "",
    );
  }

  if (input.interviewerNotes && input.interviewerNotes.trim()) {
    parts.push("--- Interviewer notes ---", input.interviewerNotes.trim(), "");
  }

  if (input.scorecard && input.scorecard.length > 0) {
    parts.push(
      "--- Interviewer scorecard ---",
      input.scorecard
        .map((s) => `${s.label}: ${s.score == null ? "—" : s.score}`)
        .join("\n"),
      "",
    );
  }

  parts.push(
    "--- Interview transcript ---",
    input.transcript.trim() || "(no transcript text was provided)",
    "",
    `Summarise this interview for the internal hiring team and submit it via the ${TOOL_NAME} tool.`,
  );

  return parts.join("\n");
}

/**
 * Summarise one interview transcript with Claude (internal/advisory).
 * Throws if ANTHROPIC_API_KEY is missing or the model fails to return a tool
 * call — the route handler translates those into HTTP responses.
 */
export async function summariseInterview(input: InterviewSummaryInput): Promise<{
  result: InterviewSummaryResult;
  model: string;
  promptTokens: number;
  completionTokens: number;
}> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error("ANTHROPIC_API_KEY is not set");
  }

  const client = new Anthropic({ apiKey });

  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 2048,
    system: SYSTEM_PROMPT,
    tools: [TOOL],
    tool_choice: { type: "tool", name: TOOL_NAME },
    messages: [{ role: "user", content: buildUserMessage(input) }],
  });

  const toolUse = response.content.find(
    (block): block is Anthropic.ToolUseBlock =>
      block.type === "tool_use" && block.name === TOOL_NAME,
  );
  if (!toolUse) {
    throw new Error("Model did not return a structured interview summary");
  }

  const raw = toolUse.input as Record<string, unknown>;

  const result: InterviewSummaryResult = {
    summary: toText(raw.summary),
    strengths: toStringArray(raw.strengths),
    weaknesses: toStringArray(raw.weaknesses),
    risk_flags: toStringArray(raw.risk_flags),
    recommended_next_step: toText(raw.recommended_next_step),
    suggested_follow_up_questions: toStringArray(raw.suggested_follow_up_questions),
    score: clampScore0to100(raw.score),
  };

  return {
    result,
    model: response.model,
    promptTokens: response.usage.input_tokens,
    completionTokens: response.usage.output_tokens,
  };
}
