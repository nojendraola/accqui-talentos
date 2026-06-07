// Candidate Feedback Engine — CANDIDATE-FACING (must be admin-approved + safety-
// checked before it is ever sent). Server-only. Uses Claude to draft warm,
// specific, constructive feedback for a candidate who interviewed but was not
// selected. A human edits, a safety check runs, a super-admin approves and sends.
//
// Do NOT import this from a client component — it reads ANTHROPIC_API_KEY.

import Anthropic from "@anthropic-ai/sdk";

const MODEL = "claude-sonnet-4-5";

export interface CandidateFeedbackResult {
  feedback_summary: string;
  thank_you_message: string;
  what_went_well: string[];
  strengths: string[];
  improvement_areas: string[];
  role_specific_feedback: string;
  communication_feedback: string;
  suggested_next_steps: string[];
  recommended_learning_areas: string[];
  recommended_resources: string[];
  future_fit_note: string;
  encouragement: string;
  email_version: string;
}

export interface CandidateFeedbackInput {
  candidateName: string;
  roleAppliedFor: string;
  applicationAnswers?: { question_key: string; answer: string; step: number }[];
  interviewTranscript: string;
  interviewerNotes?: string;
  scorecard?: { label: string; score: number | null }[] | null;
  finalDecision: string; // e.g. "not_selected" | "rejected"
  internalAiSummary?: string;
  includeScores?: boolean; // default false — never mention internal scores unless explicitly enabled
}

const TOOL_NAME = "submit_candidate_feedback";

const TOOL: Anthropic.Tool = {
  name: TOOL_NAME,
  description:
    "Submit warm, specific, constructive feedback to share with a candidate who interviewed but was not selected.",
  input_schema: {
    type: "object",
    properties: {
      feedback_summary: {
        type: "string",
        description: "A short (2-3 sentence) warm summary of the feedback, candidate-facing.",
      },
      thank_you_message: {
        type: "string",
        description: "A genuine thank-you for their time and effort in the process.",
      },
      what_went_well: {
        type: "array",
        items: { type: "string" },
        description: "Specific things that went well in the interview, grounded in what they actually said.",
      },
      strengths: {
        type: "array",
        items: { type: "string" },
        description: "Genuine strengths noticed, specific to this candidate.",
      },
      improvement_areas: {
        type: "array",
        items: { type: "string" },
        description: "Constructive, kind, specific areas to build — framed as growth, never as failure.",
      },
      role_specific_feedback: {
        type: "string",
        description: "Feedback specific to the role they applied for and what that role needs.",
      },
      communication_feedback: {
        type: "string",
        description: "Kind, practical feedback on how they communicated (e.g. structure, examples).",
      },
      suggested_next_steps: {
        type: "array",
        items: { type: "string" },
        description: "Practical, actionable next steps the candidate can take.",
      },
      recommended_learning_areas: {
        type: "array",
        items: { type: "string" },
        description: "Topics/skills worth developing, tailored to them.",
      },
      recommended_resources: {
        type: "array",
        items: { type: "string" },
        description: "Optional general resources/approaches (e.g. 'the STAR method for structuring examples'). No fabricated links.",
      },
      future_fit_note: {
        type: "string",
        description: "A warm, honest note about possible future fit — WITHOUT promising any future role.",
      },
      encouragement: {
        type: "string",
        description: "A sincere, human note of encouragement.",
      },
      email_version: {
        type: "string",
        description:
          "A complete, ready-to-send email body (plain text) that weaves the above into a warm, well-structured message. British spelling. No subject line.",
      },
    },
    required: [
      "feedback_summary",
      "thank_you_message",
      "what_went_well",
      "strengths",
      "improvement_areas",
      "role_specific_feedback",
      "communication_feedback",
      "suggested_next_steps",
      "recommended_learning_areas",
      "recommended_resources",
      "future_fit_note",
      "encouragement",
      "email_version",
    ],
  },
};

// The non-negotiable safety rules, encoded directly into the system prompt.
const SYSTEM_PROMPT = `You are writing personalised, constructive feedback for a candidate who interviewed at Accqui (a company building "the Truth Layer for Renting") but was not selected this time. Most companies send candidates nothing after an interview. Accqui chooses to give thoughtful feedback that genuinely helps the person improve and leaves them respecting the company.

Your feedback must be: respectful, direct, useful, specific, encouraging, human and non-judgemental. Ground every point in what the candidate ACTUALLY said in their interview, application answers, the interviewer's notes, or the scorecard. Never invent achievements or claims they did not make.

YOU MUST NEVER:
- Mention any internal score, rating, rubric, percentage or ranking.
- Mention that AI, an algorithm, or a model was involved in any way.
- Reveal or paraphrase internal interviewer notes, risk flags, or internal decision reasoning.
- Compare them to other candidates ("other candidates were stronger", etc.).
- Make assumptions about protected characteristics (race, ethnicity, religion, age, sex/gender, sexual orientation, disability, pregnancy/maternity, marital status, nationality).
- Make medical, immigration, legal or other sensitive personal assumptions.
- Use harsh, dismissive, or legally risky wording (no "you weren't good enough", no "you failed").
- Promise or imply they will definitely get a future role ("you'll definitely be hired", "we'll have a place for you").
- Fabricate anything — including resources or links. Keep resources general and real (e.g. naming a well-known method, not a made-up URL).

TONE EXAMPLES — good: "Your answers showed strong curiosity and a genuine interest in solving renter problems. The strongest part of your interview was how you explained your personal motivation." Good improvement: "One area to build is giving more structured examples — in future interviews, try the STAR method (situation, task, action, result) so interviewers can see the impact of your work." BAD: "You were not strong enough for this role." BAD: "Other candidates were better." BAD: "The score was low."

If the transcript is limited, say the feedback is based on the available notes only, and keep it honest rather than padded. Use British spelling throughout. Always respond by calling the ${TOOL_NAME} tool — never with prose.`;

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

function buildUserMessage(input: CandidateFeedbackInput): string {
  const parts: string[] = [
    `Candidate name: ${input.candidateName || "(unknown)"}`,
    `Role applied for: ${input.roleAppliedFor || "(unspecified)"}`,
    `Final decision: not selected after interview.`,
    "",
    "Write candidate-facing feedback. Remember: this person will READ everything you write. " +
      (input.includeScores
        ? "(Internal scores MAY be referenced in general terms because an admin explicitly enabled it — but still never mention AI.)"
        : "Do NOT mention any internal scores or AI involvement."),
    "",
  ];

  if (input.applicationAnswers && input.applicationAnswers.length > 0) {
    const sorted = [...input.applicationAnswers].sort(
      (a, b) => a.step - b.step || a.question_key.localeCompare(b.question_key),
    );
    parts.push(
      "--- Their application answers ---",
      sorted
        .map((a) => `[Step ${a.step}] ${a.question_key}:\n${a.answer || "(left blank)"}`)
        .join("\n\n"),
      "",
    );
  }

  // Internal-only context: the model may USE this to be specific, but must NOT
  // quote or reveal it. The prompt forbids leaking notes/risk flags/AI summary.
  if (input.interviewerNotes && input.interviewerNotes.trim()) {
    parts.push(
      "--- Interviewer notes (INTERNAL — use to be specific, never quote or reveal) ---",
      input.interviewerNotes.trim(),
      "",
    );
  }
  if (input.internalAiSummary && input.internalAiSummary.trim()) {
    parts.push(
      "--- Internal interview summary (INTERNAL — use to be specific, never reveal it exists or that AI was involved) ---",
      input.internalAiSummary.trim(),
      "",
    );
  }
  if (input.scorecard && input.scorecard.length > 0) {
    parts.push(
      "--- Interviewer scorecard (INTERNAL — do not mention scores unless explicitly enabled) ---",
      input.scorecard.map((s) => `${s.label}: ${s.score == null ? "—" : s.score}`).join("\n"),
      "",
    );
  }

  parts.push(
    "--- Interview transcript ---",
    input.interviewTranscript.trim() || "(no transcript text was provided — base feedback on the application and any notes, and say so honestly)",
    "",
    `Draft the candidate feedback and submit it via the ${TOOL_NAME} tool.`,
  );

  return parts.join("\n");
}

/**
 * Draft candidate-facing interview feedback with Claude. The output is a DRAFT:
 * it must be human-edited, safety-checked, super-admin-approved, and sent — never
 * sent automatically. Throws if ANTHROPIC_API_KEY is missing or no tool call.
 */
export async function generateCandidateFeedback(
  input: CandidateFeedbackInput,
): Promise<{
  result: CandidateFeedbackResult;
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
    max_tokens: 3072,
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
    throw new Error("Model did not return structured candidate feedback");
  }

  const raw = toolUse.input as Record<string, unknown>;

  const result: CandidateFeedbackResult = {
    feedback_summary: toText(raw.feedback_summary),
    thank_you_message: toText(raw.thank_you_message),
    what_went_well: toStringArray(raw.what_went_well),
    strengths: toStringArray(raw.strengths),
    improvement_areas: toStringArray(raw.improvement_areas),
    role_specific_feedback: toText(raw.role_specific_feedback),
    communication_feedback: toText(raw.communication_feedback),
    suggested_next_steps: toStringArray(raw.suggested_next_steps),
    recommended_learning_areas: toStringArray(raw.recommended_learning_areas),
    recommended_resources: toStringArray(raw.recommended_resources),
    future_fit_note: toText(raw.future_fit_note),
    encouragement: toText(raw.encouragement),
    email_version: toText(raw.email_version),
  };

  return {
    result,
    model: response.model,
    promptTokens: response.usage.input_tokens,
    completionTokens: response.usage.output_tokens,
  };
}
