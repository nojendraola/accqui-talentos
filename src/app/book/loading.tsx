import { RouteLoading } from "@/components/ui/RouteLoading";

// Shown while an interview booking page resolves its server-side reads.
export default function Loading() {
  return <RouteLoading label="Loading…" />;
}
