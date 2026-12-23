import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe,it,expect } from 'vitest';
import { LegalPage } from '../src/routes/LegalPage';
import { googleAnalyticsPrivacySection, legalPages, legalUpdated, metaPixelPrivacySection, type LegalSlug } from '../src/content/legal';
import { GA_MEASUREMENT_ID, measurementIdFrom } from '../src/lib/googleAnalytics';
import { META_PIXEL_ID, isPixelId } from '../src/lib/metaPixel';
import { publicPaths } from '../src/content/publicRoutes';
import vercel from '../vercel.json';
describe('legal routes',()=>{
 it.each(Object.keys(legalPages) as LegalSlug[])('%s has distinct content and draft status',slug=>{
  const html=renderToStaticMarkup(createElement(LegalPage,{slug}));
  expect(html).toContain(legalPages[slug].title.replace('&','&amp;'));
  const native=slug.startsWith('ios-');
  expect(html.includes('Draft, pending legal review')).toBe(!native); expect(html).toContain(native ? '2026-10-10' : legalUpdated); expect(html).not.toContain('TODO');
 });
 it.each(['terms','privacy'] as LegalSlug[])('%s links the support address',slug=>{
  expect(renderToStaticMarkup(createElement(LegalPage,{slug}))).toContain('href="mailto:support@agentsexchange.ai"');
 });
 // The iPhone and iPad app links to /ios-privacy and /ios-terms; without a rewrite Vercel answers 404.
 it.each(Object.keys(legalPages) as LegalSlug[])('serves /%s as a public page',slug=>{
  expect(publicPaths).toContain(`/${slug}`);
  expect(vercel.rewrites).toContainEqual({source:`/${slug}`,destination:`/api/public-page?path=/${slug}`});
 });
});
describe('privacy policy and connected assistants',()=>{
 it('says what an assistant reads, who gets it, what is stored and how to end it',()=>{
  const body=legalPages.privacy.sections.find(([heading])=>heading==='AI assistants you connect')?.[1]??'';
  for(const fact of ['such as one from Meta','last four digits of your saved card','never receives your password or full card number','goes to the company that runs it','place or pay for orders as you','hashes of its access tokens','remove it in Settings','keeps what it already received']) expect(body).toContain(fact);
 });
});
describe('privacy policy and the Meta Pixel',()=>{
 it('describes the pixel exactly when it is switched on',()=>{
  const html=renderToStaticMarkup(createElement(LegalPage,{slug:'privacy'}));
  expect(html.includes('Meta Pixel')).toBe(isPixelId(META_PIXEL_ID));
 });
 it('says what Meta receives, where the pixel stays off and how to opt out',()=>{
  const [heading,body]=metaPixelPrivacySection;
  expect(heading).toBe('Advertising measurement');
  for(const fact of ['measure visits, sign-ups and briefs posted','device and browser','without your name, your email or the brief’s contents or budget','Signed-in pages','iPhone app','Global Privacy Control','Do Not Track','Ad preferences']) expect(body).toContain(fact);
 });
});
describe('privacy policy and Google Analytics',()=>{
 it('describes Google Analytics exactly when it is switched on',()=>{
  const html=renderToStaticMarkup(createElement(LegalPage,{slug:'privacy'}));
  expect(html.includes('Google Analytics sets cookies')).toBe(measurementIdFrom(GA_MEASUREMENT_ID)!==null);
 });
 it('says what Google receives, what is stripped, where it stays off and how to opt out',()=>{
  const [heading,body]=googleAnalyticsPrivacySection;
  expect(heading).toBe('Google Analytics');
  for(const fact of ['IP address','the site that linked to it','whether you used email or Google','without their query string','utm_','Google signals and ad personalization are turned off','sets cookies','signed-in pages','iPhone app','Global Privacy Control','Do Not Track','tools.google.com/dlpage/gaoptout']) expect(body).toContain(fact);
 });
 it('tells Meta readers that Google sign-ups count and private links send nothing',()=>{
  const [,body]=metaPixelPrivacySection;
  expect(body).toContain('with email or with Google');
  expect(body).toContain('payment link or a sign-in code');
 });
});
