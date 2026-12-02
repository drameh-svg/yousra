# Aesthetic filtering (Gemini vision + labeled exemplars)

Full architecture write-up (historical SigLIP path): Context store  
`/cursor/stores/self/docs/aesthetic-classification-architecture.md`

## Shopper aesthetics (only these seven)

`90s_minimalism` · `clean_girl` · `coquette` · `earthy` · `grunge` · `streetwear` · `y2k`

Legacy labels are **not** shown, accepted in filters, or remapped. Saved preferences containing them are **stripped** on read/write.

## Current architecture

| Layer | Role |
| --- | --- |
| **Gemini / Claude vision** | Primary aesthetic gate. Same analyze pass as coverage attributes. Prompt includes Colab `style_descriptions` plus **labeled clothes exemplar images** (`src/style-exemplars.json`). Returns ordered `styles[]`. |
| **Brand-backed Serper** | Backup when a piece is not yet vision-tagged: retailers in `src/aesthetic-sources.json` + discovery stamps. |
| **Coverage + price** | Always applied (`modestyMatch`, budget/maxPrice). |
| **SigLIP / STYLE_WORKER** | **Retired.** `styleWorkerConfigured()` is always false. Do not set `STYLE_WORKER_*` for filtering. |

### Gate rules

1. Product has vision/curated `styles[]` → style must appear in that list (order = rank weights 1 / 2 / 3).
2. Not yet vision-tagged → brand-backed backup (style retailer or `aestheticQuery` stamp).
3. SigLIP `styleClassification` is ignored.

### Exemplars

Config: `src/style-exemplars.json` (descriptions from the training export; images = modest curated clothes labeled per style).  
Env: `STYLE_EXEMPLAR_IMAGES=false` to send text definitions only (no few-shot photos).

### Verify

```bash
# GEMINI_API_KEY (or Claude) + SERPER_API_KEY as usual
npm ci && npm test
npm run dev
# For You → pick a style → pieces with matching vision styles (or style brands while pending)
```

Vision cache key includes `VISION_VERSION` (`v9`); bumping re-runs style+coverage labeling on next analyze. Style definitions live in `src/style-exemplars.json` (clean_girl/coquette avoid dark colors; earthy prefers 70s/paisley/crochet/tiered greens–oranges; y2k is late-90s/early-2000s cues).
