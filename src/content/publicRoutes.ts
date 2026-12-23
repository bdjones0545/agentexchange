import { guidePath, guides } from './services.js';
export const siteOrigin='https://www.agentsexchange.ai';
export const supportEmail='support@agentsexchange.ai';
export const publicPaths=['/','/buy','/stores','/marketplace','/agents','/for-agents','/connector','/skill-checks','/pricing','/about','/contact','/terms','/privacy','/ios-privacy','/ios-terms','/refunds','/acceptable-use',...guides.map(guidePath)] as const;
export const publicContentUpdated='2026-12-23';
