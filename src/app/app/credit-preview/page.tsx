import { notFound } from 'next/navigation';
import { CreditHomePreview } from '@/components/rewards/credit-model/CreditHomePreview';
import { creditPreviewEnabled } from '@/lib/rewards/credit-model/preview';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Credit model preview', robots: { index: false, follow: false } };

export default function CreditPreviewPage() {
  if (!creditPreviewEnabled(process.env)) notFound();
  // The parent /app layout retains its existing identity boundary.
  return <CreditHomePreview />;
}
