// Labeled style exemplars for Gemini (and Claude) aesthetic filtering.
// Descriptions come from the training Colab export; images are curated clothes labeled with each style.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STYLE_LABELS } from './taxonomy.mjs';

const path = join(dirname(fileURLToPath(import.meta.url)), 'style-exemplars.json');
const raw = JSON.parse(readFileSync(path, 'utf8'));

export const STYLE_DESCRIPTIONS = raw.descriptions || {};
export const STYLE_EXEMPLAR_META = (raw.exemplars || []).map((e) => ({
  style: e.style,
  productId: e.productId,
  title: e.title,
  image: e.image,
  label: STYLE_LABELS[e.style] || e.style,
  description: STYLE_DESCRIPTIONS[e.style] || '',
}));

export function styleGuideText() {
  return STYLE_EXEMPLAR_META.map(
    (e) => `- ${e.style} (${e.label}): ${e.description}`,
  ).join('\n');
}

/** Whether vision calls should attach labeled exemplar photos (default on). */
export function styleExemplarImagesEnabled() {
  const v = String(process.env.STYLE_EXEMPLAR_IMAGES ?? 'true').toLowerCase();
  return !['0', 'false', 'off', 'no'].includes(v);
}

let cachedPhotos = null;
/**
 * Fetch + shrink labeled exemplar images once per process.
 * Returns [{ style, photo: { mime, data } }] for styles that loaded.
 */
export async function loadStyleExemplarPhotos(fetchImage) {
  if (!styleExemplarImagesEnabled()) return [];
  if (cachedPhotos) return cachedPhotos;
  const settled = await Promise.allSettled(
    STYLE_EXEMPLAR_META.map(async (e) => ({ style: e.style, meta: e, photo: await fetchImage(e.image) })),
  );
  cachedPhotos = settled
    .filter((r) => r.status === 'fulfilled')
    .map((r) => r.value);
  return cachedPhotos;
}

/** Clear in-memory exemplar photo cache (tests). */
export function clearStyleExemplarCache() {
  cachedPhotos = null;
}

/**
 * Multimodal parts: caption + image for each loaded exemplar.
 * Gemini: { text } / { inlineData }; Claude: { type:'text' } / { type:'image', source }.
 */
export function exemplarVisionParts(photos, format = 'gemini') {
  const parts = [];
  for (const { style, meta, photo } of photos) {
    const caption = `LABELED STYLE EXAMPLE — ${style} (${meta.label}): ${meta.description} Reference piece: ${meta.title}.`;
    if (format === 'claude') {
      parts.push({ type: 'text', text: caption });
      parts.push({ type: 'image', source: { type: 'base64', media_type: photo.mime, data: photo.data } });
    } else {
      parts.push({ text: caption });
      parts.push({ inlineData: { mimeType: photo.mime, data: photo.data } });
    }
  }
  return parts;
}
