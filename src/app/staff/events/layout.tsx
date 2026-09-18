// Event staff: offline scanning management. DEVELOPMENT PREVIEW ONLY.
//
// Fails closed: outside a development preview with a configured Events service
// and development staff identity, this subtree does not exist. The identity is
// a development value chosen by server configuration and labelled unverified;
// every action still needs a per-event grant checked by the service.

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isPreviewEnabled } from "@/lib/events/preview-fixtures";
import { developmentStaffRef, scanningAvailable } from "@/lib/events/scanning/server";
import "@/app/designs/scanner.css";

export const metadata: Metadata = {
  title: { default: "Event staff", template: "%s · Accqui event staff" },
  robots: { index: false, follow: false },
};

export default function EventStaffLayout({ children }: { children: React.ReactNode }) {
  if (!isPreviewEnabled() || !scanningAvailable()) notFound();
  return (
    <div className="sc-page">
      <p className="sc-banner" role="note">
        Development preview. Signed in as <b>{developmentStaffRef()}</b>, a development identity that is
        not verified. Timing values are development settings; production timing is not approved. Test
        tickets only, signed with a development key.
      </p>
      {children}
    </div>
  );
}
