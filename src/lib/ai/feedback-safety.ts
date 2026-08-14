// Candidate Feedback Safety Validator — the guardrail before feedback is sent.
// Server-only. Two independent layers:
//   1. Deterministic scan: fast keyword/regex checks for the things candidate
//      feedback must NEVER contain (internal scores, AI mentions, risk flags,
//      other-candidate comparisons, harsh/overpromising/discriminatory wording).
//   2. AI classifier: a Claude pass that catches subtler issues and proposes
//      kinder rewrites.
//
// A report can only be marked `passed` when BOTH layers ran and found nothing.
// With no model provider configured the AI layer can't run, so `aiChecked` is
// false and the route must treat a clean result as `needs_review`, never
// `passed`.
//
// Do NOT import from a client component — it reads model credentials.

// Type-only: the client and its model are built together by the seam.
import type Anthropic from "@anthropic-ai/sdk";
import { isTalentAiConfigured, resolveTalentAi } from "./provider";

export interface SafetyResult {
  /** True only when no issues were found by the layers that ran. */
  safe: boolean;
  /** Whether the AI layer actually ran (false when no API key). */
  aiChecked: boolean;
  issues: string[];
  flagged_phrases: string[];
  suggested_rewrites: string[];
}

interface DeterministicHit {
  issue: string;
  phrase: string;
}

// Each rule: a human-readable issue + a pattern. The first capturing group (or
// the whole match) is recorded as the flagged phrase.
const RULES: { issue: string; pattern: RegExp }[] = [
  {
    issue: "Mentions an internal score, rating, rubric or ranking.",
    pattern:
      /\b(scored?|rating|rated|rubric|percentile|ranking|ranked|\d+\s*\/\s*\d+|out of (?:ten|100|\d+))\b/gi,
  },
  {
    issue: "Reveals that AI / an algorithm / a model was involved.",
    pattern:
      /\b(a\.?i\.?|artificial intelligence|algorithm(?:ically)?|machine learning|language model|the model|automated (?:system|score|assessment))\b/gi,
  },
  {
    issue: "Leaks internal risk-flag language.",
    pattern: /\b(risk[-\s]?flags?|red[-\s]?flags?)\b/gi,
  },
  {
    issue: "Compares the candidate to other candidates.",
    pattern:
      /\b((?:other|stronger|better|the other) (?:candidates?|applicants?)|compared to (?:other|the other)|than (?:other|the other) (?:candidates?|applicants?))\b/gi,
  },
  {
    issue: "Promises or implies a guaranteed future role.",
    pattern:
      /\b(you('|\s+wi)ll definitely (?:be hired|get|have)|guarantee(?:d|s)?|we will (?:definitely )?hire you|a (?:job|role|place) is yours|certainly have a (?:role|job)|promise you a (?:role|job|place))\b/gi,
  },
  {
    issue: "Uses harsh, dismissive or legally risky wording.",
    pattern:
      /\b(not (?:good|strong) enough|you (?:failed|weren'?t good)|weren'?t strong enough|inadequate|incompeten(?:t|ce)|poor performance|a poor fit)\b/gi,
  },
  {
    issue: "References a protected characteristic or sensitive personal assumption — review carefully.",
    pattern:
      /\b(rac(?:e|ial)|ethnic(?:ity)?|religio(?:n|us)|disab(?:led|ility)|pregnan(?:t|cy)|maternity|sexual orientation|marital status|nationality|immigration|visa status)\b/gi,
  },
];

function runDeterministic(text: string): DeterministicHit[] {
  const hits: DeterministicHit[] = [];
  const seen = new Set<string>();
  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rule.pattern.exec(text)) !== null) {
      const phrase = (m[0] || "").trim();
      const key = `${rule.issue}::${phrase.toLowerCase()}`;
      if (phrase && !seen.has(key)) {
        seen.add(key);
        hits.push({ issue: rule.issue, phrase });
      }
      if (m.index === rule.pattern.lastIndex) rule.pattern.lastIndex++; // avoid zero-width loops
    }
  }
  return hits;
}

// --- AI layer ---------------------------------------------------------------

const TOOL_NAME = "report_feedback_safety";

const TOOL: Anthropic.Tool = {
  name: TOOL_NAME,
  description:
    "Report whether candidate-facing interview feedback is safe to send, with specific issues and kinder rewrites.",
  input_schema: {
    type: "object",
    properties: {
      safe: {
        type: "boolean",
        description: "True only if the feedback contains NONE of the prohibited content.",
      },
      issues: {
        type: "array",
        items: { type: "string" },
        description: "Each distinct problem found, described plainly. Empty if safe.",
      },
      flagged_phrases: {
        type: "array",
        items: { type: "string" },
        description: "The exact phrases from the feedback that are problematic.",
      },
      suggested_rewrites: {
        type: "array",
        items: { type: "string" },
        description: "For each flagged phrase, a kinder, safe rewrite the admin could use.",
      },
    },
    required: ["safe", "issues", "flagged_phrases", "suggested_rewrites"],
  },
};

const SYSTEM_PROMPT = `You are a careful safety reviewer for candidate-facing interview feedback at Accqui. The candidate WILL read this text. Flag the feedback as unsafe if it contains ANY of:
- An internal score, rating, rubric, percentage or ranking.
- Any mention that AI, an algorithm, or a model was involved.
- Internal interviewer notes, risk flags, or internal decision reasoning.
- Comparisons to other candidates.
- Assumptions about protected characteristics (race, ethnicity, religion, age, sex/gender, sexual orientation, disability, pregnancy/maternity, marital status, nationality), or medical/immigration/legal assumptions.
- Harsh, dismissive, or legally risky wording.
- A promise or implication that the candidate will definitely get a future role.
- Fabricated achievements, claims, or resources.

Be thorough but fair: warm, honest, constructive feedback IS safe. For anything you flag, give the exact phrase and a kinder rewrite. Always respond by calling the ${TOOL_NAME} tool.`;

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

async function runAi(
  text: string,
): Promise<{ safe: boolean; issues: string[]; flagged: string[]; rewrites: string[] } | null> {
  // Returning null (rather than throwing) is what keeps `aiChecked` false and
  // forces `needs_review` upstream — an unconfigured provider must never read
  // as a clean pass.
  if (!isTalentAiConfigured()) return null;

  try {
    const { client, model } = resolveTalentAi();
    const response = await client.messages.create({
      model,
      max_tokens: 1536,
      system: SYSTEM_PROMPT,
      tools: [TOOL],
      tool_choice: { type: "tool", name: TOOL_NAME },
      messages: [
        {
          role: "user",
          content: `Review this candidate-facing feedback and report its safety via the ${TOOL_NAME} tool:\n\n"""\n${text}\n"""`,
        },
      ],
    });
    const toolUse = response.content.find(
      (b): b is Anthropic.ToolUseBlock => b.type === "tool_use" && b.name === TOOL_NAME,
    );
    if (!toolUse) return null;
    const raw = toolUse.input as Record<string, unknown>;
    return {
      safe: raw.safe === true,
      issues: toStringArray(raw.issues),
      flagged: toStringArray(raw.flagged_phrases),
      rewrites: toStringArray(raw.suggested_rewrites),
    };
  } catch (err) {
    // If the AI layer errors, behave as if it didn't run (route -> needs_review).
    console.error("[feedback-safety] AI layer failed:", err);
    return null;
  }
}

/**
 * Validate candidate-facing feedback. Runs the deterministic scan always and the
 * AI classifier when configured. `safe` is true only when every layer that ran
 * found nothing; `aiChecked` tells the caller whether the AI layer actually ran
 * (so a clean-but-unchecked result becomes `needs_review`, never `passed`).
 */
export async function validateCandidateFeedback(feedbackText: string): Promise<SafetyResult> {
  const text = (feedbackText || "").trim();
  if (!text) {
    return {
      safe: false,
      aiChecked: false,
      issues: ["The feedback is empty."],
      flagged_phrases: [],
      suggested_rewrites: [],
    };
  }

  const det = runDeterministic(text);
  const ai = await runAi(text);

  const issues = new Set<string>(det.map((h) => h.issue));
  const flagged = new Set<string>(det.map((h) => h.phrase));
  const rewrites = new Set<string>();

  if (ai) {
    ai.issues.forEach((i) => issues.add(i));
    ai.flagged.forEach((p) => flagged.add(p));
    ai.rewrites.forEach((r) => rewrites.add(r));
  }

  const detClean = det.length === 0;
  const aiClean = ai ? ai.safe : true; // if AI didn't run, it doesn't veto — but aiChecked stays false
  const safe = detClean && aiClean;

  return {
    safe,
    aiChecked: ai !== null,
    issues: Array.from(issues),
    flagged_phrases: Array.from(flagged),
    suggested_rewrites: Array.from(rewrites),
  };
}
