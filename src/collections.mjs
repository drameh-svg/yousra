// Public collections. A shopper's collections live in her private library record; when she makes one public,
// a copy is published as kind='public_collection' (owner = her id) and kept in sync on every change.
import { store, mutate } from './store.mjs';
import { hash, HttpError, now, text } from './util.mjs';

export const shareName = value => text(value, 40) || 'A Yusra shopper';

// Public profiles. A shopper gets one the first time she shares (an outfit or a public collection).
// Profiles are addressed by a hashed id, so her account id never appears in a URL.
export const personId = ownerId => hash(`person:${ownerId}`).slice(0, 16);
export async function ensurePerson(ownerId, name) {
  const id = personId(ownerId), shown = shareName(name);
  await store.create('person', id, { id, owner: ownerId, name: shown, followers: {}, followerCount: 0, createdAt: now(), version: 0 }, ownerId);
  const current = await store.get('person', id);
  if (current && name && current.name !== shown) await mutate('person', id, ownerId, current, p => { p.name = shown; return p; });
  return id;
}
// A public collection as a card: newest pieces first as the cover, empty ones dropped by the caller.
export function collectionCard(c, catalogById) {
  const items = c.productIds.map(id => catalogById.get(id)).filter(Boolean);
  return { id: c.id, name: c.name, ownerName: c.ownerName, ownerId: c.ownerPid || null, count: items.length, updatedAt: c.updatedAt, cover: items.slice(0, 4) };
}

export async function syncPublic(ownerId, collection) {
  if (!collection || collection.system || !collection.public) return store.remove('public_collection', collection?.id, ownerId);
  const ownerPid = await ensurePerson(ownerId, collection.ownerName);
  return store.put('public_collection', collection.id, {
    id: collection.id, name: collection.name, ownerName: shareName(collection.ownerName), ownerPid,
    productIds: collection.productIds.slice(0, 500), updatedAt: now(),
  }, ownerId);
}
export const unpublish = (ownerId, collectionId) => store.remove('public_collection', collectionId, ownerId);

// Newest first; empty collections are hidden. Covers are the first few pieces that still exist.
export async function listPublic(catalogById, limit = 60) {
  const all = (await store.list('public_collection', undefined, 200)).filter(c => c.productIds?.length);
  return all.slice(0, limit).map(c => collectionCard(c, catalogById)).filter(c => c.count);
}
export async function getPublic(id, catalogById) {
  const c = await store.get('public_collection', id);
  if (!c) throw new HttpError(404, 'This collection is private or no longer exists');
  return { collection: { id: c.id, name: c.name, ownerName: c.ownerName, ownerId: c.ownerPid || null, updatedAt: c.updatedAt }, items: c.productIds.map(x => catalogById.get(x)).filter(Boolean) };
}
