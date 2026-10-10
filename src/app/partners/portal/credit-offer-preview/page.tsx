import { notFound } from 'next/navigation';
import { CreditOfferPreview } from '@/components/rewards/credit-offer/CreditOfferPreview';
import { isCreditOfferPreviewEnabled } from '@/lib/rewards/credit-offer/preview';

export const dynamic = 'force-dynamic';
export default function CreditOfferPreviewPage() {
  if (!isCreditOfferPreviewEnabled(process.env)) notFound();
  return <CreditOfferPreview />;
}
