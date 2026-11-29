#!/usr/bin/env node
/**
 * Re-export LogisticRegression coef/intercept from a trusted joblib into JSON
 * for the Node ONNX path. Run on a machine with Python + joblib + scikit-learn:
 *
 *   python3 scripts/export-style-lr-weights.py /path/to/style_classifier_and_config.joblib
 *
 * This Node stub only documents the companion Python script path.
 */
console.error('Use: python3 scripts/export-style-lr-weights.py /absolute/path/style_classifier_and_config.joblib');
process.exit(2);
