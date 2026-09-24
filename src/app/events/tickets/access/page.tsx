import type { Metadata } from "next";
import { AccessLinkClient } from "./AccessLinkClient";

export const metadata: Metadata = {
  title: "Open your tickets",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function GuestTicketAccessPage() {
  return <main className="ev-public"><AccessLinkClient /></main>;
}
