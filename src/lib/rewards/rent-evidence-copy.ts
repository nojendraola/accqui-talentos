import type { RentEvidenceResult } from "@/lib/rewards/rent-evidence";

type EvidenceCopy = {
  label: string;
  detail: string;
};

const decisionDetails: Record<string, string> = {
  automatic_checks_passed: "Your document checks passed and the points are confirmed in your balance.",
  automatic_checks_passed_pending: "Evidence accepted. Your 1,000 points are pending and unavailable until the hold ends.",
  details_not_visible: "We could not clearly read the payment amount and date. Upload a clearer receipt, confirmation or statement.",
  recipient_not_visible: "We could not clearly read who received the rent. Upload evidence that shows the recipient name.",
  document_unreadable: "We could not read enough of this document. Upload a clearer image or the original PDF.",
  document_already_submitted: "This exact document has already been submitted, so no additional points were issued.",
  month_already_rewarded: "You have already received rent points for this month, so no additional points were issued.",
  reward_pool_unavailable: "Your document checks passed, but rent rewards are temporarily unavailable. No points were issued.",
  verification_temporarily_unavailable: "We could not complete the document checks. Please try again later; no points were issued.",
};

export function isPendingRentEvidenceAward(
  item: Pick<RentEvidenceResult, "decisionCode">,
): boolean {
  return item.decisionCode === "automatic_checks_passed_pending";
}

const statusLabels: Record<RentEvidenceResult["status"], string> = {
  processing: "Checks in progress",
  verified: "Evidence accepted",
  more_information_required: "Needs clearer evidence",
  duplicate: "Already submitted",
  not_eligible: "Not accepted",
  technical_failure: "Check not completed",
};

const statusDetails: Record<RentEvidenceResult["status"], string> = {
  processing: "We are checking your evidence. Any points will stay unavailable until the result is confirmed.",
  verified: "Your document checks passed. Any awarded points are confirmed in your balance.",
  more_information_required: "Upload clearer evidence so we can complete the document checks.",
  duplicate: "This evidence has already been checked. No additional points were added.",
  not_eligible: "The document checks did not result in an eligible rent reward. No points were added.",
  technical_failure: "The document checks could not be completed. Please try again later; no points were added.",
};

export function rentEvidenceCopy(item: Pick<RentEvidenceResult, "status" | "decisionCode">): EvidenceCopy {
  return {
    label: statusLabels[item.status],
    detail: decisionDetails[item.decisionCode] ?? statusDetails[item.status],
  };
}

/**
 * Shown while REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED is on (or the API refuses
 * rent writes). A pause stops new uploads only: history stays visible, and no
 * copy here may suggest an existing document was removed.
 */
export const RENT_UPLOADS_PAUSED_COPY = {
  heading: "Rent uploads are paused",
  body: "We've paused new rent uploads while we finish setting up how rent documents are kept. Your points and anything you've already uploaded are not affected. We'll reopen uploads here.",
  refusal: "Rent uploads are paused, so this document wasn't uploaded. If you uploaded one in the last few minutes, it was received — check your rent history.",
} as const;
