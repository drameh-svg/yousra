// Curated Explore outfit pins from the team's localboard exports (streetwear, y2k, earthy, …).
// Photos live under public/explore/<style>/ and are served as static assets.
// Posts are seeded into the outfit store on first read so likes/reports work.
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { store } from './store.mjs';
import { ensurePerson } from './collections.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..');
const meta = JSON.parse(await readFile(join(here, 'explore-pins.json'), 'utf8'));

// Must be a UUID: Supabase `records.owner` is uuid-typed (string ids break /api/outfits).
export const CURATED_OUTFIT_OWNER = '00000000-0000-4000-8000-0000000000e1';
export const explorePins = Array.isArray(meta.items) ? meta.items : [];
export const explorePinById = new Map(explorePins.map(p => [p.id, p]));

export const isCuratedOutfitId = id => explorePinById.has(id);

function publicImagePath(image) {
  // "/explore/streetwear/01.jpg" → public/explore/streetwear/01.jpg
  const rel = String(image || '').replace(/^\//, '');
  if (!rel.startsWith('explore/') || rel.includes('..')) return null;
  return join(ROOT, 'public', rel);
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

export function curatedPost(pin) {
  return {
    id: pin.id,
    owner: CURATED_OUTFIT_OWNER,
    authorName: pin.authorName || 'Yusra',
    caption: pin.caption || '',
    styles: Array.isArray(pin.styles) ? pin.styles : [],
    occasion: pin.occasion || 'everyday',
    tagged: [],
    pieces: [],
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
  };
}

let seeding = null;
/** Idempotent: insert any missing curated outfit posts (metadata only). Never throws to callers. */
export async function ensureExplorePins() {
  if (!explorePins.length) return;
  if (!seeding) {
    seeding = (async () => {
      await ensurePerson(CURATED_OUTFIT_OWNER, 'Yusra');
      for (const pin of explorePins) {
        if (await store.get('outfit_post', pin.id)) continue;
        await store.put('outfit_post', pin.id, curatedPost(pin), CURATED_OUTFIT_OWNER);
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
