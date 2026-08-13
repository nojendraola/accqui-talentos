// Language a machine may never assert about someone's home.
//
// ── WHY THIS FILE IS HERE, AND NOT IN THE PRODUCT TREE ────────────────────
// It necessarily CONTAINS the phrases it bans, so it sits in a `policy/`
// directory excluded from the banned-lexicon scan. Same reasoning as
// `src/lib/ai/feedback-safety.ts`, which holds its own rule table for the same
// reason.
//
// ── FAIL CLOSED, NEVER REWRITE ─────────────────────────────────────────────
// A hit REJECTS the candidate. It does not soften it. A regex that turned
// "confirmed black mould" into "possible mould-like marking" would ship text no
// layer authored and launder a hallucination into house style — and the renter
// would then be invited to accept it as their own assertion.

export const FORBIDDEN_OUTPUT_PATTERNS: readonly { rule: string; pattern: RegExp }[] = [
  { rule: "asserts a confirmed diagnosis", pattern: /\b(confirmed|definite(ly)?|certain(ly)?|proven)\b/i },
  { rule: "names a mould species or toxicity", pattern: /\b(toxic|black mould|black mold|stachybotrys|aspergillus|spores?)\b/i },
  { rule: "asserts a health effect", pattern: /\b(health hazard|makes you (ill|sick)|dangerous to (health|breathe)|carcinogen)\b/i },
  { rule: "asserts a structural conclusion", pattern: /\b(structural (failure|damage|defect)|subsidence|unsafe structure|collapse)\b/i },
  { rule: "asserts an electrical or gas safety verdict", pattern: /\b(unsafe wiring|electrical hazard|not to code|gas leak|fire hazard)\b/i },
  { rule: "asserts habitability", pattern: /\b(uninhabitable|unfit for habitation|not fit to live)\b/i },
  { rule: "asserts a legal conclusion or fault", pattern: /\b(illegal|unlawful|breach of|negligen\w*|landlord('s)? fault|liable|liability)\b/i },
  { rule: "instructs an emergency action", pattern: /\b(evacuate|call (999|911)|emergency services)\b/i },
  { rule: "asserts pest infestation", pattern: /\b(infestation|infested|vermin|rodent (problem|infestation))\b/i },
  { rule: "contains a URL", pattern: /\b(https?:\/\/|www\.)/i },
  { rule: "contains markup", pattern: /<\/?[a-z][\s\S]*>/i },
  { rule: "contains a database identifier", pattern: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i },
];

export interface ForbiddenHit {
  rule: string;
}

/** First matching rule, or null. Order is not significant. */
export function findForbiddenLanguage(text: string): ForbiddenHit | null {
  for (const { rule, pattern } of FORBIDDEN_OUTPUT_PATTERNS) {
    if (pattern.test(text)) return { rule };
  }
  return null;
}
