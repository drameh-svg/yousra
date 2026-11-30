// Brand-backed Serper sources for shopper aesthetics — mirrors FEED_BRANDS rotation for modesty.
// Config-editable JSON. Style retailers are rotated into every style-filtered search; coverage/price still apply.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifierStyle } from './taxonomy.mjs';
import { serper, discoveryCandidates, keepPrioritySites } from './discovery.mjs';
import { hash } from './util.mjs';

const path = join(dirname(fileURLToPath(import.meta.url)), 'aesthetic-sources.json');
let sources;
try { sources = JSON.parse(readFileSync(path, 'utf8')); } catch { sources = {}; }

function normalizeRetailer(entry) {
  if (!entry) return null;
  if (typeof entry === 'string') {
    const name = entry.trim();
    return name ? { name, domain: '' } : null;
  }
  const name = String(entry.name || '').trim();
  if (!name) return null;
  return { name, domain: String(entry.domain || '').trim().toLowerCase().replace(/^www\./, '') };
}

export function aestheticSourceConfig(style) {
  const key = classifierStyle(style);
  if (!key || !sources[key]) return null;
  return { style: key, ...sources[key] };
}

/** Named retailers for a style (always non-empty for the seven labels once backups are configured). */
export function styleRetailers(style) {
  const cfg = aestheticSourceConfig(style);
  if (!cfg) return [];
  return (cfg.retailers || []).map(normalizeRetailer).filter(Boolean);
}

/** Brand names only — used when rotating Serper queries like FEED_BRANDS. */
export function styleBrandNames(style) {
  return styleRetailers(style).map(r => r.name);
}

/** Build a capped list of Serper queries for an aesthetic (retailers + broad + marketplaces). */
export function aestheticQueries(style, { max = 16 } = {}) {
  const cfg = aestheticSourceConfig(style);
  if (!cfg) return [];
  const retailers = styleRetailers(style).map(r => ({ kind: 'retailer', q: `${r.name} women clothing`, brand: r.name, domain: r.domain || '' }));
  const broads = (cfg.queries || []).map(q => ({ kind: 'broad', q }));
  const markets = (cfg.marketplaces || []).filter(m => m.site && m.query).map(m => ({ kind: 'marketplace', q: `${m.query} site:${m.site}` }));
  // Keep every listed brand in the pool when possible; always reserve room for at least one broad query.
  const reserve = Math.min(2, broads.length) + Math.min(1, markets.length);
  const retailerSlots = Math.max(1, max - reserve);
  return [...retailers.slice(0, retailerSlots), ...broads, ...markets].slice(0, max);
}

/**
 * Run additional aesthetic-scoped Serper searches and return deduped candidates
 * (same URL-hash dedupe as discoveryCandidates). Stamps aestheticQuery so ranking
 * can fail open without Modal. Does not bypass coverage/price later.
 */
export async function discoverAestheticExtras(style, { page = 1, limit = 12 } = {}) {
  const key = classifierStyle(style);
  const queries = aestheticQueries(style);
  if (!key || !queries.length || !process.env.SERPER_API_KEY) return [];
  const jobs = queries.flatMap(({ q }) => [
    serper('images', q, page),
    serper('shopping', q, page),
  ]);
  const settled = await Promise.allSettled(jobs);
  const payloads = settled.filter(r => r.status === 'fulfilled').map(r => r.value);
  if (!payloads.length) return [];
  const candidates = discoveryCandidates(payloads);
  return keepPrioritySites(candidates, limit).map(p => ({
    ...p,
    discoverySource: p.discoverySource || 'serper',
    aestheticQuery: key,
    aestheticQueryKey: hash(`${key}:${p.url}`).slice(0, 16),
  }));
}

export { sources as aestheticSourcesFile };
