import type { RentEvidenceResult } from "@/lib/rewards/rent-evidence";

type EvidenceCopy = {
  label: string;
  detail: string;
};

const decisionDetails: Record<string, string> = {
  automatic_checks_passed: "Your payment passed the automatic checks and the points were added to your balance.",
  details_not_visible: "We could not clearly confirm the payment amount and date. Upload a clearer receipt, confirmation or statement.",
  recipient_not_visible: "We could not clearly confirm who received the rent. Upload evidence that shows the recipient name.",
  document_unreadable: "We could not read enough of this document. Upload a clearer image or the original PDF.",
  document_already_submitted: "This exact document has already been submitted, so no additional points were issued.",
  month_already_rewarded: "You have already received rent points for this month, so no additional points were issued.",
  reward_pool_unavailable: "Your payment passed the checks, but rent rewards are temporarily unavailable. No points were issued.",
  verification_temporarily_unavailable: "We could not complete the automatic check. Please try again later; no points were issued.",
};

const statusLabels: Record<RentEvidenceResult["status"], string> = {
  processing: "Checking",
  verified: "Verified",
  more_information_required: "Needs clearer evidence",
  duplicate: "Already submitted",
  not_eligible: "Not eligible",
  technical_failure: "Try again",
};

const statusDetails: Record<RentEvidenceResult["status"], string> = {
  processing: "We are checking the document now.",
  verified: "Your rent payment was verified.",
  more_information_required: "Upload clearer evidence so we can verify the payment.",
  duplicate: "This payment or document has already been checked.",
  not_eligible: "This submission did not receive points.",
  technical_failure: "The check could not be completed. Please try again later.",
};

export function rentEvidenceCopy(item: Pick<RentEvidenceResult, "status" | "decisionCode">): EvidenceCopy {
  return {
    label: statusLabels[item.status],
    detail: decisionDetails[item.decisionCode] ?? statusDetails[item.status],
  };
}
