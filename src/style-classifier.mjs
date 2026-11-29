// Client + match policy for the SigLIP2 aesthetic classifier.
// Paths (same pattern as modesty vision — Node on Vercel, no Modal required):
//   1) STYLE_WORKER_URL + SECRET → remote Python worker (Modal/any host; optional exact fp32)
//   2) Node ONNX SigLIP2 + exported LR weights (default when worker unset) — trained artifact
// Brand-backed Serper remains discovery enrichment + offline backup. Gemini/text styles never pass.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { styleRetailers } from './aesthetic-sources.mjs';
import { background } from './background.mjs';
import { external } from './network.mjs';
import { store } from './store.mjs';
import { expectedStyleModelVersion, loadStyleLrWeights, rankStylesFromEmbedding, styleLrConfigured } from './style-lr.mjs';
import { hash, now, text } from './util.mjs';
import { classifierStyle, isClassifierStyle } from './taxonomy.mjs';

// Local copy of brand hostname / name match so this module does not import rank.mjs (cycle).
const squash = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
function productFromBrand(p, domain, name = '') {
  let h = '';
  try { h = new URL(p.url).hostname.replace(/^www\./, '').toLowerCase(); } catch { /* ignore */ }
  if (domain && (h === domain || h.endsWith(`.${domain}`))) return true;
  const n = squash(name);
  return n.length > 2 && [p.brand, p.store].some(v => squash(v) === n || squash(v) === `${n}com`);
}

const defaultsPath = join(dirname(fileURLToPath(import.meta.url)), '../services/style-classifier/config.defaults.json');
let defaults;
try { defaults = JSON.parse(readFileSync(defaultsPath, 'utf8')); } catch { defaults = { match: { max_rank: 3, min_score: 0.1, rank_weights: { 1: 1, 2: 0.55, 3: 0.25 }, score_scale: 60 } }; }

export const STYLE_MODEL_ID = defaults.model_id || 'google/siglip2-base-patch16-224';
export const CLASSIFIER_STYLES = defaults.styles || ['90s_minimalism','clean_girl','coquette','earthy','grunge','streetwear','y2k'];

export function styleMatchPolicy() {
  const m = defaults.match || {};
  return {
    maxRank: Math.max(1, Math.min(3, Number(process.env.STYLE_MATCH_MAX_RANK ?? m.max_rank ?? 3))),
    minScore: Math.max(0, Number(process.env.STYLE_MATCH_MIN_SCORE ?? m.min_score ?? 0.1)),
    weights: {
      1: Number(process.env.STYLE_RANK_WEIGHT_1 ?? m.rank_weights?.[1] ?? 1),
      2: Number(process.env.STYLE_RANK_WEIGHT_2 ?? m.rank_weights?.[2] ?? 0.55),
      3: Number(process.env.STYLE_RANK_WEIGHT_3 ?? m.rank_weights?.[3] ?? 0.25),
    },
    scoreScale: Number(process.env.STYLE_RANK_SCORE_SCALE ?? m.score_scale ?? 60),
  };
}

/** Remote Python/Modal (or any) worker — optional exact fp32 path. */
export function styleWorkerConfigured() {
  return !!(process.env.STYLE_WORKER_URL && process.env.STYLE_WORKER_SECRET);
}

/**
 * STYLE_INFER_BACKEND:
 *   auto (default) — worker if set, else Node ONNX+LR
 *   worker — remote only
 *   node — Node ONNX+LR only
 *   off — disable model path (brand backup only)
 */
export function styleInferBackend() {
  // Tests stay offline unless they opt in (avoids Hub ONNX downloads in CI).
  const fallback = process.env.NODE_ENV === 'test' ? 'off' : 'auto';
  const raw = String(process.env.STYLE_INFER_BACKEND || fallback).toLowerCase();
  if (['auto', 'worker', 'node', 'off'].includes(raw)) return raw;
  return fallback;
}

/** True when a trained-model classify path can run (worker and/or Node ONNX+LR). */
export function styleClassifierConfigured() {
  const backend = styleInferBackend();
  if (backend === 'off') return false;
  if (backend === 'worker') return styleWorkerConfigured();
  if (backend === 'node') return styleLrConfigured();
  return styleWorkerConfigured() || styleLrConfigured();
}

export function expectedModelVersion() {
  try {
    return expectedStyleModelVersion(loadStyleLrWeights());
  } catch {
    return process.env.STYLE_MODEL_VERSION || `${STYLE_MODEL_ID}+trained_classifier`;
  }
}

/** SigLIP-only match (top-N ranks). Primary aesthetic signal when the worker has classified the image. */
export function aestheticMatch(product, style) {
  const want = classifierStyle(style);
  if (!want || !isClassifierStyle(want)) return { pass: false, rank: null, score: 0, weight: 0, reason: 'not a classifier style' };
  const ranked = product?.styleClassification?.ranked;
  if (!Array.isArray(ranked) || !ranked.length) return { pass: false, rank: null, score: 0, weight: 0, reason: 'unclassified' };
  const policy = styleMatchPolicy();
  const hit = ranked.find(r => r.style === want && Number(r.rank) >= 1 && Number(r.rank) <= policy.maxRank && Number(r.score) >= policy.minScore);
  if (!hit) return { pass: false, rank: null, score: 0, weight: 0, reason: 'no aesthetic match' };
  const rank = Number(hit.rank);
  return { pass: true, rank, score: Number(hit.score), weight: policy.weights[rank] ?? 0, reason: `style rank ${rank}` };
}

export function isStyleBrandProduct(product, style) {
  return styleRetailers(style).some(r => productFromBrand(product, r.domain, r.name));
}

function hasTrainedClassification(product) {
  const sc = product?.styleClassification;
  return sc?.status === 'ok' && Array.isArray(sc.ranked) && sc.ranked.length > 0;
}

/**
 * Aesthetic gate:
 * - Product classified by the trained worker → SigLIP top-3 only (brand alone cannot override).
 * - Worker unset / unavailable / not yet classified → brand-backed Serper backup (retailer or discovery stamp).
 * Gemini/text `styles` tags never pass. Coverage and price remain separate filters.
 */
export function styleFilterMatch(product, style) {
  const want = classifierStyle(style);
  if (!want || !isClassifierStyle(want)) {
    return { pass: false, via: null, rank: null, score: 0, weight: 0, reason: 'not a classifier style' };
  }
  if (hasTrainedClassification(product)) {
    const siglip = aestheticMatch(product, want);
    if (siglip.pass) return { ...siglip, via: 'siglip' };
    return { pass: false, via: null, rank: null, score: 0, weight: 0, reason: siglip.reason || 'no aesthetic match' };
  }
  if (product?.aestheticQuery && classifierStyle(product.aestheticQuery) === want) {
    return { pass: true, via: 'discovery', rank: null, score: 0, weight: 0.35, reason: 'style brand discovery' };
  }
  if (isStyleBrandProduct(product, want)) {
    return { pass: true, via: 'brand', rank: null, score: 0, weight: 0.4, reason: 'style brand source' };
  }
  return { pass: false, via: null, rank: null, score: 0, weight: 0, reason: 'unclassified' };
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

async function fetchImageBytes(url) {
  const image = await external(url, { maxBytes: 3_000_000, accept: 'image/jpeg,image/webp,image/png;q=0.9,image/*;q=0.5' });
  if (image.status !== 200) throw new Error(`Image fetch ${image.status}`);
  return Buffer.from(image.bytes);
}

export async function callStyleWorker({ imageUrl, imageBase64, topK = 3 } = {}) {
  const base = process.env.STYLE_WORKER_URL;
  const secret = process.env.STYLE_WORKER_SECRET;
  if (!base || !secret) {
    const err = new Error('Style worker not configured');
    err.code = 'STYLE_UNAVAILABLE';
    throw err;
  }
  const response = await fetch(`${base.replace(/\/$/, '')}/v1/classify`, {
    method: 'POST',
    headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
    body: JSON.stringify({ image_url: imageUrl || undefined, image_base64: imageBase64 || undefined, top_k: topK }),
    signal: AbortSignal.timeout(Number(process.env.STYLE_WORKER_TIMEOUT_MS || 45000)),
  });
  if (response.status === 401) throw Object.assign(new Error('Style worker unauthorized'), { code: 'STYLE_AUTH' });
  if (response.status === 503) throw Object.assign(new Error('Style worker unavailable'), { code: 'STYLE_UNAVAILABLE' });
  if (!response.ok) throw Object.assign(new Error(`Style worker ${response.status}`), { code: 'STYLE_ERROR', status: response.status });
  return response.json();
}

export function shouldClassify(product, { force = false } = {}) {
  if (!product?.image) return { run: false, status: 'missing_image' };
  if (force) return { run: true };
  const sc = product.styleClassification;
  if (!sc) return { run: true };
  if (sc.status === 'error' || sc.status === 'unavailable' || sc.status === 'missing_image') return { run: true };
  if (sc.modelVersion !== expectedModelVersion()) return { run: true };
  // Image URL or bytes identity changed → reclassify. Prefer sourceImage; fall back to stored hash pair.
  if (sc.sourceImage && sc.sourceImage !== product.image) return { run: true };
  if (!sc.sourceImage && sc.imageHash && product.styleImageHash && product.styleImageHash !== sc.imageHash) return { run: true };
  if (sc.status === 'ok' && Array.isArray(sc.ranked) && sc.ranked.length) return { run: false, status: 'ok' };
  return { run: true };
}

function classificationPayload(product, { ranked, imageHash, imageId, modelVersion, status = 'ok', backend }) {
  return {
    ...product,
    styleImageHash: imageHash || null,
    styleClassification: {
      status,
      modelVersion: modelVersion || expectedModelVersion(),
      imageId: imageId || imageHash || hash(product.image).slice(0, 32),
      imageHash: imageHash || null,
      sourceImage: product.image,
      ranked,
      backend: backend || null,
      classifiedAt: now(),
      error: null,
    },
  };
}

async function classifyViaWorker(product) {
  let payload;
  try {
    payload = await callStyleWorker({ imageUrl: product.image });
  } catch (first) {
    if (first.code === 'STYLE_UNAVAILABLE') throw first;
    const bytes = await fetchImageBytes(product.image);
    const digest = sha256(bytes);
    payload = await callStyleWorker({ imageBase64: bytes.toString('base64') });
    payload.imageHash = payload.imageHash || digest;
    payload.imageId = payload.imageId || digest;
  }
  const ranked = Array.isArray(payload.ranked) ? payload.ranked.slice(0, 3).map((r, i) => ({
    style: text(r.style, 40),
    score: Number(r.score) || 0,
    rank: Number(r.rank) || i + 1,
  })) : [];
  return classificationPayload(product, {
    ranked,
    imageHash: payload.imageHash,
    imageId: payload.imageId || payload.imageHash,
    modelVersion: payload.modelVersion,
    status: payload.status || 'ok',
    backend: 'worker',
  });
}

async function classifyViaNode(product) {
  const { embedImageBytes, imageBytesHash } = await import('./style-embed.mjs');
  const bytes = await fetchImageBytes(product.image);
  const digest = imageBytesHash(bytes);
  const embedding = await embedImageBytes(bytes);
  const ranked = rankStylesFromEmbedding(Array.from(embedding), { topK: 3 });
  return classificationPayload(product, {
    ranked,
    imageHash: digest,
    imageId: digest,
    modelVersion: expectedModelVersion(),
    backend: `node-onnx:${process.env.STYLE_ONNX_DTYPE || 'q4'}`,
  });
}

export async function classifyProduct(product, { force = false } = {}) {
  const gate = shouldClassify(product, { force });
  if (!product?.image) {
    return { ...product, styleClassification: { status: 'missing_image', modelVersion: expectedModelVersion(), ranked: [], classifiedAt: now(), error: null } };
  }
  if (!gate.run) return product;
  if (!styleClassifierConfigured()) {
    return { ...product, styleClassification: { status: 'unavailable', modelVersion: expectedModelVersion(), ranked: [], classifiedAt: now(), error: 'Style classifier unset (STYLE_INFER_BACKEND=off or missing weights)' } };
  }
  const backend = styleInferBackend();
  const preferWorker = styleWorkerConfigured() && backend !== 'node';
  const allowNode = styleLrConfigured() && backend !== 'worker';
  try {
    if (preferWorker) {
      try {
        return await classifyViaWorker(product);
      } catch (workerErr) {
        if (!allowNode || workerErr.code === 'STYLE_AUTH') throw workerErr;
        return await classifyViaNode(product);
      }
    }
    if (allowNode) return await classifyViaNode(product);
    throw Object.assign(new Error('Style worker not configured'), { code: 'STYLE_UNAVAILABLE' });
  } catch (e) {
    const status = e.code === 'STYLE_UNAVAILABLE' ? 'unavailable' : 'error';
    return {
      ...product,
      styleClassification: {
        status,
        modelVersion: expectedModelVersion(),
        imageId: null,
        imageHash: null,
        sourceImage: product.image,
        ranked: [],
        classifiedAt: now(),
        error: text(e.message, 200),
      },
    };
  }
}

export async function classifyAndStore(productId, { force = false } = {}) {
  const product = await store.get('product', productId);
  if (!product) return null;
  const updated = await classifyProduct(product, { force });
  return store.put('product', productId, updated);
}

// Selected-style requests must wait for the model before applying the style gate.
// Keep unselected feeds on the existing background ingestion path.
export async function classifyStyleBatch(productIds) {
  if (!styleClassifierConfigured()) return { products: [], unavailable: true };
  const settled = await Promise.allSettled([...new Set(productIds)].map(id => classifyAndStore(id)));
  const products = settled.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : []);
  return { products, unavailable: settled.some(result => result.status === 'rejected') || products.some(p => p.styleClassification?.status !== 'ok') };
}

export function enqueueStyleClassification(productIds, { force = false } = {}) {
  const ids = [...new Set((productIds || []).filter(Boolean))];
  if (!ids.length) return;
  background((async () => {
    for (const id of ids) {
      try { await classifyAndStore(id, { force }); } catch { /* non-blocking */ }
    }
  })());
}
