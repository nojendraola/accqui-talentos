"use client";

// Runs only after the server has VALIDATED the resume token (page.tsx). Its job
// is to hand the applicant id to the existing apply flow the same way the flow
// itself stores it — localStorage — then send them into /join/apply, which
// resumes their saved draft. No new flow, no bypass of any step/GDPR/CV.

import { useEffect } from "react";

// Must match LS_KEY in src/components/join/flow/FlowEngine.tsx.
const DRAFT_LS_KEY = "accqui_talentos_draft_applicant_id";

export function ResumeRedirect({ applicantId }: { applicantId: string }) {
  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_LS_KEY, applicantId);
    } catch {
      /* private mode / storage blocked — the flow will still recover via
         findDraftForCurrentUser once they're signed in. */
    }
    window.location.replace("/join/apply");
  }, [applicantId]);

  return (
    <p style={{ padding: "48px 24px", textAlign: "center", color: "var(--muted, #667)" }}>
      Taking you back to your application…
    </p>
  );
}
