import type { ReactNode } from "react";
import { RewardsLegalLayout } from "@/components/legal/RewardsLegalLayout";

export default function LegalLayout({ children }: { children: ReactNode }) {
  return <RewardsLegalLayout>{children}</RewardsLegalLayout>;
}
