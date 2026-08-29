import { RouteLoading } from "@/components/ui/RouteLoading";

// Shown while community threads (and per-post reads) stream in.
export default function Loading() {
  return <RouteLoading label="Loading the community…" />;
}
