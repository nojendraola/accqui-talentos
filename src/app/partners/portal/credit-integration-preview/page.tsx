import { notFound } from 'next/navigation';
import { CreditIntegrationPreview } from '@/components/rewards/credit-integration/CreditIntegrationPreview';
export const dynamic = 'force-dynamic';
export default function CreditIntegrationPreviewPage() {
  if (process.env.NODE_ENV === 'production' || process.env.ACCQUI_CREDIT_MODEL_PREVIEW !== 'true') notFound();
  return <CreditIntegrationPreview />;
}
