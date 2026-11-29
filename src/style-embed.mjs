// SigLIP2 image embeddings in Node (no Modal) via transformers.js ONNX vision model.
// Mirrors Colab/Python: processor → vision pooler_output → L2 normalize → 768-d vector.
// Default dtype q4 keeps the download ~61MB (ok for Vercel /tmp); STYLE_WORKER remains exact fp32.

import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DEFAULT_MODEL = 'onnx-community/siglip2-base-patch16-224-ONNX';

let sessionPromise;

function cacheDir() {
  const dir = process.env.TRANSFORMERS_CACHE
    || process.env.STYLE_ONNX_CACHE
    || (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
      ? join(tmpdir(), 'yusra-style-onnx')
      : join(process.cwd(), '.cache', 'yusra-style-onnx'));
  try { mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
  return dir;
}

export function styleOnnxModelId() {
  return process.env.STYLE_ONNX_MODEL || DEFAULT_MODEL;
}

export function styleOnnxDtype() {
  return process.env.STYLE_ONNX_DTYPE || 'q4';
}

async function loadVision() {
  if (sessionPromise) return sessionPromise;
  sessionPromise = (async () => {
    const { AutoModel, AutoProcessor, env } = await import('@huggingface/transformers');
    env.allowLocalModels = false;
    env.useBrowserCache = false;
    env.cacheDir = cacheDir();
    // HF_TOKEN / HUGGING_FACE_HUB_TOKEN raise Hub rate limits for the ONNX download.
    const modelId = styleOnnxModelId();
    const dtype = styleOnnxDtype();
    const [model, processor] = await Promise.all([
      AutoModel.from_pretrained(modelId, { dtype, model_file_name: 'vision_model' }),
      AutoProcessor.from_pretrained(modelId),
    ]);
    return { model, processor, modelId, dtype };
  })().catch(err => {
    sessionPromise = null;
    throw err;
  });
  return sessionPromise;
}

function l2Normalize(vec) {
  let norm = 0;
  for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  const out = new Float64Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / norm;
  return out;
}

/**
 * Embed RGB image bytes → L2-normalized 768-d Float64Array (SigLIP2 pooler).
 * @param {Buffer|Uint8Array} bytes
 */
export async function embedImageBytes(bytes) {
  const { RawImage } = await import('@huggingface/transformers');
  const { model, processor } = await loadVision();
  const { sharp } = await importSharp();
  const { data, info } = await sharp(Buffer.from(bytes))
    .rotate()
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const image = new RawImage(new Uint8Array(data), info.width, info.height, info.channels);
  const inputs = await processor(image);
  const out = await model({ pixel_values: inputs.pixel_values });
  const pooled = out.pooler_output;
  if (!pooled?.data || pooled.data.length !== 768) {
    throw new Error(`Unexpected SigLIP pooler shape (${pooled?.dims || 'missing'})`);
  }
  return l2Normalize(pooled.data);
}

async function importSharp() {
  try {
    const sharp = (await import('sharp')).default;
    return { sharp };
  } catch (e) {
    throw new Error(`sharp required for style embeddings: ${e.message}`);
  }
}

export function imageBytesHash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Test helper: clear singleton so dtype/model env changes take effect. */
export function resetStyleEmbedSession() {
  sessionPromise = null;
}
