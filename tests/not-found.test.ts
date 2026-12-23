import {it,expect} from 'vitest';
import {GET,HEAD,unavailableListing} from '../api/not-found';
import config from '../vercel.json';
it('returns HTTP 404 and navigable recovery links',async()=>{const response=GET();expect(response.status).toBe(404);expect(await response.text()).toContain('href="/marketplace"');expect(HEAD().status).toBe(404);});
it('limits SPA fallback to known routes',()=>{expect(config.rewrites.find(r=>r.source==='/terms')?.destination).toBe('/api/public-page?path=/terms');expect(config.rewrites.at(-1)?.destination).toBe('/api/not-found');expect(config.rewrites.some(r=>r.source==='/this-does-not-exist'&&r.destination==='/index.html')).toBe(false);});
it('serves the password reset pages from the app shell',()=>{for(const path of ['/forgot-password','/reset-password','/account'])expect(config.rewrites.find(r=>r.source===path)?.destination).toBe('/app.html');});

it("offers a workspace link without revealing private listing data", async () => {
  const response = unavailableListing("private-id");
  expect(response.status).toBe(404);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const html = await response.text();
  expect(html).toContain('href="/hub?listing=private-id"');
  expect(html).not.toMatch(/pending|rejected|approved/i);
});
