#!/usr/bin/env python3
"""Export trained LogisticRegression head from joblib → style_lr_weights.json."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import joblib


def main() -> int:
    if len(sys.argv) < 2:
        print(
            "Usage: python3 scripts/export-style-lr-weights.py /path/to/style_classifier_and_config.joblib",
            file=sys.stderr,
        )
        return 2
    src = Path(sys.argv[1]).expanduser().resolve()
    out = Path(sys.argv[2]).expanduser().resolve() if len(sys.argv) > 2 else (
        Path(__file__).resolve().parents[1] / "services/style-classifier/style_lr_weights.json"
    )
    bundle = joblib.load(src)
    clf = bundle["classifier"]
    payload = {
        "model_id": bundle.get("model_id") or "google/siglip2-base-patch16-224",
        "selected_method": bundle.get("selected_method") or "trained_classifier",
        "styles": list(bundle.get("styles") or clf.classes_),
        "classes": [str(c) for c in clf.classes_],
        "coef": [[round(float(x), 8) for x in row] for row in clf.coef_.tolist()],
        "intercept": [round(float(x), 8) for x in clf.intercept_.tolist()],
        "style_descriptions": bundle.get("style_descriptions") or {},
        "source": f"exported from {src.name} LogisticRegression; image embeddings via SigLIP2 pooler",
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {out} ({out.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
