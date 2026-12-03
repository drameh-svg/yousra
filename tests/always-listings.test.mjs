import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.AUTH_MODE='local';process.env.STORAGE='local';process.env.NODE_ENV='test';process.env.PRIORITY_SITES='';process.env.STARTER_POOL='false';process.env.FEED_PREWARM='false';process.env.APP_ORIGIN='http://localhost:3000';
for (const k of ['SERPER_API_KEY','GEMINI_API_KEY','ANTHROPIC_API_KEY','DISCOVERY_PROVIDER','VISION_PROVIDER']) delete process.env[k];
process.env.LOCAL_DB_PATH=join(await mkdtemp(join(tmpdir(),'yousra-always-')),'test.sqlite');

const { alwaysListingProducts, alwaysIncludeForFeed, ensureAlwaysListings, withAlwaysListings } = await import('../src/always-listings.mjs');
const { isProductUrl } = await import('../src/product-url.mjs');
const { rankProducts } = await import('../src/rank.mjs');
const { defaultPreferences } = await import('../src/preferences.mjs');
const { store } = await import('../src/store.mjs');

test('spreadsheet always-listings ship with styles and product URLs', () => {
  assert.ok(alwaysListingProducts.length >= 10);
  assert.ok(alwaysListingProducts.every(p => p.alwaysInclude && p.id.startsWith('always-')));
  assert.ok(alwaysListingProducts.some(p => p.styles.includes('grunge')));
  assert.ok(alwaysListingProducts.some(p => p.styles.includes('coquette')));
  assert.ok(alwaysListingProducts.some(p => p.styles.includes('y2k')));
  assert.ok(isProductUrl(alwaysListingProducts.find(p => p.store.includes('etsy')).url), 'Etsy /listing/ counts as a product URL');
});

test('always-listings merge into catalog and seed the store', async () => {
  await ensureAlwaysListings();
  const seeded = await store.get('product', 'always-01');
  assert.equal(seeded?.alwaysInclude, true);
  assert.ok(seeded?.image);
  const merged = withAlwaysListings([]);
  assert.ok(merged.some(p => p.id === 'always-01'));
  const withImg = alwaysIncludeForFeed(merged);
  assert.ok(withImg.length >= 5, 'listings that have images are feed-ready');
  assert.ok(withImg.every(p => p.image));
});

test('always-include listings pass ranking even without discovery images heuristics', () => {
  const profile = { id: 'p', preferences: defaultPreferences(), swipes: [] };
  const etsy = alwaysListingProducts.find(p => p.store.includes('etsy'));
  const ranked = rankProducts([{ ...etsy, image: 'https://cdn.example/etsy.jpg' }], profile, [], [], {}, '', true);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].id, etsy.id);
});
