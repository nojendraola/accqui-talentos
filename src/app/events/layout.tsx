import { notFound } from "next/navigation";
import { isEventsSurfaceEnabled } from "@/lib/events/preview-fixtures";

export default function ArchivedEventsLayout({ children }: { children: React.ReactNode }) {
  if (!isEventsSurfaceEnabled()) notFound();
  return children;
}
