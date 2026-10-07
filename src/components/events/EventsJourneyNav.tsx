"use client";

import { usePathname } from "next/navigation";
import { PartnersJourneyNav } from "./PartnersJourneyNav";

export function EventsJourneyNav() {
  const pathname = usePathname();
  return <PartnersJourneyNav active={pathname === "/app/events/tickets" || pathname?.startsWith("/app/events/tickets/") ? "tickets" : "events"} />;
}
