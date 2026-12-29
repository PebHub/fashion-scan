# FashionScan

A catalogue of your clothes, as a web app: photograph them, find them again, put outfits together.
Everything stays on the phone. `PLAN.md` says what is planned and how far it is.

## Development

Plain HTML, CSS and JavaScript modules, no build step.

- `python tests/serve.py` serves the app to this PC and to phones on the same Wi-Fi.
- `python tests/run.py` runs all tests in Edge or Chrome. It needs Python 3.10 or newer, OpenSSL
  (comes with Git) and `pip install websocket-client`.
- `tests/unit.html`, `tests/sync.html` and `tests/e2e.html` can also be opened in any browser.

- `python tests/run.py only=unit,e2e` runs some of them: files, unit, sync, e2e, offline, model, screens.

`vendor/magictouch/` holds MediaPipe (`@mediapipe/tasks-vision` 1.5.0) and its Interactive Segmenter
model, both Apache 2.0. If these files change, raise the number of `MODELS` in `sw.js`.

When releasing, raise the version in both `sw.js` and `js/config.js`, so installed copies fetch the
new files. List new files in `sw.js`. The icons are drawn from `icons/icon.svg`.
