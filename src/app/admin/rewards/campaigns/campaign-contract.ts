import { z } from "zod";

// Browser values are lookup references and draft text, never recipient or job
// authority. Actual email, consent and operator context remain server-resolved.
export const campaignAdminInputSchema = z.object({
  memberId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
  uid: z.string().min(1).max(128).regex(/^[^\s\x00-\x1f\x7f@]+$/u),
  subject: z.string().min(1).max(160), heading: z.string().min(1).max(160), message: z.string().min(1).max(2000),
}).strict();
export type CampaignAdminInput = z.infer<typeof campaignAdminInputSchema>;
const digest = z.string().regex(/^[0-9a-f]{64}$/);
export const campaignPreviewStateSchema = z.object({
  status: z.literal("preview"), message: z.string().max(240), input: campaignAdminInputSchema,
  previewDigest: digest, templateDigest: digest, reviewed: z.boolean(),
  rendered: z.object({ subject: z.string().max(160), text: z.string().max(8192), html: z.string().max(24576) }).strict(),
  headers: z.object({ "List-Unsubscribe": z.string().max(2048), "List-Unsubscribe-Post": z.literal("List-Unsubscribe=One-Click") }).strict(),
}).strict();
export type CampaignAdminState =
  | { status: "idle"; message: string }
  | z.infer<typeof campaignPreviewStateSchema>
  | { status: "error" | "uncertain"; message: string }
  | { status: "queued"; message: string; batchId: string; count: 1 };
export const EMPTY_CAMPAIGN_INPUT: CampaignAdminInput = { memberId: "", uid: "", subject: "", heading: "", message: "" };

export function campaignInputsMatch(a: CampaignAdminInput, b: CampaignAdminInput): boolean {
  return a.memberId === b.memberId && a.uid === b.uid && a.subject === b.subject && a.heading === b.heading && a.message === b.message;
}

/** Hide every prior result on edits or new requests, even if the user changes
 * back to old values. revision is tab-local UI state, never server authority. */
export type CampaignEditorState = { input: CampaignAdminInput; revision: number; result?: CampaignAdminState };
export type CampaignEditorEvent =
  | { type: "edit"; field: keyof CampaignAdminInput; value: string }
  | { type: "begin" }
  | { type: "result"; revision: number; result: CampaignAdminState }
  | { type: "reset" };
export function campaignEditorReducer(state: CampaignEditorState, event: CampaignEditorEvent): CampaignEditorState {
  switch (event.type) {
    case "edit": return { input: { ...state.input, [event.field]: event.value }, revision: state.revision + 1 };
    case "begin": return { input: state.input, revision: state.revision };
    case "result": return event.revision === state.revision ? { ...state, result: event.result } : state;
    case "reset": return { input: { ...EMPTY_CAMPAIGN_INPUT }, revision: state.revision + 1 };
  }
}
