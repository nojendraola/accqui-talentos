export type PartnerFormState = {
  status: "idle" | "error" | "success";
  code?: "invalid" | "authentication" | "forbidden" | "unavailable" | "rejected";
  message: string;
  idempotencyKey: string;
  values: Record<string, string[]>;
  fieldErrors: Record<string, string>;
  uncertain: boolean;
};

export function initialPartnerFormState(idempotencyKey: string): PartnerFormState {
  return { status: "idle", message: "", idempotencyKey, values: {}, fieldErrors: {}, uncertain: false };
}
