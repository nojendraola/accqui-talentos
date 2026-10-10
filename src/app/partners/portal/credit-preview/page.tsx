import { notFound } from 'next/navigation';
import { CreditPartnerPreview } from '@/components/rewards/credit-partner/CreditPartnerPreview';
import { isCreditPartnerPreviewEnabled } from '@/lib/rewards/credit-partner/preview';

export const dynamic = 'force-dynamic';
export default function CreditPartnerPreviewPage() {
  if (!isCreditPartnerPreviewEnabled(process.env)) notFound();
  return <CreditPartnerPreview />;
}
