import { notFound } from 'next/navigation';
import { AppInformationPreview } from '@/components/rewards/credit-model/AppInformationPreview';
import { creditPreviewEnabled } from '@/lib/rewards/credit-model/preview';
import { publicProductHref } from '@/lib/public-navigation';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Accqui app information preview', robots: { index: false, follow: false } };

export default function AppInformationPreviewPage() {
  if (!creditPreviewEnabled(process.env)) notFound();
  return <AppInformationPreview mode="development" partnerHref={publicProductHref('rewards', '/partners')} />;
}
