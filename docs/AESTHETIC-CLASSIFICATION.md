# Aesthetic filtering (brand-backed Serper + optional SigLIP)

Full architecture write-up: Context store  
`/cursor/stores/self/docs/aesthetic-classification-architecture.md`

## Shopper aesthetics (only these seven)

`90s_minimalism` · `clean_girl` · `coquette` · `earthy` · `grunge` · `streetwear` · `y2k`

Legacy labels (`whimsy`, `alternative`, `romantic`, `classic`, `casual`, `minimal`, `sporty`, `90s chic`, …) are **not** shown, accepted in filters, or remapped. Saved preferences containing them are **stripped** on read/write.

## Live path (no Modal required)

Style selection uses the **same pattern as modesty**:

1. **Serper brand rotation** — retailers in `src/aesthetic-sources.json` for that style appear in every style-filtered search round (one brand per round, like `FEED_BRANDS`).
2. **Extra aesthetic queries** — broad + marketplace Serper hints from the same config.
3. **Post-filters** — `modestyMatch` (coverage) and price/budget still apply.
4. **Style gate** — pass if the listing is from a style retailer, was stamped by style discovery (`aestheticQuery`), **or** (optional) SigLIP top-3 match when the worker is configured.

Streetwear / earthy / clean_girl ship with popular backup brands so feeds are never empty for lack of named sources.

Gemini/text `styles` tags **never** pass the aesthetic gate.

## Optional SigLIP worker

When `STYLE_WORKER_URL` + `STYLE_WORKER_SECRET` are set, classifications enrich ranking (top-3 weights). When unset (e.g. Modal T4 unpaid), style feeds **fail open** on brand-backed results — they do not stop discovery or show “classifier unavailable.”

### Local optional worker

```bash
export STYLE_CLASSIFIER_PATH=/absolute/path/style_classifier_and_config.joblib
export STYLE_WORKER_SECRET='long-random-string'
# start services/style-classifier, then:
export STYLE_WORKER_URL=http://127.0.0.1:8091
npm run dev
```

Modal dry-run: `./scripts/modal-deploy.sh` (live only with `--approve-live` after approval).

## Verify without Modal

```bash
# leave STYLE_WORKER_URL unset
npm ci && npm test
npm run dev
# For You → pick Streetwear / Coquette / etc. → pieces from style brands should appear
# Price + coverage filters still narrow results
```

On Vercel: do **not** set `STYLE_WORKER_URL`. Ensure `SERPER_API_KEY` is set so brand-backed discovery can run.
