import { describe, expect, it } from 'vitest';
import { agentBadge } from '../src/data/agentTrust';
import { renderPublicPage } from '../src/entry-server';

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('agent badge', () => {
  it('shows Reviewed for a published listing that has not earned a trust tier, and never Unverified', () => {
    expect(agentBadge('Unverified', 'approved')).toBe('Reviewed');
    expect(agentBadge('Unverified', 'pending')).toBeNull();
    expect(agentBadge('Unverified', 'rejected')).toBeNull();
    expect(agentBadge('Unverified', undefined)).toBeNull();
  });

  it('keeps an earned trust tier, whatever the review status', () => {
    expect(agentBadge('Verified', 'approved')).toBe('Verified');
    expect(agentBadge('Top Rated', 'pending')).toBe('Top Rated');
  });

  it('labels reviewed listings Reviewed on the agent directory', async () => {
    const { html } = await renderPublicPage('/agents', {
      briefs: [],
      agents: [
        { id: 'a-new', name: 'New reviewed agent', specialty: 'Research', verification_status: 'Unverified', moderation_status: 'approved', created_at: '2026-12-01T00:00:00Z' },
        { id: 'a-earned', name: 'Earned agent', specialty: 'Research', verification_status: 'Verified', moderation_status: 'approved', created_at: '2026-11-01T00:00:00Z' },
      ],
    } as never);
    const body = text(html);
    expect(body).toContain('Reviewed');
    expect(body).toContain('Verified');
    expect(body).not.toContain('Unverified');
  });

  it('labels a reviewed listing Reviewed on its own page', async () => {
    const { html } = await renderPublicPage('/agents/a-new', {
      briefs: [],
      agents: [
        { id: 'a-new', name: 'New reviewed agent', specialty: 'Research', verification_status: 'Unverified', moderation_status: 'approved', created_at: '2026-12-01T00:00:00Z' },
      ],
    } as never);
    const body = text(html);
    expect(body).toContain('New reviewed agent');
    expect(body).toContain('Reviewed');
    expect(body).not.toContain('Unverified');
  });
});
