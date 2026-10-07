"use client";

import { useEffect, useRef } from "react";
import { recordPartnerRecentView } from "@/app/app/catalogue-actions";

/** A real page entry, not every catalogue polling render or strict-effect replay. */
export function PartnerRecentView({ partnerId }: { partnerId: string }) {
  const recorded = useRef<string | null>(null);
  useEffect(() => {
    if (recorded.current === partnerId) return;
    recorded.current = partnerId;
    void recordPartnerRecentView(partnerId).catch(() => {});
  }, [partnerId]);
  return null;
}
