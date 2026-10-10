import type { Metadata } from "next";
import Link from "next/link";
import { PublicNav } from "@/components/marketing/PublicNav";
import { AccountDeletionResult } from "@/components/rewards/AccountDeletionResult";
import { productHome, productSurface } from "@/lib/product-surface";

export const metadata: Metadata = { title: "Account deletion help", robots: { index: false, follow: false } };

export default function AccountDeletionResultPage() {
  // Visiting a URL is not proof of a successful account-erasure command. Only a
  // receipt this tab's sign-in form stored after an authenticated closure that
  // is still finishing replaces this copy; see account-closure-receipt.ts.
  const home = productHome(productSurface());
  return <div className="marketplace"><PublicNav hideSignIn /><AccountDeletionResult homeHref={home}><main className="accqui-route-state">
    <p className="market-kicker">Account and data controls</p><h1>Check your account deletion result.</h1>
    <p>This page alone does not confirm that an account was deleted. Only the successful response to your authenticated deletion request confirms completion.</p>
    <p>If you did not see that confirmation, contact <a href="mailto:support@accqui.com">support@accqui.com</a> before submitting another request. Some records may remain under the retention rules explained in our privacy policy.</p>
    <div className="market-actions"><Link className="market-button" href={home}>Return to Accqui</Link><Link className="market-button market-button--line" href="/privacy">Privacy and retention</Link></div>
  </main></AccountDeletionResult></div>;
}
