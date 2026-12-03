// Team-picked product listings that must appear in the catalog and For You feed every time
// (from the aesthetic spreadsheet), regardless of discovery/search.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { store } from './store.mjs';
import { inferListing } from './discovery.mjs';
import { host, now, safeUrl } from './util.mjs';
import { background } from './background.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const meta = JSON.parse(readFileSync(join(here, 'always-listings.json'), 'utf8'));

export const alwaysListingSpecs = Array.isArray(meta.items) ? meta.items : [];

function canonicalUrl(raw) {
  const url = safeUrl(raw);
  if (!url) return null;
  const u = new URL(url);
  u.hash = '';
  for (const key of [...u.searchParams.keys()]) {
    if (/^utm_|^(gclid|fbclid|srsltid|epik|pins_campaign_id|pp)$/i.test(key)) u.searchParams.delete(key);
  }
  // Keep variant for Shopify when present.
  return u.href;
}

function guessCategory(title, inferred) {
  if (inferred && inferred !== 'unknown') return inferred;
  const t = String(title || '').toLowerCase();
  if (/\bskirt\b/.test(t)) return 'skirt';
  if (/\bdress|pinafore|set\b/.test(t)) return 'dress';
  if (/\bjacket|coat|cardigan\b/.test(t)) return 'outerwear';
  if (/\bpants|trouser|jeans\b/.test(t)) return 'pants';
  return 'top';
}

export function alwaysListingProduct(spec) {
  const url = canonicalUrl(spec.url) || spec.url;
  const title = String(spec.title || host(url) || 'Product').slice(0, 200);
  const description = String(spec.description || '').slice(0, 2000);
  const { evidence, ...attrs } = inferListing(title, description);
  const styles = Array.isArray(spec.styles) ? spec.styles.filter(Boolean) : [];
  const image = safeUrl(spec.image) || null;
  const category = spec.category || guessCategory(title, attrs.category);
  return {
    id: spec.id,
    url,
    title,
    description,
    store: spec.store || host(url),
    brand: '',
    price: null,
    currency: 'USD',
    images: image ? [image] : [],
    image,
    thumbnail: image,
    sizes: [],
    shippingUS: 'unknown',
    availability: 'unknown',
    ...attrs,
    category,
    // Prefer spreadsheet aesthetics over title-inferred soft tags.
    styles: styles.length ? styles : attrs.styles || [],
    evidence,
    confidence: 0.55,
    analysisSource: 'team-spreadsheet',
    imageSource: image ? 'team-spreadsheet' : null,
    productPage: true,
    discoveredAt: '2026-12-03T00:00:00.000Z',
    analyzedAt: '2026-12-03T00:00:00.000Z',
    discoverySource: 'team-spreadsheet',
    alwaysInclude: true,
    demo: false,
  };
}

export const alwaysListingProducts = alwaysListingSpecs.map(alwaysListingProduct);
export const alwaysListingById = new Map(alwaysListingProducts.map(p => [p.id, p]));

let seeding = null;
let enrichScheduled = false;
/** Seed spreadsheet listings into the product store (idempotent). */
export async function ensureAlwaysListings() {
  if (!alwaysListingProducts.length) return;
  if (!seeding) {
    seeding = (async () => {
      for (const p of alwaysListingProducts) {
        const existing = await store.get('product', p.id);
        if (existing?.alwaysInclude && (existing.image || !p.image)) continue;
        const merged = existing
          ? {
              ...p,
              ...existing,
              alwaysInclude: true,
              styles: [...new Set([...(p.styles || []), ...(existing.styles || [])])],
              image: existing.image || p.image,
              images: (existing.images?.length ? existing.images : p.images) || [],
              productPage: true,
              demo: false,
            }
          : p;
        await store.put('product', p.id, merged);
      }
      if (!enrichScheduled && alwaysListingProducts.some(p => !p.image)) {
        enrichScheduled = true;
        scheduleAlwaysListingEnrichment();
      }
    })().catch(err => {
      console.error('ensureAlwaysListings failed', err?.message || err);
    }).finally(() => { seeding = null; });
  }
  await seeding;
}

/** Catalog merge: store products + in-memory always listings (store wins on id). */
export function withAlwaysListings(products) {
  const byId = new Map((products || []).map(p => [p.id, p]));
  for (const p of alwaysListingProducts) {
    if (!byId.has(p.id)) byId.set(p.id, p);
    else byId.set(p.id, { ...p, ...byId.get(p.id), alwaysInclude: true, demo: false });
  }
  return [...byId.values()];
}

/** Front of every unfiltered For You feed: team listings that currently have an image. */
export function alwaysIncludeForFeed(all, styleFilter = '') {
  return alwaysListingProducts
    .map(p => all.find(x => x.id === p.id) || p)
    .filter(p => p.image && p.productPage !== false && p.availability !== 'out_of_stock')
    .filter(p => !styleFilter || (p.styles || []).includes(styleFilter));
}

/** Best-effort image fill for listings that retailers block from this environment. */
export async function enrichAlwaysListingImages() {
  if (process.env.NODE_ENV === 'test' || process.env.ALWAYS_LISTINGS_ENRICH === 'false') return;
  if (!process.env.SERPER_API_KEY) return;
  const { discover } = await import('./discovery.mjs');
  for (const p of alwaysListingProducts.filter(x => !x.image)) {
    try {
      const q = `${p.title} site:${host(p.url)}`;
      const found = await discover(q, 1, { lite: true, site: host(p.url) });
      const match = found.find(x => host(x.url) === host(p.url) && x.image) || found.find(x => x.image);
      if (!match?.image) continue;
      const existing = await store.get('product', p.id);
      const next = {
        ...(existing || alwaysListingById.get(p.id)),
        image: match.image,
        images: [match.image],
        imageSource: 'serper',
        alwaysInclude: true,
        demo: false,
        productPage: true,
        updatedAt: now(),
      };
      await store.put('product', p.id, next);
      p.image = match.image;
      p.images = [match.image];
    } catch (e) {
      console.error('enrichAlwaysListingImages', p.id, e?.message || e);
    }
  }
}

export function scheduleAlwaysListingEnrichment() {
  background(enrichAlwaysListingImages());
}
