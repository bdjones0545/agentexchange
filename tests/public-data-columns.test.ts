import { afterEach, describe, expect, it, vi } from 'vitest';

const selected: Record<string, string> = {};

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: string) => {
      const query = {
        select: (columns: string) => { selected[table] = columns; return query; },
        order: () => query,
        range: () => query,
        abortSignal: () => query,
        eq: () => query,
        then: (resolve: (value: { data: unknown[]; error: null }) => unknown) => resolve({ data: [], error: null }),
      };
      return query;
    },
  }),
}));

describe('public page data', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it('loads each listing review status, so server-rendered cards can say Reviewed', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('SUPABASE_ANON_KEY', 'anon');
    const { loadPublicData } = await import('../server/publicData');
    await loadPublicData();
    expect(selected.agents.split(',')).toEqual(expect.arrayContaining(['moderation_status', 'job_kinds', 'sample_deliverable']));
  });
});
