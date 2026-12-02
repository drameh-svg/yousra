import test from 'node:test';
import assert from 'node:assert/strict';
import { aesthetics, aestheticFilterId, products } from '../lib/products.ts';
import { coverageScore, modestCatalogPass, REVEALING, revealingReason } from '../lib/modest-clothes.ts';
import { curatedProducts } from '../src/curated.mjs';
import { hiddenReason } from '../src/shop-filter.mjs';
import { defaultPreferences, modestyMatch, presetRules } from '../src/preferences.mjs';

// Mirror lib/aesthetic-tiles.ts pick logic here so Node can test without Next path resolution.
function modestLabeledClothes(aesthetic) {
  return products.filter((p) => p.aesthetic === aesthetic && modestCatalogPass(p));
}
function pickStyleTileProduct(aesthetic) {
  const pool = modestLabeledClothes(aesthetic);
  assert.ok(pool.length, `No modest labeled clothes for ${aesthetic}`);
  return [...pool].sort((a, b) => {
    const byCover = coverageScore(b) - coverageScore(a);
    if (byCover) return byCover;
    return Number(a.id) - Number(b.id);
  })[0];
}

test('every SigLIP style has labeled clothes in the curated dataset', () => {
  for (const aesthetic of aesthetics) {
    assert.ok(
      products.some((p) => p.aesthetic === aesthetic),
      `missing clothes for ${aesthetic}`,
    );
  }
});

test('style tiles use modest labeled clothes — unique image per style', () => {
  const images = new Set();
  const productIds = new Set();
  for (const aesthetic of aesthetics) {
    const product = pickStyleTileProduct(aesthetic);
    assert.equal(product.aesthetic, aesthetic);
    assert.ok(modestCatalogPass(product), `${aesthetic} tile failed modest filter`);
    assert.equal(revealingReason(product), null);
    assert.ok(aestheticFilterId[aesthetic]);
    assert.ok(!images.has(product.image), `duplicate tile image for ${aesthetic}`);
    assert.ok(!productIds.has(product.id), `duplicate tile product for ${aesthetic}`);
    images.add(product.image);
    productIds.add(product.id);
  }
  assert.equal(images.size, 7);
});

test('modest filter mirrors shop-filter revealing cues on title+description', () => {
  assert.ok(REVEALING.test('sheer mesh mini dress'));
  assert.equal(
    revealingReason({ title: 'Botanical Print Mesh Maxi Skirt', description: 'A-line mesh maxi' }),
    'revealing',
  );
  assert.equal(
    revealingReason({ title: 'Off-Shoulder Top', description: 'easy tee' }),
    'revealing',
  );
  assert.equal(
    revealingReason({ title: 'Lace Flower Abaya Set — Pink', description: 'full-length silhouette' }),
    null,
  );
});

test('mesh / sheer / off-shoulder catalog pieces stay out of modest style pools', () => {
  const blocked = products.filter((p) => ['8', '12', '15'].includes(p.id));
  assert.equal(blocked.length, 3);
  for (const p of blocked) assert.equal(modestCatalogPass(p), false, p.id);
  assert.ok(!modestLabeledClothes('Earthy').some((p) => p.id === '8'));
  assert.ok(!modestLabeledClothes('Coquette').some((p) => p.id === '12'));
  assert.ok(!modestLabeledClothes('Grunge').some((p) => p.id === '15'));
});

test('Streetwear tile prefers covered long-sleeve labeled clothes over skirt-only', () => {
  const tile = pickStyleTileProduct('Streetwear');
  assert.equal(tile.id, '31');
  assert.match(tile.description, /long-sleeve/i);
});

test('picked tiles also pass feed modestyMatch at moderate coverage', () => {
  const prefs = defaultPreferences();
  for (const c of Object.keys(prefs.rules)) prefs.rules[c] = presetRules('moderate', c);
  for (const aesthetic of aesthetics) {
    const tile = pickStyleTileProduct(aesthetic);
    const curated = curatedProducts.find((p) => p.id === tile.productId || p.id === tile.id);
    assert.ok(curated, tile.id);
    assert.equal(hiddenReason({ ...curated, demo: false }), null, `${aesthetic} hard-hide`);
    assert.equal(modestyMatch(curated, prefs).pass, true, `${aesthetic} modestyMatch`);
  }
});
