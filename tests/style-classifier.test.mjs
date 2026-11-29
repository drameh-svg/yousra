import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.AUTH_MODE = 'local';
process.env.STORAGE = 'local';
process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = 'http://localhost:3000';
process.env.LOCAL_DB_PATH = join(await mkdtemp(join(tmpdir(), 'yousra-style-')), 'test.sqlite');
delete process.env.STYLE_WORKER_URL;
delete process.env.STYLE_WORKER_SECRET;
delete process.env.SERPER_API_KEY;
// Unit tests must not download ONNX; brand-backup + LR math are covered without the Hub.
process.env.STYLE_INFER_BACKEND = 'off';

const { aestheticMatch, styleFilterMatch, styleMatchPolicy, shouldClassify, classifyProduct, classifyStyleBatch, isStyleBrandProduct, styleClassifierConfigured, styleInferBackend } = await import('../src/style-classifier.mjs');
const { store } = await import('../src/store.mjs');
const { rankProducts } = await import('../src/rank.mjs');
const { defaultPreferences } = await import('../src/preferences.mjs');
const { discoveryCandidates } = await import('../src/discovery.mjs');
const { aestheticQueries, styleBrandNames, styleRetailers } = await import('../src/aesthetic-sources.mjs');
const { sanitizeStyles } = await import('../src/style-preferences.mjs');
const { feedQuery } = await import('../src/feed.mjs');
const { loadStyleLrWeights, rankStylesFromEmbedding, predictStyleProba } = await import('../src/style-lr.mjs');

const prefs = () => {
  const p = defaultPreferences();
  p.rules.dress.sleeves = 'long';
  p.rules.dress.length = 'maxi';
  return p;
};
const garment = (id, overrides = {}) => ({
  id,
  title: 'Blue maxi dress',
  description: '',
  category: 'dress',
  styles: ['earthy'],
  colors: ['blue'],
  attributes: { sleeves: 'long', length: 'maxi' },
  confidence: 0.9,
  analysisSource: 'vision+description',
  shippingUS: 'unknown',
  price: 40,
  currency: 'USD',
  sizes: ['m'],
  brand: 'OtherBrand',
  store: 'otherbrand.example',
  url: 'https://otherbrand.example/products/blue-maxi',
  productPage: true,
  image: 'https://cdn.example/img.jpg',
  ...overrides,
});

function withRanks(id, ranks, extra = {}) {
  return garment(id, {
    styleClassification: {
      status: 'ok',
      modelVersion: 'google/siglip2-base-patch16-224+trained_classifier',
      ranked: ranks.map((r, i) => ({ style: r.style, score: r.score, rank: i + 1 })),
      classifiedAt: '2026-11-28T00:00:00.000Z',
    },
    ...extra,
  });
}

test('no-style searches are not restricted to the seven classifier categories', () => {
  const profile = { preferences: prefs(), swipes: [] };
  const products = [
    garment('a', { styles: ['coquette'], styleClassification: undefined }),
    garment('b', { styles: ['earthy'] }),
  ];
  assert.equal(rankProducts(products, profile, [], [], {}).length, 2);
});

test('style in 2nd and 3rd position can match, with unequal rank weights', () => {
  const policy = styleMatchPolicy();
  assert.ok(policy.weights[1] > policy.weights[2]);
  assert.ok(policy.weights[2] > policy.weights[3]);
  const second = withRanks('s2', [
    { style: 'y2k', score: 0.4 },
    { style: 'earthy', score: 0.25 },
    { style: 'grunge', score: 0.1 },
  ]);
  const third = withRanks('s3', [
    { style: 'y2k', score: 0.4 },
    { style: 'grunge', score: 0.2 },
    { style: 'earthy', score: 0.15 },
  ]);
  assert.equal(aestheticMatch(second, 'earthy').pass, true);
  assert.equal(aestheticMatch(second, 'earthy').rank, 2);
  assert.equal(aestheticMatch(third, 'earthy').pass, true);
  assert.equal(aestheticMatch(third, 'earthy').rank, 3);
  assert.ok(aestheticMatch(second, 'earthy').weight > aestheticMatch(third, 'earthy').weight);

  const profile = { preferences: prefs(), swipes: [] };
  const ranked = rankProducts([second, third], profile, [], [], { style: 'earthy' });
  assert.deepEqual(ranked.map(x => x.id), ['s2', 's3']);
  assert.ok(ranked[0].match.score > ranked[1].match.score);
});

test('trained classification miss is not overridden by style brand; unclassified brand still passes backup', () => {
  const profile = { preferences: prefs(), swipes: [] };
  const classifiedMiss = garment('miss', {
    brand: 'Kotn',
    store: 'kotn.com',
    url: 'https://kotn.com/products/miss',
    styles: ['90s_minimalism'],
    styleClassification: { status: 'ok', ranked: [{ style: 'y2k', score: 0.5, rank: 1 }] },
  });
  assert.equal(aestheticMatch(classifiedMiss, '90s_minimalism').pass, false);
  assert.equal(isStyleBrandProduct(classifiedMiss, '90s_minimalism'), true);
  assert.equal(styleFilterMatch(classifiedMiss, '90s_minimalism').pass, false, 'SigLIP ok miss wins over brand');
  assert.equal(rankProducts([classifiedMiss], profile, [], [], { style: '90s_minimalism' }).length, 0);

  const unclassifiedBrand = garment('backup', {
    brand: 'Kotn',
    store: 'kotn.com',
    url: 'https://kotn.com/products/backup',
    styleClassification: { status: 'unavailable', ranked: [] },
  });
  assert.equal(styleFilterMatch(unclassifiedBrand, '90s_minimalism').via, 'brand');
  assert.equal(rankProducts([unclassifiedBrand], profile, [], [], { style: '90s_minimalism' }).length, 1);
});

test('unrelated brand + Gemini/text tags alone never pass when a style is selected', () => {
  const profile = { preferences: prefs(), swipes: [] };
  const geminiOnly = garment('g', { styles: ['earthy'], styleClassification: undefined });
  assert.equal(rankProducts([geminiOnly], profile, [], [], { style: 'earthy' }).length, 0);
});

test('discovery stamp passes style filter without SigLIP', () => {
  const profile = { preferences: prefs(), swipes: [] };
  const stamped = garment('d', { aestheticQuery: 'streetwear', styles: [] });
  assert.equal(styleFilterMatch(stamped, 'streetwear').via, 'discovery');
  assert.equal(rankProducts([stamped], profile, [], [], { style: 'streetwear' }).length, 1);
  assert.equal(rankProducts([stamped], profile, [], [], { style: 'coquette' }).length, 0);
});

test('brand-backed style match still fails price and coverage filters', () => {
  const profile = { preferences: prefs(), swipes: [] };
  const ok = garment('ok', {
    brand: 'Uniqlo',
    store: 'uniqlo.com',
    url: 'https://uniqlo.com/products/ok',
  });
  const pricey = garment('pricey', {
    brand: 'Uniqlo',
    store: 'uniqlo.com',
    url: 'https://uniqlo.com/products/pricey',
    price: 200,
  });
  const immodest = garment('short', {
    brand: 'Uniqlo',
    store: 'uniqlo.com',
    url: 'https://uniqlo.com/products/short',
    attributes: { sleeves: 'short', length: 'maxi' },
  });
  assert.deepEqual(rankProducts([ok, pricey], profile, [], [], { style: 'clean_girl', maxPrice: 50 }).map(x => x.id), ['ok']);
  assert.deepEqual(rankProducts([ok, immodest], profile, [], [], { style: 'clean_girl' }).map(x => x.id), ['ok']);
});

test('style match still fails price and coverage filters with SigLIP ranks', () => {
  const profile = { preferences: prefs(), swipes: [] };
  const styled = withRanks('ok', [
    { style: 'clean_girl', score: 0.5 },
    { style: 'earthy', score: 0.2 },
    { style: 'y2k', score: 0.1 },
  ]);
  const pricey = withRanks('pricey', [
    { style: 'clean_girl', score: 0.5 },
    { style: 'earthy', score: 0.2 },
    { style: 'y2k', score: 0.1 },
  ], { price: 200 });
  const immodest = withRanks('short', [
    { style: 'clean_girl', score: 0.5 },
    { style: 'earthy', score: 0.2 },
    { style: 'y2k', score: 0.1 },
  ], { attributes: { sleeves: 'short', length: 'maxi' } });

  assert.deepEqual(rankProducts([styled, pricey], profile, [], [], { style: 'clean_girl', maxPrice: 50 }).map(x => x.id), ['ok']);
  assert.deepEqual(rankProducts([styled, immodest], profile, [], [], { style: 'clean_girl' }).map(x => x.id), ['ok']);
});

test('duplicate Serper results collapse by URL hash', () => {
  const payloads = [{
    images: [
      { link: 'https://shop.example/products/linen-dress?utm_source=x', title: 'Linen maxi dress', imageUrl: 'https://cdn.example/a.jpg' },
      { link: 'https://shop.example/products/linen-dress', title: 'Linen maxi dress', imageUrl: 'https://cdn.example/b.jpg' },
    ],
  }];
  const found = discoveryCandidates(payloads);
  assert.equal(found.length, 1);
  assert.equal(found[0].image, 'https://cdn.example/a.jpg');
});

test('missing images and mocked worker failure leave non-style results; unrelated brands fail style filter', async () => {
  const missing = await classifyProduct(garment('m', { image: null }));
  assert.equal(missing.styleClassification.status, 'missing_image');
  const down = await classifyProduct(garment('d'));
  assert.equal(down.styleClassification.status, 'unavailable');
  const profile = { preferences: prefs(), swipes: [] };
  assert.equal(rankProducts([down], profile, [], [], {}).length, 1);
  assert.equal(rankProducts([down], profile, [], [], { style: 'earthy' }).length, 0);
});

test('selected-style batch persists worker predictions before ranking', async () => {
  const oldFetch = globalThis.fetch;
  process.env.STYLE_WORKER_URL = 'https://worker.example';
  process.env.STYLE_WORKER_SECRET = 'test-secret';
  process.env.STYLE_INFER_BACKEND = 'worker';
  try {
    await store.put('product', 'selected-batch', garment('selected-batch', { styleClassification: undefined }));
    globalThis.fetch = async (url) => {
      assert.equal(url, 'https://worker.example/v1/classify');
      return new Response(JSON.stringify({ status: 'ok', ranked: [
        { style: 'grunge', score: 0.5, rank: 1 },
        { style: 'y2k', score: 0.3, rank: 2 },
        { style: 'earthy', score: 0.2, rank: 3 },
      ] }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const result = await classifyStyleBatch(['selected-batch']);
    assert.equal(result.unavailable, false);
    const saved = await store.get('product', 'selected-batch');
    assert.equal(aestheticMatch(saved, 'y2k').rank, 2);
    assert.deepEqual(rankProducts([saved], { preferences: prefs(), swipes: [] }, [], [], { style: 'y2k' }).map(p => p.id), ['selected-batch']);
  } finally {
    globalThis.fetch = oldFetch;
    delete process.env.STYLE_WORKER_URL;
    delete process.env.STYLE_WORKER_SECRET;
    process.env.STYLE_INFER_BACKEND = 'off';
  }
});

test('reclassify after model-version or image change', () => {
  const p = withRanks('x', [{ style: 'earthy', score: 0.4 }, { style: 'y2k', score: 0.2 }, { style: 'grunge', score: 0.1 }], {
    styleImageHash: 'abc',
    image: 'https://cdn.example/old.jpg',
  });
  p.styleClassification.imageHash = 'abc';
  p.styleClassification.sourceImage = 'https://cdn.example/old.jpg';
  process.env.STYLE_MODEL_VERSION = 'google/siglip2-base-patch16-224+trained_classifier';
  assert.equal(shouldClassify(p).run, false);
  assert.equal(shouldClassify({ ...p, image: 'https://cdn.example/new.jpg', styleImageHash: 'abc' }).run, true);
  process.env.STYLE_MODEL_VERSION = 'google/siglip2-base-patch16-224+trained_classifier-v2';
  assert.equal(shouldClassify(p).run, true);
  delete process.env.STYLE_MODEL_VERSION;
});

test('every style has retailers including Streetwear backups; queries include those brands', () => {
  for (const style of ['grunge', '90s_minimalism', 'y2k', 'coquette', 'streetwear', 'earthy', 'clean_girl']) {
    const brands = styleBrandNames(style);
    assert.ok(brands.length >= 3, `${style} needs backup/source brands`);
    const queries = aestheticQueries(style, { max: 20 });
    assert.ok(queries.some(q => q.kind === 'retailer'), `${style} retailer queries`);
    assert.ok(brands.every(name => queries.some(q => q.q.includes(name))), `${style} brands appear in Serper queries`);
  }
  assert.ok(styleBrandNames('streetwear').some(n => /Nike|Zara|Aritzia|Urban Outfitters/i.test(n)));
  assert.ok(aestheticQueries('streetwear').some(q => /streetwear|oversized/i.test(q.q)));
  assert.ok(aestheticQueries('earthy').some(q => /earthy|linen|olive/i.test(q.q)));
  assert.ok(aestheticQueries('clean_girl').some(q => /clean girl|neutral|athleisure/i.test(q.q)));
  assert.ok(aestheticQueries('grunge').some(q => /Minga|grunge/i.test(q.q)));
  assert.ok(styleRetailers('streetwear').every(r => r.name));
});

test('style-filtered feed rotates style retailers (not global FEED_BRANDS)', () => {
  process.env.FEED_BRANDS = 'Aab,Haute Hijab,Modanisa';
  const profile = { id: 'p', preferences: prefs(), swipes: [] };
  const coquetteBrands = styleBrandNames('coquette');
  const queries = Array.from({ length: coquetteBrands.length }, (_, r) => feedQuery(profile, [], [], r, { style: 'coquette' }));
  assert.deepEqual(queries.map(q => q.brand), coquetteBrands);
  assert.ok(queries.every(q => q.query.includes('bow lace ruffle')));
  assert.ok(queries.every(q => !/\bmodest\b/.test(q.query)));
  delete process.env.FEED_BRANDS;
});

test('saved preferences: legacy aesthetics are dropped, seven labels kept', () => {
  const { styles, dropped } = sanitizeStyles(['90s_minimalism', 'whimsy', 'alternative', 'sporty', 'clean girl', 'romantic', 'y2k']);
  assert.deepEqual(styles.sort(), ['90s_minimalism', 'clean_girl', 'y2k'].sort());
  assert.ok(dropped.includes('whimsy') && dropped.includes('alternative') && dropped.includes('sporty') && dropped.includes('romantic'));
});

test('exported LR weights load and softmax ranks seven SigLIP classes', () => {
  const weights = loadStyleLrWeights();
  assert.equal(weights.coef.length, 7);
  assert.equal(weights.coef[0].length, 768);
  assert.deepEqual(weights.classes, ['90s_minimalism', 'clean_girl', 'coquette', 'earthy', 'grunge', 'streetwear', 'y2k']);
  // Unit vector along first dim — deterministic proba sum and top-k shape.
  const emb = new Array(768).fill(0);
  emb[0] = 1;
  const proba = predictStyleProba(emb, weights);
  assert.equal(proba.length, 7);
  const sum = proba.reduce((a, b) => a + b.score, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
  const ranked = rankStylesFromEmbedding(emb, { topK: 3, weights });
  assert.equal(ranked.length, 3);
  assert.equal(ranked[0].rank, 1);
  assert.ok(ranked[0].score >= ranked[1].score);
});

test('STYLE_INFER_BACKEND=auto enables Node path without Modal worker', () => {
  assert.equal(styleInferBackend(), 'off');
  assert.equal(styleClassifierConfigured(), false);
  process.env.STYLE_INFER_BACKEND = 'auto';
  assert.equal(styleClassifierConfigured(), true, 'shipped LR weights enable Node classify without STYLE_WORKER_*');
  process.env.STYLE_INFER_BACKEND = 'off';
});
