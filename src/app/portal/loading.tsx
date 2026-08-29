import { RouteLoading } from "@/components/ui/RouteLoading";

// Shown while the applicant portal's async reads (session + application data)
// resolve, so a returning applicant sees a spinner rather than a blank frame.
export default function Loading() {
  return <RouteLoading label="Loading your workspace…" />;
}
