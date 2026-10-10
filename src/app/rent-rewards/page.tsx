import type { Metadata } from 'next';
import { AppInformationPreview } from '@/components/rewards/credit-model/AppInformationPreview';
import { publicProductHref } from '@/lib/public-navigation';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  const title = 'Accqui Rent Rewards — in the app';
  const description = 'Planned Accqui app credit: 5% of eligible verified rent, up to £100 credit per covered rent month, for approved participating-business discounts. Launch and official download links are pending.';
  return {
    title,
    description,
    openGraph: { title, description, type: 'website', url: publicProductHref('rewards', '/rent-rewards') },
    twitter: { card: 'summary_large_image', title, description },
  };
}

/** Public information only: no account reads, customer web actions or preview flag. */
export default function RentRewardsLanding() {
  return <AppInformationPreview
    partnerHref={publicProductHref('rewards', '/partners')}
    eventsHref={publicProductHref('main', '/events')}
  />;
}
