// Following and saving: public profiles (/people/[id]), follows, bookmarked public collections and liked outfits.
// Each shopper's own follows and bookmarks live in one private 'social' record; follower counts live on the
// followed shopper's 'person' record. Neither ever exposes an account id or an email.
import { store, mutate } from './store.mjs';
import { collectionCard, personId } from './collections.mjs';
import { listOutfits, postCard } from './outfits.mjs';
import { hash, HttpError, now } from './util.mjs';

const socialInitial = () => ({ following: {}, savedCollections: {} });
const followerKey = userId => hash(`follow:${userId}`).slice(0, 16);
export async function social(userId) {
  if (!userId) return socialInitial();
  return await store.get('social', userId, userId) || socialInitial();
}
const updateSocial = (userId, fn) => mutate('social', userId, userId, socialInitial(), fn);

// A profile exists once she has shared something. Older outfits (posted before profiles existed) still resolve.
async function findPerson(pid) {
  const person = await store.get('person', pid);
  if (person) return person;
  const post = (await store.list('outfit_post', undefined, 2000)).find(p => p.owner && personId(p.owner) === pid && p.status === 'approved');
  if (!post) return null;
  await store.create('person', pid, { id: pid, owner: post.owner, name: post.authorName, followers: {}, followerCount: 0, createdAt: now(), version: 0 }, post.owner);
  return await store.get('person', pid);
}
const publicPerson = (p, extra = {}) => ({ id: p.id, name: p.name, followerCount: p.followerCount || 0, ...extra });

export async function personView(pid, viewer, catalogById) {
  const person = await findPerson(pid);
  if (!person) throw new HttpError(404, 'This profile does not exist');
  const mine = viewer?.id === person.owner;
  const posts = (await store.list('outfit_post', person.owner, 500)).filter(p => !p.hidden && (p.status === 'approved' || mine))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // Shared collections need a signed-in viewer, as everywhere else on Yusra.
  const collections = viewer ? (await store.list('public_collection', person.owner, 100)).map(c => collectionCard(c, catalogById)).filter(c => c.count) : [];
  const theirs = await social(person.owner), mineSocial = viewer && !mine ? await social(viewer.id) : null;
  return {
    person: publicPerson(person, {
      outfitCount: posts.filter(p => p.status === 'approved').length,
      likeCount: posts.filter(p => p.status === 'approved').reduce((n, p) => n + (p.likeCount || 0), 0),
      followingCount: Object.keys(theirs.following).length,
      collectionCount: collections.length,
    }),
    mine, following: !!person.followers?.[viewer ? followerKey(viewer.id) : ''], signedIn: !!viewer,
    outfits: posts.map(p => postCard(p, viewer)),
    collections: collections.map(c => ({ ...c, saved: !!mineSocial?.savedCollections[c.id] })),
  };
}

export async function follow(pid, account, on) {
  if (!account?.id) throw new HttpError(401, 'Sign in to follow people');
  const person = await findPerson(pid);
  if (!person) throw new HttpError(404, 'This profile does not exist');
  if (person.owner === account.id) throw new HttpError(400, "You can't follow yourself");
  const key = followerKey(account.id);
  const updated = await mutate('person', pid, person.owner, person, p => {
    p.followers ||= {}; if (on) p.followers[key] = 1; else delete p.followers[key];
    p.followerCount = Object.keys(p.followers).length; return p;
  });
  await updateSocial(account.id, s => { if (on) s.following[pid] = now(); else delete s.following[pid]; return s; });
  return { following: !!on, followerCount: updated.followerCount };
}

export async function followingList(account) {
  const s = await social(account.id);
  const people = (await Promise.all(Object.keys(s.following).map(pid => store.get('person', pid)))).filter(Boolean);
  return people.map(p => publicPerson(p));
}

// The Following tab on Explore: approved outfits and public collections from people she follows.
export async function followingFeed(account, catalogById) {
  const s = await social(account.id), pids = Object.keys(s.following);
  if (!pids.length) return { people: 0, items: [], collections: [] };
  const people = (await Promise.all(pids.map(pid => store.get('person', pid)))).filter(Boolean);
  const owners = new Set(people.map(p => p.owner));
  const items = await listOutfits(account, { owners });
  const collections = (await store.list('public_collection', undefined, 300)).filter(c => pids.includes(c.ownerPid))
    .map(c => ({ ...collectionCard(c, catalogById), saved: !!s.savedCollections[c.id] })).filter(c => c.count).slice(0, 24);
  return { people: people.length, items, collections };
}

// Bookmarks: the collection stays hers and keeps updating; it disappears if she makes it private again.
export async function saveCollection(collectionId, account, on) {
  const c = await store.get('public_collection', collectionId);
  if (on && !c) throw new HttpError(404, 'This collection is private or no longer exists');
  if (on && c.ownerPid === personId(account.id)) throw new HttpError(400, "That's your own collection");
  await updateSocial(account.id, s => { if (on) s.savedCollections[collectionId] = now(); else delete s.savedCollections[collectionId]; return s; });
  return { saved: !!on };
}
export async function savedCollections(account, catalogById) {
  const s = await social(account.id);
  const ids = Object.entries(s.savedCollections).sort((a, b) => b[1].localeCompare(a[1])).map(([id]) => id);
  const found = (await Promise.all(ids.map(id => store.get('public_collection', id)))).filter(Boolean);
  return found.map(c => ({ ...collectionCard(c, catalogById), saved: true })).filter(c => c.count);
}
export async function markSaved(account, cards) {
  const s = await social(account?.id);
  return cards.map(c => ({ ...c, saved: !!s.savedCollections[c.id] }));
}

// Account deletion: take her out of every follower count before her own records are removed.
export async function forgetSocial(userId) {
  const s = await social(userId), key = followerKey(userId);
  for (const pid of Object.keys(s.following)) {
    const person = await store.get('person', pid);
    if (person) await mutate('person', pid, person.owner, person, p => { delete p.followers?.[key]; p.followerCount = Object.keys(p.followers || {}).length; return p; }).catch(() => {});
  }
}
