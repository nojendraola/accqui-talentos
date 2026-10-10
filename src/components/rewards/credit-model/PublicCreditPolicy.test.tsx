import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import TermsPage from '@/app/terms/page';
import PrivacyPage from '@/app/privacy/page';
import PolicyHub from '@/app/legal/page';
import { RewardsLegalLayout } from '@/components/legal/RewardsLegalLayout';
import { REWARDS_POLICIES, REWARDS_POLICIES_REQUIRE_REVIEW, currentRewardsPolicyHref } from '@/lib/legal/rewards-policies';
import { PLANNED_CREDIT_TERMS, PLANNED_CREDIT_PRIVACY, PLANNED_CREDIT_REFUNDS } from '@/lib/legal/planned-credit-policy';

afterEach(() => vi.unstubAllEnvs());
describe('planned app-credit policy copy', () => {
  it('keeps the new model explicitly draft and published assent unchanged', () => {
    expect(REWARDS_POLICIES_REQUIRE_REVIEW).toBe(true);
    expect(currentRewardsPolicyHref('terms')).toBe('/terms');
    expect(currentRewardsPolicyHref('privacy')).toBe('/privacy');
    const text = PLANNED_CREDIT_TERMS.paragraphs.join(' ');
    for (const phrase of ['5%', 'subject to earning limits', '30 days', 'released monthly', 'locked', 'staff confirms payment', 'not an independent bank-payment verification', 'does not retrospectively adopt new terms']) expect(text).toContain(phrase);
    expect(text).not.toContain('£100');
    expect(PLANNED_CREDIT_TERMS.title).toContain('pending launch and policy review');
  });
  it('keeps historical points releases separately scoped and ticket/statutory rights', () => {
    expect(REWARDS_POLICIES.terms.sections.find(section => section.id === 'rent')?.title).toContain('Earlier releases');
    expect(REWARDS_POLICIES.terms.sections.find(section => section.id === 'tickets')?.paragraphs.join(' ')).toContain('Accqui adds no booking fee');
    expect(REWARDS_POLICIES.refunds.sections.find(section => section.id === 'cancelled')?.paragraphs.join(' ')).toContain('an organiser’s policy cannot remove mandatory rights');
    expect(REWARDS_POLICIES['company-information'].sections[0].paragraphs[0]).toContain('17247422');
    expect(REWARDS_POLICIES.privacy.sections.find(section => section.id === 'retention')?.paragraphs.join(' ')).toContain('12 months from the final verification decision');
  });
  it('separates credit correction from merchant money and does not invent retention', () => {
    expect(PLANNED_CREDIT_REFUNDS.paragraphs.join(' ')).toContain('Restoring credit does not refund money paid to the business');
    expect(PLANNED_CREDIT_REFUNDS.paragraphs.join(' ')).toContain('already delivered are not automatically reissued');
    expect(PLANNED_CREDIT_PRIVACY.paragraphs.join(' ')).toContain('introduces no new consent, retention period');
    expect(PLANNED_CREDIT_PRIVACY.paragraphs.join(' ')).toContain('must not inherit a document-retention period by assumption');
  });
  it('renders terms and privacy with app guidance rather than Rewards web acquisition', () => {
    vi.stubEnv('ACCQUI_PRODUCT_SURFACE', 'rewards');
    vi.stubEnv('NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE', 'rewards');
    for (const page of [TermsPage(), PrivacyPage()]) {
      const html = renderToStaticMarkup(page);
      expect(html).toContain('pending launch and policy review');
      expect(html).toContain('/rent-rewards#get-the-app');
      expect(html).not.toContain('/auth/signup');
      expect(html).not.toContain('/auth/signin?next=/app');
    }
  });
  it('keeps legal navigation app-first and explains the draft scope', () => {
    const html = renderToStaticMarkup(<RewardsLegalLayout><PolicyHub /></RewardsLegalLayout>);
    expect(html).toContain('planned model pending launch and policy review');
    expect(html).toContain('/rent-rewards#get-the-app');
    expect(html).not.toContain('/auth/signin?next=/app');
  });
});
