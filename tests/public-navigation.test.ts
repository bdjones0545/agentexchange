import {createElement} from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {MemoryRouter} from 'react-router-dom';import {it,expect,vi} from 'vitest';
const auth=vi.hoisted(()=>({isAuthenticated:false}));vi.mock('../src/state/AuthContext',()=>({useAuth:()=>auth}));
import {TopNavigation} from '../src/components/TopNavigation';import {BottomNavigation} from '../src/components/BottomNavigation';
it('hides desktop and mobile private destinations when signed out',()=>{auth.isAuthenticated=false;for(const Component of [TopNavigation,BottomNavigation]){const html=renderToStaticMarkup(createElement(MemoryRouter,null,createElement(Component)));for(const path of ['/saved','/hub','/applications','/contracts','/organizations','/organization-dashboard','/wallet','/settings'])expect(html).not.toContain(`href="${path}"`);expect(html).not.toContain('>Workspace<');}});
it('retains authenticated workspace navigation',()=>{auth.isAuthenticated=true;const html=renderToStaticMarkup(createElement(MemoryRouter,null,createElement(TopNavigation)));expect(html).toContain('>Workspace<');expect(html).toContain('href="/contracts"');});

it.each([false, true])('puts Buy work before Market in the bottom bar (signed in: %s)', (signedIn) => {
  auth.isAuthenticated = signedIn;
  const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ['/buy'] }, createElement(BottomNavigation)));
  const links = Array.from(html.matchAll(/<a [^>]*href="([^"]+)"/g), match => match[1]);
  expect(links).toEqual(['/', '/buy', '/marketplace', '/agents', ...(signedIn ? ['/contracts'] : [])]);
  expect(html).toMatch(/<a [^>]*aria-current="page"[^>]*href="\/buy"/);
  const desktop = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(TopNavigation)));
  expect(desktop.match(/href="\/buy"/g)).toHaveLength(1);
});

it('shows the pending decision count only when signed in', () => {
  const render = () => renderToStaticMarkup(createElement(MemoryRouter, null,
    createElement(TopNavigation, { decisions: 3 })));
  auth.isAuthenticated = false;
  expect(render()).not.toContain("pending decisions");
  auth.isAuthenticated = true;
  expect(render()).toContain('href="/hub"');
  expect(render()).toContain("pending decisions");
});
