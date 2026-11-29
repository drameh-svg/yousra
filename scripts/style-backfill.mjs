#!/usr/bin/env node
/**
 * Enqueue / run aesthetic classification backfill against stored products.
 *
 *   node --env-file-if-exists=.env scripts/style-backfill.mjs
 *   node --env-file-if-exists=.env scripts/style-backfill.mjs --force --limit 50
 *
 * Uses Node ONNX+LR by default (STYLE_INFER_BACKEND=auto), or STYLE_WORKER_* when set.
 */
import { store } from '../src/store.mjs';
import { classifyAndStore, shouldClassify, styleClassifierConfigured } from '../src/style-classifier.mjs';

const args = new Set(process.argv.slice(2));
const force = args.has('--force');
const limitIdx = process.argv.indexOf('--limit');
const limit = limitIdx >= 0 ? Number(process.argv[limitIdx + 1]) : 100;

if (!styleClassifierConfigured()) {
  console.error(JSON.stringify({
    ok: false,
    error: 'Style classifier unset. Ship services/style-classifier/style_lr_weights.json (Node path) or set STYLE_WORKER_URL + STYLE_WORKER_SECRET. Set STYLE_INFER_BACKEND=auto|node|worker.',
  }));
  process.exit(2);
}

const products = await store.list('product', undefined, 5000);
const todo = products.filter(p => force || shouldClassify(p, { force }).run).slice(0, Math.max(1, limit));
let ok = 0, err = 0, skipped = 0;
for (const p of todo) {
  const updated = await classifyAndStore(p.id, { force });
  const status = updated?.styleClassification?.status;
  if (status === 'ok') ok++;
  else if (status === 'skipped') skipped++;
  else err++;
  console.log(JSON.stringify({ id: p.id, status, modelVersion: updated?.styleClassification?.modelVersion }));
}
console.log(JSON.stringify({ done: true, ok, err, skipped, attempted: todo.length }));
