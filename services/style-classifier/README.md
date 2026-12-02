# Style classifier worker — **retired**

Aesthetic filtering no longer uses SigLIP2 + joblib or this Python worker.

**Current path:** Gemini (or Claude) vision in Node labels `styles[]` during product analysis, guided by labeled exemplar images and Colab `style_descriptions` in `src/style-exemplars.json`. See `docs/AESTHETIC-CLASSIFICATION.md`.

This folder is kept only as historical reference for the training artifact / Modal pilot. Do not set `STYLE_WORKER_URL` for production filtering — `styleWorkerConfigured()` always returns false.
