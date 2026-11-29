# Aesthetic filtering (SigLIP + brand-backed Serper backup)

Full architecture write-up: Context store  
`/cursor/stores/self/docs/aesthetic-classification-architecture.md`

## Shopper aesthetics (only these seven)

`90s_minimalism` · `clean_girl` · `coquette` · `earthy` · `grunge` · `streetwear` · `y2k`

Legacy labels (`whimsy`, `alternative`, `romantic`, `classic`, `casual`, `minimal`, `sporty`, `90s chic`, …) are **not** shown, accepted in filters, or remapped. Saved preferences containing them are **stripped** on read/write.

## Architecture (both paths stay wired)

| Layer | Role |
| --- | --- |
| **Trained SigLIP worker** | Still integrated: `STYLE_WORKER_URL` / `STYLE_WORKER_SECRET`, `aestheticMatch` (top-3), `classifyStyleBatch`, Modal/Python worker under `services/style-classifier/`. When configured and healthy, style-selected feeds **await classify** before ranking. |
| **Brand-backed Serper** | No-Modal backup + discovery: retailers in `src/aesthetic-sources.json` rotate into every style-filtered search (like `FEED_BRANDS` for modesty). Unclassified / worker-unavailable products may pass via style retailer or `aestheticQuery` stamp. |
| **Coverage + price** | Always applied (`modestyMatch`, budget/maxPrice). |

Gemini/text `styles` tags **never** pass the aesthetic gate.

### Gate rules

1. Product has `styleClassification.status === 'ok'` → **SigLIP top-3 only** (brand alone cannot override a trained miss).
2. Worker unset, unavailable, or not yet classified → **brand-backed backup** (style retailer match or discovery stamp).
3. Never empty a style feed solely because Modal is unpaid — discovery still runs with style brands.

Streetwear / earthy / clean_girl ship with popular backup brands so searches stay style-accurate without named sources from the original brief.

## With the worker (optional)

```bash
export STYLE_CLASSIFIER_PATH=/absolute/path/style_classifier_and_config.joblib
export STYLE_WORKER_SECRET='long-random-string'
# start services/style-classifier, then:
export STYLE_WORKER_URL=http://127.0.0.1:8091
npm run dev
```

Modal dry-run: `./scripts/modal-deploy.sh` (live only with `--approve-live` after approval).

## Verify without Modal (no billing required)

```bash
# leave STYLE_WORKER_URL unset
npm ci && npm test
npm run dev
# For You → pick Streetwear / Coquette / etc. → pieces from style brands should appear
# Price + coverage filters still narrow results
```

On Vercel: omit `STYLE_WORKER_URL` until a worker is paid/hosted. Keep `SERPER_API_KEY` so brand-backed discovery can run. When you later set `STYLE_WORKER_*`, await-classify + top-3 ranking activate automatically.
