# Aesthetic filtering (SigLIP trained model + brand-backed Serper)

Full architecture write-up: Context store  
`/cursor/stores/self/docs/aesthetic-classification-architecture.md`

## Shopper aesthetics (only these seven)

`90s_minimalism` · `clean_girl` · `coquette` · `earthy` · `grunge` · `streetwear` · `y2k`

Legacy labels (`whimsy`, `alternative`, `romantic`, `classic`, `casual`, `minimal`, `sporty`, `90s chic`, …) are **not** shown, accepted in filters, or remapped. Saved preferences containing them are **stripped** on read/write.

## Architecture (mirrors modesty — no Modal required)

| Layer | Role |
| --- | --- |
| **Modesty (coverage)** | Node on Vercel → `GEMINI_API_KEY` / `ANTHROPIC_API_KEY` vision → attributes → `modestyMatch`. No Python worker. |
| **Style (default)** | Node on Vercel → SigLIP2 ONNX embeddings (`@huggingface/transformers`) + exported LR weights from the trained joblib → `styleClassification` → `aestheticMatch` / `styleFilterMatch`. |
| **Style (optional remote)** | `STYLE_WORKER_URL` + `STYLE_WORKER_SECRET` → Python FastAPI / Modal for exact fp32 Colab parity. |
| **Brand-backed Serper** | Style retailers in `src/aesthetic-sources.json` enrich discovery (like `FEED_BRANDS` for modesty). Unclassified products may pass via retailer / `aestheticQuery` stamp when the model has not classified yet. |
| **Coverage + price** | Always applied (`modestyMatch`, budget/maxPrice). |

Gemini/text `styles` tags **never** pass the aesthetic gate.

### Gate rules

1. Product has `styleClassification.status === 'ok'` → **SigLIP top-3 only** (brand alone cannot override a trained miss).
2. Not yet classified / unavailable → **brand-backed backup** (style retailer or discovery stamp).
3. Never empty a style feed solely because Modal is unpaid — Node ONNX path is the default.

## Vercel env vars (no secret values)

| Name | Required? | Purpose |
| --- | --- | --- |
| *(none for style model)* | — | Default `STYLE_INFER_BACKEND=auto` uses shipped `style_lr_weights.json` + ONNX download |
| `HF_TOKEN` or `HUGGING_FACE_HUB_TOKEN` | Recommended | Higher Hugging Face Hub rate limits when downloading ONNX weights on cold start |
| `STYLE_INFER_BACKEND` | Optional | `auto` (default) · `node` · `worker` · `off` |
| `STYLE_ONNX_DTYPE` | Optional | Default `q4` (~61MB vision ONNX). `fp32` closer to Colab, much larger. |
| `STYLE_ONNX_MODEL` | Optional | Default `onnx-community/siglip2-base-patch16-224-ONNX` |
| `STYLE_LR_WEIGHTS_PATH` | Optional | Override path to exported LR JSON |
| `STYLE_WORKER_URL` | Optional | Remote Python worker base URL (Modal or any host) |
| `STYLE_WORKER_SECRET` | Optional | Bearer secret for remote worker |
| `STYLE_MATCH_*` / `STYLE_RANK_*` | Optional | Match thresholds / ranking weights |
| `SERPER_API_KEY` | Yes for live discovery | Brand-backed + general Serper |
| `GEMINI_API_KEY` or `ANTHROPIC_API_KEY` | For coverage vision | Same as modesty path |

## Local / optional remote worker

```bash
export STYLE_CLASSIFIER_PATH=/absolute/path/style_classifier_and_config.joblib
export STYLE_WORKER_SECRET='long-random-string'
# start services/style-classifier, then:
export STYLE_WORKER_URL=http://127.0.0.1:8091
export STYLE_INFER_BACKEND=worker   # or leave auto (worker preferred when URL set)
npm run dev
```

Modal dry-run: `./scripts/modal-deploy.sh` (live only with `--approve-live` after approval). **Not required** for production style filtering.

## Verify without Modal

```bash
# leave STYLE_WORKER_URL unset; STYLE_INFER_BACKEND defaults to auto (Node ONNX+LR)
npm ci && npm test
npm run dev
# For You → pick Streetwear / Coquette / etc.
# Products get styleClassification from Node path; gate uses top-3 when status=ok
# Brand Serper still enriches discovery; price + coverage still apply
```

Trained artifact delivery:

- **Committed (portable head):** `services/style-classifier/style_lr_weights.json` (LogisticRegression coef/intercept from the joblib).
- **Not committed:** `style_classifier_and_config.joblib` (full sklearn object) and Torch weights — ONNX vision loads from Hugging Face at runtime.
