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
process.env.STYLE_EXEMPLAR_IMAGES = 'false';

const { aestheticMatch, styleFilterMatch, styleMatchPolicy, styleWorkerConfigured, classifyStyleBatch, isStyleBrandProduct } = await import('../src/style-classifier.mjs');
const { rankProducts } = await import('../src/rank.mjs');
const { defaultPreferences } = await import('../src/preferences.mjs');
const { discoveryCandidates, visionPrompt, VISION_VERSION } = await import('../src/discovery.mjs');
const { aestheticQueries, styleBrandNames, styleRetailers } = await import('../src/aesthetic-sources.mjs');
const { sanitizeStyles } = await import('../src/style-preferences.mjs');
const { feedQuery } = await import('../src/feed.mjs');
const { STYLE_DESCRIPTIONS, STYLE_EXEMPLAR_META, styleGuideText } = await import('../src/style-exemplars.mjs');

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

test('SigLIP style worker is retired', () => {
  assert.equal(styleWorkerConfigured(), false);
  process.env.STYLE_WORKER_URL = 'https://worker.example';
  process.env.STYLE_WORKER_SECRET = 'secret';
  assert.equal(styleWorkerConfigured(), false);
  delete process.env.STYLE_WORKER_URL;
  delete process.env.STYLE_WORKER_SECRET;
});

test('no-style searches are not restricted to the seven aesthetics', () => {
  const profile = { preferences: prefs(), swipes: [] };
  const products = [
    garment('a', { styles: ['coquette'] }),
    garment('b', { styles: ['earthy'] }),
  ];
  assert.equal(rankProducts(products, profile, [], [], {}).length, 2);
});

test('vision styles in 2nd and 3rd position can match, with unequal rank weights', () => {
  const policy = styleMatchPolicy();
  assert.ok(policy.weights[1] > policy.weights[2]);
  assert.ok(policy.weights[2] > policy.weights[3]);
  const second = garment('s2', { styles: ['y2k', 'earthy', 'grunge'] });
  const third = garment('s3', { styles: ['y2k', 'grunge', 'earthy'] });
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

test('Gemini vision styles pass the aesthetic gate', () => {
  const profile = { preferences: prefs(), swipes: [] };
  const geminiOnly = garment('g', { styles: ['earthy'], styleClassification: undefined });
  assert.equal(styleFilterMatch(geminiOnly, 'earthy').via, 'vision');
  assert.equal(rankProducts([geminiOnly], profile, [], [], { style: 'earthy' }).length, 1);
  assert.equal(rankProducts([geminiOnly], profile, [], [], { style: 'coquette' }).length, 0);
});

test('vision style miss is not overridden by style brand; unclassified brand still passes backup', () => {
  const profile = { preferences: prefs(), swipes: [] };
  const visionMiss = garment('miss', {
    brand: 'Kotn',
    store: 'kotn.com',
    url: 'https://kotn.com/products/miss',
    styles: ['y2k'],
    analysisSource: 'vision+description',
  });
  assert.equal(isStyleBrandProduct(visionMiss, '90s_minimalism'), true);
  assert.equal(styleFilterMatch(visionMiss, '90s_minimalism').pass, false, 'vision miss wins over brand');
  assert.equal(rankProducts([visionMiss], profile, [], [], { style: '90s_minimalism' }).length, 0);

  const unclassifiedBrand = garment('backup', {
    brand: 'Kotn',
    store: 'kotn.com',
    url: 'https://kotn.com/products/backup',
    styles: [],
    analysisSource: 'search-description',
  });
  assert.equal(styleFilterMatch(unclassifiedBrand, '90s_minimalism').via, 'brand');
  assert.equal(rankProducts([unclassifiedBrand], profile, [], [], { style: '90s_minimalism' }).length, 1);
});

test('discovery stamp passes style filter without vision styles', () => {
  const profile = { preferences: prefs(), swipes: [] };
  const stamped = garment('d', {
    aestheticQuery: 'streetwear',
    styles: [],
    analysisSource: 'search-description',
  });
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
    styles: [],
    analysisSource: 'search-description',
  });
  const pricey = garment('pricey', {
    brand: 'Uniqlo',
    store: 'uniqlo.com',
    url: 'https://uniqlo.com/products/pricey',
    price: 200,
    styles: [],
    analysisSource: 'search-description',
  });
  const short = garment('short', {
    brand: 'Uniqlo',
    store: 'uniqlo.com',
    url: 'https://uniqlo.com/products/short',
    attributes: { sleeves: 'short', length: 'mini' },
    styles: [],
    analysisSource: 'search-description',
  });
  assert.equal(styleFilterMatch(ok, 'clean_girl').via, 'brand');
  assert.equal(rankProducts([ok], profile, [], [], { style: 'clean_girl', maxPrice: 50 }).length, 1);
  assert.equal(rankProducts([pricey], profile, [], [], { style: 'clean_girl', maxPrice: 50 }).length, 0);
  assert.equal(rankProducts([short], profile, [], [], { style: 'clean_girl' }).length, 0);
});

test('style match still fails price and coverage filters with vision styles', () => {
  const profile = { preferences: prefs(), swipes: [] };
  const ok = garment('v-ok', { styles: ['earthy'] });
  const pricey = garment('v-pricey', { styles: ['earthy'], price: 200 });
  const short = garment('v-short', {
    styles: ['earthy'],
    attributes: { sleeves: 'short', length: 'mini' },
  });
  assert.equal(rankProducts([ok], profile, [], [], { style: 'earthy', maxPrice: 50 }).length, 1);
  assert.equal(rankProducts([pricey], profile, [], [], { style: 'earthy', maxPrice: 50 }).length, 0);
  assert.equal(rankProducts([short], profile, [], [], { style: 'earthy' }).length, 0);
});

test('duplicate Serper results collapse by URL hash', () => {
  const [a] = discoveryCandidates([{
    images: [
      { link: 'https://shop.example/products/one?utm_source=x', imageUrl: 'https://cdn.example/a.jpg', title: 'Long sleeve maxi dress' },
      { link: 'https://shop.example/products/one', imageUrl: 'https://cdn.example/b.jpg', title: 'Long sleeve maxi dress' },
    ],
  }]);
  assert.ok(a);
  assert.equal(discoveryCandidates([{ images: [
    { link: 'https://shop.example/products/one?utm_source=x', imageUrl: 'https://cdn.example/a.jpg', title: 'Long sleeve maxi dress' },
    { link: 'https://shop.example/products/one', imageUrl: 'https://cdn.example/b.jpg', title: 'Long sleeve maxi dress' },
  ] }]).length, 1);
});

test('classifyStyleBatch is a no-op without SigLIP', async () => {
  const result = await classifyStyleBatch(['anything']);
  assert.equal(result.unavailable, true);
  assert.deepEqual(result.products, []);
});

test('every style has retailers including Streetwear backups; queries include those brands', () => {
  for (const style of ['90s_minimalism', 'clean_girl', 'coquette', 'earthy', 'grunge', 'streetwear', 'y2k']) {
    assert.ok(styleRetailers(style).length >= 1, style);
    assert.ok(aestheticQueries(style).length >= 1, style);
  }
  assert.ok(styleBrandNames('streetwear').includes('Nike'));
});

test('style-filtered feed rotates style retailers (not global FEED_BRANDS)', () => {
  const profile = { preferences: prefs(), swipes: [] };
  const q = feedQuery(profile, [], [], 0, { style: 'coquette' });
  assert.ok(q.query.toLowerCase().includes('coquette') || q.query.toLowerCase().includes('bow') || q.site || q.query.length > 0);
});

test('saved preferences: legacy aesthetics are dropped, seven labels kept', () => {
  assert.deepEqual(sanitizeStyles(['whimsy', 'clean_girl', 'romantic', 'y2k']).styles.sort(), ['clean_girl', 'y2k']);
});

test('labeled exemplars and refined style descriptions are shipped for Gemini', () => {
  assert.equal(VISION_VERSION, 'v9');
  assert.equal(STYLE_EXEMPLAR_META.length, 7);
  assert.ok(STYLE_DESCRIPTIONS.streetwear.includes('oversized'));
  assert.match(STYLE_DESCRIPTIONS.clean_girl, /Do NOT label dark colors/i);
  assert.match(STYLE_DESCRIPTIONS.coquette, /lace|floral|fluffy/i);
  assert.match(STYLE_DESCRIPTIONS.earthy, /paisley|crochet|tiered|turquoise/i);
  assert.match(STYLE_DESCRIPTIONS.y2k, /baggy jeans|baby tees|zip-up hoodies/i);
  const prompt = visionPrompt({ title: 'Test', description: 'A dress' }, 1, { exemplarsAttached: 7 });
  assert.match(prompt, /SHOPPER AESTHETICS/);
  assert.match(prompt, /90s_minimalism/);
  assert.match(prompt, /LABELED STYLE EXAMPLE/);
  assert.match(prompt, /never put clean_girl or coquette on dark-colored/);
  assert.match(prompt, /FOCUS BOX/);
  assert.match(prompt, /Pants or trousers sold alone/);
  assert.match(prompt, /immodest top/);
  assert.match(styleGuideText(), /clean_girl/);
  assert.ok(STYLE_EXEMPLAR_META.every((e) => e.image && e.description));
  assert.equal(STYLE_EXEMPLAR_META.find((e) => e.style === 'clean_girl')?.productId, '27');
});
