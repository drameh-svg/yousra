// Trained LogisticRegression head exported from style_classifier_and_config.joblib.
// Applied in Node over L2-normalized SigLIP2 pooler embeddings (768-d → 7 styles).

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultPath = join(dirname(fileURLToPath(import.meta.url)), '../services/style-classifier/style_lr_weights.json');

let cached;

export function loadStyleLrWeights(path = process.env.STYLE_LR_WEIGHTS_PATH || defaultPath) {
  if (cached?.path === path) return cached.weights;
  const weights = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(weights.coef) || !Array.isArray(weights.intercept) || !Array.isArray(weights.classes)) {
    throw new Error('Invalid style LR weights JSON');
  }
  if (weights.coef.length !== weights.classes.length || weights.coef[0]?.length !== 768) {
    throw new Error('Style LR weights must be 7×768 with matching classes');
  }
  cached = { path, weights };
  return weights;
}

export function styleLrConfigured() {
  try {
    loadStyleLrWeights();
    return true;
  } catch {
    return false;
  }
}

export function expectedStyleModelVersion(weights) {
  const w = weights || loadStyleLrWeights();
  return process.env.STYLE_MODEL_VERSION || `${w.model_id || 'google/siglip2-base-patch16-224'}+${w.selected_method || 'trained_classifier'}`;
}

/** Softmax over logits; matches sklearn LogisticRegression.predict_proba for multinomial. */
export function predictStyleProba(embedding, weights = loadStyleLrWeights()) {
  const dim = 768;
  if (!embedding || embedding.length !== dim) throw new Error(`Expected ${dim}-d embedding`);
  const classes = weights.classes;
  const logits = new Array(classes.length);
  for (let c = 0; c < classes.length; c++) {
    let sum = Number(weights.intercept[c]) || 0;
    const row = weights.coef[c];
    for (let i = 0; i < dim; i++) sum += row[i] * embedding[i];
    logits[c] = sum;
  }
  const max = Math.max(...logits);
  const exps = logits.map(v => Math.exp(v - max));
  const total = exps.reduce((a, b) => a + b, 0) || 1;
  return classes.map((style, i) => ({ style, score: exps[i] / total }));
}

export function rankStylesFromEmbedding(embedding, { topK = 3, weights = loadStyleLrWeights() } = {}) {
  return predictStyleProba(embedding, weights)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, topK))
    .map((row, i) => ({ style: row.style, score: row.score, rank: i + 1 }));
}
