// Aesthetic match policy for shopper style filters.
// Style model (SigLIP / STYLE_WORKER) is retired: Gemini (or Claude) vision owns aesthetic labels.
// Vision is guided by labeled exemplar images + style_descriptions (src/style-exemplars.json).
// Brand-backed Serper remains a backup when a piece has not been vision-tagged yet.

import { styleRetailers } from './aesthetic-sources.mjs';
import { classifierStyle, isClassifierStyle, normalizeStyles } from './taxonomy.mjs';

const squash = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
function productFromBrand(p, domain, name = '') {
  let h = '';
  try { h = new URL(p.url).hostname.replace(/^www\./, '').toLowerCase(); } catch { /* ignore */ }
  if (domain && (h === domain || h.endsWith(`.${domain}`))) return true;
  const n = squash(name);
  return n.length > 2 && [p.brand, p.store].some(v => squash(v) === n || squash(v) === `${n}com`);
}

export const STYLE_MODEL_ID = 'gemini-vision-styles';
export const CLASSIFIER_STYLES = ['90s_minimalism','clean_girl','coquette','earthy','grunge','streetwear','y2k'];

export function styleMatchPolicy() {
  return {
    maxRank: Math.max(1, Math.min(3, Number(process.env.STYLE_MATCH_MAX_RANK ?? 3))),
    minScore: Math.max(0, Number(process.env.STYLE_MATCH_MIN_SCORE ?? 0.1)),
    weights: {
      1: Number(process.env.STYLE_RANK_WEIGHT_1 ?? 1),
      2: Number(process.env.STYLE_RANK_WEIGHT_2 ?? 0.55),
      3: Number(process.env.STYLE_RANK_WEIGHT_3 ?? 0.25),
    },
    scoreScale: Number(process.env.STYLE_RANK_SCORE_SCALE ?? 60),
  };
}

/** SigLIP / Modal / ONNX style worker — disabled. Aesthetic filtering uses Gemini vision. */
export function styleWorkerConfigured() {
  return false;
}

export function expectedModelVersion() {
  return process.env.STYLE_MODEL_VERSION || 'gemini-vision-styles+exemplars';
}

/**
 * Match against vision (or curated) `styles[]`, ordered strongest-first.
 * Rank 1..3 map to the same unequal weights previously used for SigLIP top-3.
 */
export function aestheticMatch(product, style) {
  const want = classifierStyle(style);
  if (!want || !isClassifierStyle(want)) return { pass: false, rank: null, score: 0, weight: 0, reason: 'not a classifier style' };
  const styles = normalizeStyles(product?.styles);
  const idx = styles.indexOf(want);
  if (idx < 0) return { pass: false, rank: null, score: 0, weight: 0, reason: 'no aesthetic match' };
  const policy = styleMatchPolicy();
  const rank = idx + 1;
  if (rank > policy.maxRank) return { pass: false, rank, score: 0, weight: 0, reason: 'style beyond max rank' };
  const score = Math.max(policy.minScore, 1 - (rank - 1) * 0.2);
  if (score < policy.minScore) return { pass: false, rank, score, weight: 0, reason: 'score below minimum' };
  return { pass: true, rank, score, weight: policy.weights[rank] ?? 0.25, reason: `vision style rank ${rank}` };
}

export function isStyleBrandProduct(product, style) {
  return styleRetailers(style).some(r => productFromBrand(product, r.domain, r.name));
}

function hasVisionStyles(product) {
  return normalizeStyles(product?.styles).length > 0
    && ['vision+description', 'curated-reference'].includes(product?.analysisSource);
}

/**
 * Aesthetic gate:
 * - Vision/curated styles → Gemini (or Claude) style tags pass the gate (ordered list).
 * - Not yet vision-tagged → brand-backed Serper backup (retailer or discovery stamp).
 * Coverage and price remain separate filters. SigLIP styleClassification is ignored.
 */
export function styleFilterMatch(product, style) {
  const want = classifierStyle(style);
  if (!want || !isClassifierStyle(want)) {
    return { pass: false, via: null, rank: null, score: 0, weight: 0, reason: 'not a classifier style' };
  }
  if (hasVisionStyles(product)) {
    const vision = aestheticMatch(product, want);
    if (vision.pass) return { ...vision, via: 'vision' };
    return { pass: false, via: null, rank: null, score: 0, weight: 0, reason: vision.reason || 'no aesthetic match' };
  }
  if (product?.aestheticQuery && classifierStyle(product.aestheticQuery) === want) {
    return { pass: true, via: 'discovery', rank: null, score: 0, weight: 0.35, reason: 'style brand discovery' };
  }
  if (isStyleBrandProduct(product, want)) {
    return { pass: true, via: 'brand', rank: null, score: 0, weight: 0.4, reason: 'style brand source' };
  }
  return { pass: false, via: null, rank: null, score: 0, weight: 0, reason: 'unclassified' };
}

// --- Retired SigLIP worker stubs (kept so old imports / scripts fail soft) ---

export function shouldClassify() {
  return { run: false, status: 'skipped' };
}

export async function callStyleWorker() {
  const err = new Error('Style worker retired — aesthetic filtering uses Gemini vision');
  err.code = 'STYLE_UNAVAILABLE';
  throw err;
}

export async function classifyProduct(product) {
  return {
    ...product,
    styleClassification: {
      status: 'skipped',
      modelVersion: expectedModelVersion(),
      ranked: [],
      classifiedAt: new Date().toISOString(),
      error: 'SigLIP style model retired; use Gemini vision styles',
    },
  };
}

export async function classifyAndStore(productId) {
  return null;
}

export async function classifyStyleBatch() {
  return { products: [], unavailable: true };
}

export function enqueueStyleClassification() {
  // no-op — vision analysis writes styles[]
}
