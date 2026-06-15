"use client";

// Re-runs the current server component on a fixed interval so a read-only
// admin board reflects fresh data without a manual refresh. Renders nothing.
//
// router.refresh() only re-fetches the server render for THIS admin's session —
// it performs no writes and cannot touch the candidate-facing flow.

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export function LiveRefresh({ intervalMs = 4000 }: { intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => router.refresh(), intervalMs);
    return () => clearInterval(id);
  }, [router, intervalMs]);
  return null;
}
