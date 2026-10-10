import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CreditHomePreview } from './CreditHomePreview';

describe('customer credit preview presentation', () => {
  it('separates available, reserved, upcoming and actual savings', () => {
    const html = renderToStaticMarkup(<CreditHomePreview />);
    for (const text of ['£48.00', 'Locked', 'Reserved', 'Upcoming', 'ACTUALLY SAVED', 'Membership active']) expect(html).toContain(text);
    expect(html).toContain('Reserved credit is excluded from available');
    expect(html).toContain('Upcoming credit has not been released');
  });
  it('labels fictitious fixtures and cannot redeem or upload proof', () => {
    const html = renderToStaticMarkup(<CreditHomePreview />);
    for (const text of ['Fictional account and business', 'fictional business', 'Show code demo', 'Verify rent demo', 'No real partner approval', 'Subject to earning limits']) expect(html).toContain(text);
    expect(html).not.toContain('£100');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('type="file"');
    expect(html).not.toContain('<canvas');
    expect(html).not.toContain('href="/api');
  });
});
