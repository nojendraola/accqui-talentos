// AI Review Engine — Volume 5, System 1.
// Server-only. Uses Claude to score a candidate's application against the
// Accqui hiring rubric. This module ASSISTS a human reviewer; it never makes
// the hire/reject decision.
//
// Do NOT import this from a client component — it reads ANTHROPIC_API_KEY.
// (No `server-only` guard: that package isn't installed in this repo. This
// module is only imported from the server-side route handler.)

import Anthropic from "@anthropic-ai/sdk";

// Current Sonnet. Kept in one place so callers can record which model scored.
const MODEL = "claude-sonnet-4-5";

// ---------------------------------------------------------------------------
// Rubric (total /100). Each dimension has a fixed maximum; the model is asked
// to score within these bounds and we clamp defensively after parsing.
//   Ownership          /20  — takes responsibility, drives things to done
//   Execution          /20  — ships real work, evidence of output/craft
//   Communication      /15  — clear, structured, honest writing
//   Curiosity          /15  — asks good questions, learns, digs in
//   Mission Alignment  /10  — genuine pull toward the renting problem
//   Creativity         /10  — original thinking, non-obvious ideas
//   Reliability        /10  — consistency, follow-through, low-drama
// ---------------------------------------------------------------------------
const SCORE_BOUNDS = {
  ownership: 20,
  execution: 20,
  communication: 15,
  curiosity: 15,
  mission_alignment: 10,
  creativity: 10,
  reliability: 10,
} as const;

type ScoreKey = keyof typeof SCORE_BOUNDS;

export interface ReviewResult {
  ownership: number; // 0-20
  execution: number; // 0-20
  communication: number; // 0-15
  curiosity: number; // 0-15
  mission_alignment: number; // 0-10
  creativity: number; // 0-10
  reliability: number; // 0-10
  summary: string;
  strengths: string[];
  weaknesses: string[];
  recommended_role: string;
  suggested_questions: string[];
  risks: string[];
}

// The single tool we force the model to call. Forcing tool use guarantees a
// structured, schema-validated payload — we never parse free-form prose.
const REVIEW_TOOL_NAME = "submit_candidate_review";

const REVIEW_TOOL: Anthropic.Tool = {
  name: REVIEW_TOOL_NAME,
  description:
    "Submit a structured, evidence-based assessment of a candidate's application. " +
    "You assist a human reviewer and must never imply a final hire/reject decision.",
  input_schema: {
    type: "object",
    properties: {
      ownership: {
        type: "integer",
        minimum: 0,
        maximum: 20,
        description:
          "Ownership score out of 20. Takes responsibility and drives work to completion.",
      },
      execution: {
        type: "integer",
        minimum: 0,
        maximum: 20,
        description:
          "Execution score out of 20. Evidence of shipping real work and craft.",
      },
      communication: {
        type: "integer",
        minimum: 0,
        maximum: 15,
        description:
          "Communication score out of 15. Clear, structured, honest writing.",
      },
      curiosity: {
        type: "integer",
        minimum: 0,
        maximum: 15,
        description:
          "Curiosity score out of 15. Asks good questions, learns, digs into problems.",
      },
      mission_alignment: {
        type: "integer",
        minimum: 0,
        maximum: 10,
        description:
          "Mission alignment score out of 10. Genuine pull toward the renting problem.",
      },
      creativity: {
        type: "integer",
        minimum: 0,
        maximum: 10,
        description:
          "Creativity score out of 10. Original, non-obvious thinking.",
      },
      reliability: {
        type: "integer",
        minimum: 0,
        maximum: 10,
        description:
          "Reliability score out of 10. Consistency, follow-through, low-drama delivery.",
      },
      summary: {
        type: "string",
        description:
          "A concise (2-4 sentence) evidence-based summary for the human reviewer. British spelling.",
      },
      strengths: {
        type: "array",
        items: { type: "string" },
        description: "Specific strengths drawn from the candidate's answers.",
      },
      weaknesses: {
        type: "array",
        items: { type: "string" },
        description:
          "Specific gaps or concerns drawn from the answers (not generic filler).",
      },
      recommended_role: {
        type: "string",
        description:
          "The single role this candidate looks best suited to. Prefer one of the roles they expressed interest in.",
      },
      suggested_questions: {
        type: "array",
        items: { type: "string" },
        description:
          "3 to 5 sharp interview questions tailored to this specific candidate.",
      },
      risks: {
        type: "array",
        items: { type: "string" },
        description:
          "Genuine concerns a reviewer should probe, or an empty array if none.",
      },
    },
    required: [
      "ownership",
      "execution",
      "communication",
      "curiosity",
      "mission_alignment",
      "creativity",
      "reliability",
      "summary",
      "strengths",
      "weaknesses",
      "recommended_role",
      "suggested_questions",
      "risks",
    ],
  },
};

const SYSTEM_PROMPT = `You are an expert hiring assistant for Accqui, a company building "the Truth Layer for Renting" — independent, verifiable infrastructure that makes the rental market honest for tenants, landlords and agents alike.

You are screening candidates who applied to help build it. Score each candidate against this rubric (total out of 100):
- Ownership /20 — takes responsibility and drives work to completion.
- Execution /20 — evidence of shipping real work, with craft.
- Communication /15 — clear, structured, honest writing.
- Curiosity /15 — asks good questions, learns, digs into problems.
- Mission Alignment /10 — a genuine pull toward fixing the renting problem.
- Creativity /10 — original, non-obvious thinking.
- Reliability /10 — consistency, follow-through, low-drama delivery.

Be fair, evidence-based and concise. Ground every judgement in what the candidate actually wrote — do not invent qualities they did not demonstrate, and do not penalise a brief but substantive answer for length alone.

CRITICAL: You ASSIST a human reviewer. You never make the hire or reject decision, and you must not phrase anything as a final verdict. Choose recommended_role from the roles the candidate expressed interest in wherever possible. Provide 3 to 5 sharp, candidate-specific interview questions. List genuine risks only — use an empty array if there are none.

Use British spelling throughout. Always respond by calling the ${REVIEW_TOOL_NAME} tool — never with prose.`;

// Defensive: coerce a model-provided score into a valid integer within bounds.
function clampScore(value: unknown, key: ScoreKey): number {
  const max = SCORE_BOUNDS[key];
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(max, Math.round(n)));
}

// Defensive: coerce arbitrary model output into a clean string array.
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

function buildUserMessage(input: {
  fullName: string;
  roleInterests: string[];
  answers: { question_key: string; answer: string; step: number }[];
}): string {
  const roles =
    input.roleInterests.length > 0
      ? input.roleInterests.join(", ")
      : "(none specified)";

  // Group answers by step for readability, in step order.
  const sorted = [...input.answers].sort(
    (a, b) => a.step - b.step || a.question_key.localeCompare(b.question_key),
  );

  const answerBlock =
    sorted.length > 0
      ? sorted
          .map(
            (a) =>
              `[Step ${a.step}] ${a.question_key}:\n${a.answer || "(left blank)"}`,
          )
          .join("\n\n")
      : "(the candidate submitted no answers)";

  return `Candidate name: ${input.fullName}
Roles they expressed interest in: ${roles}

Their application answers follow. Each is labelled with its step and question key.

${answerBlock}

Assess this candidate against the rubric and submit your review via the ${REVIEW_TOOL_NAME} tool.`;
}

/**
 * Score a single candidate's application with Claude.
 * Throws if ANTHROPIC_API_KEY is missing or the model fails to return a tool
 * call — callers (the route handler) translate those into HTTP responses.
 */
export async function reviewCandidate(input: {
  fullName: string;
  roleInterests: string[];
  answers: { question_key: string; answer: string; step: number }[];
}): Promise<{
  result: ReviewResult;
  model: string;
  promptTokens: number;
  completionTokens: number;
}> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    // The route handler checks this first and returns 503; this guard keeps the
    // function safe if called directly.
    throw new Error("ANTHROPIC_API_KEY is not set");
  }

  const client = new Anthropic({ apiKey });

  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 2048,
    system: SYSTEM_PROMPT,
    tools: [REVIEW_TOOL],
    // Force the model to call our tool so output is always structured.
    tool_choice: { type: "tool", name: REVIEW_TOOL_NAME },
    messages: [{ role: "user", content: buildUserMessage(input) }],
  });

  const toolUse = response.content.find(
    (block): block is Anthropic.ToolUseBlock =>
      block.type === "tool_use" && block.name === REVIEW_TOOL_NAME,
  );

  if (!toolUse) {
    throw new Error("Model did not return a structured review");
  }

  // toolUse.input is `unknown` per the SDK; treat it as a loose record and
  // validate/clamp each field defensively rather than trusting the shape.
  const raw = toolUse.input as Record<string, unknown>;

  const result: ReviewResult = {
    ownership: clampScore(raw.ownership, "ownership"),
    execution: clampScore(raw.execution, "execution"),
    communication: clampScore(raw.communication, "communication"),
    curiosity: clampScore(raw.curiosity, "curiosity"),
    mission_alignment: clampScore(raw.mission_alignment, "mission_alignment"),
    creativity: clampScore(raw.creativity, "creativity"),
    reliability: clampScore(raw.reliability, "reliability"),
    summary: toText(raw.summary),
    strengths: toStringArray(raw.strengths),
    weaknesses: toStringArray(raw.weaknesses),
    recommended_role: toText(raw.recommended_role),
    suggested_questions: toStringArray(raw.suggested_questions),
    risks: toStringArray(raw.risks),
  };

  return {
    result,
    model: response.model,
    promptTokens: response.usage.input_tokens,
    completionTokens: response.usage.output_tokens,
  };
}
