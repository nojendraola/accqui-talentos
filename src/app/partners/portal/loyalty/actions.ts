"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isMerchantLoyaltyEnabled, loyaltyFormFields, loyaltyFormInteger, merchantLoyaltySourcePolicy, loyaltySaveInputSchema, loyaltySourceInputSchema, type LoyaltySaveState } from "@/lib/rewards/merchant-loyalty-contract";
import { savePartnerLoyaltyProgram, recordPartnerLoyaltySource, MerchantLoyaltyError } from "@/lib/rewards/merchant-loyalty-transport";

// A form acknowledgement is user intent. The API independently stores the
// merchant review, and requires a separate exact-digest Super Admin approval.
const fieldsSchema = z.strictObject({
  programId: z.string(), partnerId: z.string(), version: z.string(), qualifyingOfferId: z.string(), rewardOfferId: z.string(), rewardOfferTermsDigest: z.string(),
  threshold: z.string(), maxRewardsPerMember: z.string(), maxRewardsTotal: z.string(), rewardValiditySeconds: z.string(),
  startsAt: z.string(), endsAt: z.string(), terms: z.string(), enabled: z.enum(["true", "false"]), reviewValidUntil: z.string(), limitsReviewed: z.literal("yes"),
});
const sourceFieldsSchema = z.strictObject({ partnerId: z.string(), sourceEventId: z.string(), state: z.string(), activityReviewed: z.literal("yes") });
export async function recordLoyaltySource(_previous: LoyaltySaveState, form: FormData): Promise<LoyaltySaveState> {
  const failed = (message: string): LoyaltySaveState => ({ status: "failed", message });
  if (!isMerchantLoyaltyEnabled()) return failed("Merchant loyalty is not open yet.");
  const fields = sourceFieldsSchema.safeParse(loyaltyFormFields(form));
  if (!fields.success) return failed("Choose a source decision and review the existing benefit before submitting.");
  const { activityReviewed: _reviewed, ...input } = fields.data; void _reviewed;
  const parsed = loyaltySourceInputSchema.safeParse(input);
  if (!parsed.success) return failed("Choose a valid decision for the service-returned benefit reference.");
  try { await recordPartnerLoyaltySource(parsed.data); }
  catch (error) {
    const code = error instanceof MerchantLoyaltyError ? error.code : "unavailable";
    if (code === "authentication") return failed("Sign in again before recording a source decision.");
    if (code === "forbidden") return failed("Current owner or manager access is required for this business.");
    if (code === "conflict") return failed("This source has a terminal decision. Reload its recorded history; it cannot be restored here.");
    return failed("The decision could not be confirmed. Reload the recorded source history before retrying the same benefit and decision.");
  }
  revalidatePath("/partners/portal/loyalty");
  revalidatePath("/app/loyalty");
  return { status: "saved", message: "Source decision recorded. Reload its history. This does not confirm a sale, award points or guarantee a reward." };
}
export async function saveLoyaltyProgram(_previous: LoyaltySaveState, form: FormData): Promise<LoyaltySaveState> {
  const failed = (message: string): LoyaltySaveState => ({ status: "failed", message });
  if (!isMerchantLoyaltyEnabled()) return failed("Merchant loyalty is not open yet.");
  const fields = fieldsSchema.safeParse(loyaltyFormFields(form));
  if (!fields.success) return failed("Complete the program and confirm the merchant limits before submitting.");
  const { reviewValidUntil, limitsReviewed: _limitsReviewed, ...program } = fields.data;
  void _limitsReviewed;
  const parsed = loyaltySaveInputSchema.safeParse({ reviewValidUntil, program: {
    ...program, enabled: program.enabled === "true", sourcePolicy: merchantLoyaltySourcePolicy,
    version: loyaltyFormInteger(program.version), threshold: loyaltyFormInteger(program.threshold),
    maxRewardsPerMember: loyaltyFormInteger(program.maxRewardsPerMember), maxRewardsTotal: loyaltyFormInteger(program.maxRewardsTotal), rewardValiditySeconds: loyaltyFormInteger(program.rewardValiditySeconds),
  } });
  if (!parsed.success) return failed("Check the offer references, dates, terms and limits. Each value must match your reviewed agreement.");
  try { await savePartnerLoyaltyProgram(parsed.data); }
  catch (error) {
    const code = error instanceof MerchantLoyaltyError ? error.code : "unavailable";
    if (code === "conflict") return failed("This version already has different frozen terms. Reload and create a new version.");
    if (code === "authentication") return failed("Sign in again before submitting a merchant review.");
    if (code === "forbidden") return failed("Current owner or manager access is required for this business.");
    return failed("The result could not be confirmed. Reload to check stored versions; retry only the same program and version.");
  }
  revalidatePath("/partners/portal/loyalty");
  return { status: "saved", message: "Program version and merchant review recorded. Publication requires current Super Admin approval and protected reward provisioning. Existing member terms remain frozen." };
}
