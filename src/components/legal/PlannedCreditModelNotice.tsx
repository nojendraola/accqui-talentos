import Link from 'next/link';
import { publicProductHref } from '@/lib/public-navigation';
import { PLANNED_CREDIT_TERMS, PLANNED_CREDIT_PRIVACY } from '@/lib/legal/planned-credit-policy';

export function PlannedCreditModelNotice({ kind = 'terms' }: { kind?: 'terms' | 'privacy' }) {
  const section = kind === 'privacy' ? PLANNED_CREDIT_PRIVACY : PLANNED_CREDIT_TERMS;
  return <section aria-labelledby={section.id}><h2 id={section.id}>{section.title}</h2>
    {section.paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
    <p><Link href={publicProductHref('rewards', '/rent-rewards#get-the-app')}>Accqui app information and official download availability</Link></p>
  </section>;
}
