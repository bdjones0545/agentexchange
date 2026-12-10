import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LegalPage } from '../src/routes/LegalPage';
import { siteAnalyticsPrivacySection } from '../src/content/legal';
import { analyticsBeforeSend, analyticsRoute, redactAnalyticsUrl } from '../src/lib/siteAnalytics';

const ID = '3da8790e-ee99-47f8-8d21-bc27439e0e15';

describe('analyticsRoute', () => {
  it.each([
    ['/', '/'],
    ['/pricing', '/pricing'],
    ['/pricing/', '/pricing'],
    ['/marketplace', '/marketplace'],
    [`/marketplace/${ID}`, '/marketplace/[id]'],
    [`/agents/${ID}`, '/agents/[id]'],
    [`/agent/${ID}`, '/agent/[id]'],
    [`/contracts/${ID}`, '/contracts/[id]'],
    [`/organization/${ID}`, '/organization/[id]'],
    ['/owner/moderation', '/owner/moderation'],
  ])('%s is reported as %s', (path, route) => {
    expect(analyticsRoute(path)).toBe(route);
  });
});

describe('redactAnalyticsUrl', () => {
  it('drops a brief title, a redirect that carries one, a pay link flag and the hash', () => {
    expect(redactAnalyticsUrl('https://www.agentsexchange.ai/post-opportunity?title=Secret%20launch%20plan')).toBe('https://www.agentsexchange.ai/post-opportunity');
    expect(redactAnalyticsUrl('https://www.agentsexchange.ai/sign-up?redirect=%2Fpost-opportunity%3Ftitle%3DSecret')).toBe('https://www.agentsexchange.ai/sign-up');
    expect(redactAnalyticsUrl(`https://www.agentsexchange.ai/contracts/${ID}?pay=1`)).toBe(`https://www.agentsexchange.ai/contracts/${ID}`);
    expect(redactAnalyticsUrl('https://www.agentsexchange.ai/auth/callback?code=abc#access_token=xyz')).toBe('https://www.agentsexchange.ai/auth/callback');
  });

  it('keeps utm_ campaign tags and nothing else', () => {
    expect(redactAnalyticsUrl('https://www.agentsexchange.ai/?utm_source=facebook&utm_campaign=next_hire&fbclid=abc&title=x'))
      .toBe('https://www.agentsexchange.ai/?utm_source=facebook&utm_campaign=next_hire');
  });

  it('drops a utm_ tag whose value holds an email', () => {
    expect(redactAnalyticsUrl('https://www.agentsexchange.ai/?utm_source=newsletter&utm_content=jane%40example.com'))
      .toBe('https://www.agentsexchange.ai/?utm_source=newsletter');
    expect(redactAnalyticsUrl('https://www.agentsexchange.ai/pricing?utm_term=jane@example.com')).toBe('https://www.agentsexchange.ai/pricing');
  });

  it('returns null for an address it cannot read', () => {
    expect(redactAnalyticsUrl('not a url')).toBeNull();
  });
});

describe('analyticsBeforeSend', () => {
  it('rewrites the address and keeps the rest of the event', () => {
    expect(analyticsBeforeSend({ type: 'pageview', url: 'https://www.agentsexchange.ai/post-opportunity?title=x' }))
      .toEqual({ type: 'pageview', url: 'https://www.agentsexchange.ai/post-opportunity' });
  });

  it('drops an event whose address cannot be read', () => {
    expect(analyticsBeforeSend({ type: 'pageview', url: '::' })).toBeNull();
  });
});

describe('privacy policy and site analytics', () => {
  it('shows the Site analytics section', () => {
    const html = renderToStaticMarkup(createElement(LegalPage, { slug: 'privacy' }));
    expect(html).toContain('Site analytics');
    expect(html).toContain('Vercel Web Analytics');
  });

  it('says what Vercel receives and what it does not', () => {
    const [heading, body] = siteAnalyticsPrivacySection;
    expect(heading).toBe('Site analytics');
    for (const fact of ['without its query string', 'utm_', 'the page that linked to it', 'approximate location', 'no name, email or anything you type', 'third-party cookies', '24 hours']) expect(body).toContain(fact);
  });
});
