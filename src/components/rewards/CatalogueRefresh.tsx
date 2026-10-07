"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { startCatalogueRefresh } from "@/lib/rewards/catalogue-refresh";

/** Fresh published records on active catalogue tabs, without reloading forms. */
export function CatalogueRefresh() {
  const router = useRouter();
  useEffect(() => startCatalogueRefresh(() => router.refresh(), document, window), [router]);
  return null;
}
