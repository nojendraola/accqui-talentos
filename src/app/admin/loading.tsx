import { RouteLoading } from "@/components/ui/RouteLoading";

// Shown while the admin shell's async Server Components stream in (the layout
// awaits several Supabase round-trips). Prevents a blank frame during the wait.
export default function Loading() {
  return <RouteLoading label="Loading the workspace…" />;
}
