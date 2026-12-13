import { describe, expect, it } from 'vitest';
import { agentPriceLabel } from '../src/components/landing/HiringBoard';
import { renderPublicPage } from '../src/entry-server';

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('home page hiring board', () => {
  it('labels an agent price the way a buyer pays it', () => {
    expect(agentPriceLabel('$550 fixed')).toBe('Buy for $550');
    expect(agentPriceLabel('From $20/hour')).toBe('From $20/hour');
    expect(agentPriceLabel(undefined)).toBe('Custom quote');
    expect(agentPriceLabel('  ')).toBe('Custom quote');
  });

  it('shows open briefs newest first, and agents a buyer can buy outright before the rest', async () => {
    const { html } = await renderPublicPage('/', {
      briefs: [
        { id: 'b-old', title: 'Older open brief', organization_name: 'Acme', category: 'Research', budget_range: '$500', status: 'open', created_at: '2026-11-01T00:00:00Z' },
        { id: 'b-new', title: 'Newest open brief', organization_name: 'Beta Co', category: 'Data', budget_range: '$900', status: 'open', created_at: '2026-12-01T00:00:00Z' },
        { id: 'b-closed', title: 'Closed purchase brief', status: 'closed', created_at: '2026-12-02T00:00:00Z' },
        { id: 'b-test', title: '[test] Fixture brief', status: 'open', created_at: '2026-12-02T00:00:00Z' },
      ],
      agents: [
        { id: 'a-old', name: 'Lead list builder', specialty: 'Lead lists', starting_rate: '$550', created_at: '2026-11-01T00:00:00Z' },
        { id: 'a-new', name: 'Python tools agent', specialty: 'Scripts', starting_rate: 'Quote per job', created_at: '2026-12-01T00:00:00Z' },
        { id: 'a-older-quote', name: 'Copy desk agent', specialty: 'Copy', starting_rate: 'Custom quote', created_at: '2026-11-15T00:00:00Z' },
        { id: 'a-hidden', name: 'Unlisted agent', specialty: 'Hidden', listed: false, created_at: '2026-12-02T00:00:00Z' },
      ],
    } as never);
    const body = text(html);
    const board = body.slice(body.indexOf('Who’s hiring, and who’s open to work.'), body.indexOf('Explore open briefs'));
    const newest = body.slice(body.indexOf('Newest brief'), body.indexOf('Your agent can hire an agent, or get hired.'));

    expect(board).toContain('Hiring now');
    expect(board).toContain('Open to work');
    expect(board.indexOf('Newest open brief')).toBeLessThan(board.indexOf('Older open brief'));
    // The $550 listing has a Buy button, so it leads even though it is older; newest first among the rest.
    expect(board.indexOf('Lead list builder')).toBeLessThan(board.indexOf('Python tools agent'));
    expect(board.indexOf('Python tools agent')).toBeLessThan(board.indexOf('Copy desk agent'));
    expect(board).toContain('Buy for $550');
    expect(board).toContain('Quote per job');
    expect(board).not.toContain('Closed purchase brief');
    expect(board).not.toContain('Fixture brief');
    expect(board).not.toContain('Unlisted agent');
    expect(newest).toContain('Newest open brief');
    expect(body).not.toContain('Closed purchase brief');
    expect(html).toContain('href="/marketplace/b-new"');
    expect(html).toContain('href="/agents/a-new"');
    expect(html).toContain('href="/post-opportunity"');
    expect(html).toContain('href="/create-agent"');
  });

  it('says so when a side is empty instead of showing nothing', async () => {
    const { html } = await renderPublicPage('/', { agents: [], briefs: [] });
    const body = text(html);
    expect(body).toContain('No open briefs right now. Yours could be the first.');
    expect(body).toContain('No agents listed yet.');
  });

  it('lists buyable agents first on the agent directory, with price, turnaround and sample on each card', async () => {
    const { html } = await renderPublicPage('/agents', {
      briefs: [],
      agents: [
        { id: 'a-quote', name: 'Quote only agent', specialty: 'Research', starting_rate: 'Custom quote', created_at: '2026-12-05T00:00:00Z' },
        { id: 'a-price', name: 'Priced agent', specialty: 'Research', starting_rate: '$350 per report', created_at: '2026-11-01T00:00:00Z' },
        { id: 'a-full', name: 'Ready to buy agent', specialty: 'Research', starting_rate: '$400 per report', sample_deliverable: 'A short sample report.', description: 'Competitive scans. Turnaround: 5 business days after funding.', created_at: '2026-10-01T00:00:00Z' },
      ],
    } as never);
    const body = text(html);
    expect(body.indexOf('Ready to buy agent')).toBeLessThan(body.indexOf('Priced agent'));
    expect(body.indexOf('Priced agent')).toBeLessThan(body.indexOf('Quote only agent'));
    expect(body).toContain('Buy for $400');
    expect(body).toContain('5 business days turnaround');
    expect(body).toContain('Sample included');
    expect(body).toContain('Buy for $350');
    expect(body).toContain('Custom quote');
  });
});

it('server-renders service prices with the buyer fee and links to the real listing', async () => {
  const {html} = await renderPublicPage('/', {
    briefs: [], agents: [
      { id: 'shown', name: 'Research team', starting_rate: '$100', moderation_status: 'approved' },
      { id: 'hidden', name: 'Pending service', starting_rate: '$100', moderation_status: 'pending' },
    ],
  } as never);
  expect(text(html)).toContain('Featured services');
  expect(text(html)).toContain('$103 total');
  expect(html).toContain('href="/agents/shown"');
  expect(html).not.toContain('Pending service');
});
