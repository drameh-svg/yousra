// Curated Explore outfit pins from the team's localboard exports (streetwear, y2k, earthy, …).
// Photos live under public/explore/<style>/ and are served as static assets.
// Each pin is treated as a shoppable product card whose image is the localboard photo,
// linked out to a retailer page with a similar piece (not a claim that the photo is that listing).
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { store } from './store.mjs';
import { ensurePerson } from './collections.mjs';
import { host, safeUrl } from './util.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..');
const meta = JSON.parse(await readFile(join(here, 'explore-pins.json'), 'utf8'));

// Must be a UUID: Supabase `records.owner` is uuid-typed (string ids break /api/outfits).
export const CURATED_OUTFIT_OWNER = '00000000-0000-4000-8000-0000000000e1';
export const explorePins = Array.isArray(meta.items) ? meta.items : [];
export const explorePinById = new Map(explorePins.map(p => [p.id, p]));

export const isCuratedOutfitId = id => explorePinById.has(id);
export const isExplorePinProductId = id => String(id || '').startsWith('product-explore-');

function publicImagePath(image) {
  // "/explore/streetwear/01.jpg" → public/explore/streetwear/01.jpg
  const rel = String(image || '').replace(/^\//, '');
  if (!rel.startsWith('explore/') || rel.includes('..')) return null;
  return join(ROOT, 'public', rel);
}

export function isLocalExploreImage(value) {
  return typeof value === 'string' && value.startsWith('/explore/') && !value.includes('..');
}

export async function readExplorePinImage(pin) {
  const path = publicImagePath(pin?.image);
  if (!path) return null;
  try {
    const data = await readFile(path);
    return { mime: 'image/jpeg', data: data.toString('base64'), bytes: data };
  } catch {
    return null;
  }
}

/** Catalog product: localboard photo + outbound link to a similar retailer listing. */
export function explorePinProduct(pin) {
  const url = safeUrl(pin.shopUrl) || pin.shopUrl;
  const title = String(pin.title || 'Explore look').slice(0, 200);
  const image = isLocalExploreImage(pin.image) ? pin.image : null;
  const description = String(pin.description || '').trim()
    || 'Explore look — photo from the team board. Shop link goes to a similar piece at the retailer, not this exact listing.';
  return {
    id: pin.productId || `product-${pin.id}`,
    url,
    title,
    description: description.slice(0, 2000),
    store: pin.shopStore || host(url),
    brand: '',
    price: null,
    currency: 'USD',
    images: image ? [image] : [],
    image,
    thumbnail: image,
    sizes: [],
    shippingUS: 'unknown',
    availability: 'unknown',
    category: pin.category || 'top',
    colors: Array.isArray(pin.colors) ? pin.colors : [],
    attributes: {},
    styles: Array.isArray(pin.styles) ? pin.styles : [],
    evidence: {},
    confidence: 0.4,
    analysisSource: 'explore-pin',
    imageSource: 'explore-pin',
    productPage: true,
    localImage: true,
    explorePin: true,
    discoveredAt: pin.createdAt || '2026-12-03T00:00:00.000Z',
    analyzedAt: pin.createdAt || '2026-12-03T00:00:00.000Z',
    discoverySource: 'explore-localboard',
    demo: false,
  };
}

export const explorePinProducts = explorePins.map(explorePinProduct);
export const explorePinProductById = new Map(explorePinProducts.map(p => [p.id, p]));

export function curatedPost(pin) {
  const product = explorePinProduct(pin);
  const shopUrl = safeUrl(pin.shopUrl);
  return {
    id: pin.id,
    owner: CURATED_OUTFIT_OWNER,
    authorName: pin.authorName || 'Yusra',
    caption: pin.caption || '',
    styles: Array.isArray(pin.styles) ? pin.styles : [],
    occasion: pin.occasion || 'everyday',
    tagged: shopUrl ? [{ label: product.title, url: shopUrl }] : [],
    pieces: [{
      label: product.title,
      category: product.category,
      colors: product.colors,
      query: pin.searchQuery || product.title,
    }],
    detection: 'done',
    status: 'approved',
    likes: {},
    likeCount: 0,
    reports: {},
    createdAt: pin.createdAt || '2026-12-03T00:00:00.000Z',
    version: 0,
    curated: true,
    imagePath: pin.image,
    pinUrl: pin.pinUrl || null,
    productId: product.id,
  };
}

let seeding = null;
/** Idempotent: insert missing curated outfit posts + companion products. Never throws to callers. */
export async function ensureExplorePins() {
  if (!explorePins.length) return;
  if (!seeding) {
    seeding = (async () => {
      await ensurePerson(CURATED_OUTFIT_OWNER, 'Yusra');
      for (const pin of explorePins) {
        const post = curatedPost(pin);
        const existing = await store.get('outfit_post', pin.id);
        if (!existing) await store.put('outfit_post', pin.id, post, CURATED_OUTFIT_OWNER);
        else if (!(existing.pieces || []).length || !existing.productId) {
          await store.put('outfit_post', pin.id, {
            ...existing,
            pieces: post.pieces,
            tagged: existing.tagged?.length ? existing.tagged : post.tagged,
            productId: post.productId,
            curated: true,
            imagePath: existing.imagePath || post.imagePath,
          }, CURATED_OUTFIT_OWNER);
        }
      }
    })().catch(err => {
      console.error('ensureExplorePins failed', err?.message || err);
    }).finally(() => { seeding = null; });
  }
  await seeding;
}

/** Merge DB posts with curated pins so Explore still fills if store seeding fails. */
export function withCuratedOutfits(posts) {
  const byId = new Map((posts || []).map(p => [p.id, p]));
  for (const pin of explorePins) {
    if (!byId.has(pin.id)) byId.set(pin.id, curatedPost(pin));
  }
  return [...byId.values()];
}

