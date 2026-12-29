# FashionScan: plan

A wardrobe catalogue as an installable web app. Photograph a garment, the app cuts it out from the
background, you tag it, then browse your wardrobe and put outfits together. Everything runs on the
phone. Dropbox sync comes in a later phase.

## 1. Setup, carried over from pdfScan

- Plain HTML, CSS and JavaScript modules. No framework, no build step, no server.
- Installable, works offline: manifest and a cache-first service worker with a `VERSION` that must
  match `APP_VERSION` (checked by a test).
- IndexedDB for data; `MemoryBackend` for tests.
- Third-party code and models are committed under `vendor/`, never loaded from a CDN.
- Hosted on GitHub Pages, in its own repository.
- Tests run in a browser: `tests/unit.html` for the parts, `tests/e2e.html` for the whole app.

### What is reused

| pdfScan | FashionScan |
|---|---|
| `css/app.css` | Take the variables, dark mode, buttons, dialogs, sheets; add a grid |
| Helpers in `js/app.js` (`h`, icons, `show`, `modal`, `toast`, `busy`, `actionSheet`) | Move to `js/ui.js` |
| Camera and photo import in `js/app.js` | Moved to `js/screens/camera.js`, without the page outline |
| `sw.js`, `config.js`, update button | Adapt, with the cache fix in section 5 |
| `js/store.js` | Keep the backend and `serial()` pattern; replace the folder tree with records |
| `js/dropbox.js` | Client, sign-in and hash nearly as is; sync engine needs changes (section 4) |
| `js/images.js`, OpenCV, Tesseract, PDF.js | Not used. Saves about 30 MB of vendored files |

pdfScan's `app.js` holds every screen in one 58 KB file. Here each screen gets its own module.

## 2. First version

**In:** add from camera or photo library; automatic cut-out with manual correction; suggested
colour; tags; grid with filters and search; item page; outfits; export and import.

**Out:** automatic garment type, Dropbox, weather, wear statistics, Android app, shopping.

### Screens

1. **Wardrobe**: grid of cut-outs, filter chips (type, colour, season), search, Add button.
2. **Add**: camera or several photos at once.
3. **Cut-out**: made while the details are filled in. An editor for corrections opens on request:
   tap or draw to keep or erase, zoom, undo, "use whole photo".
4. **Details**: type (one tap, required); colours (prefilled); season, brand, size, notes (optional).
5. **Item**: large picture, details, the outfits it is in, edit, delete.
6. **Outfits**: list, and an editor to place, scale and layer cut-outs.
7. **Menu**: export, import, storage used, version and update.

### Files

```
index.html  manifest.webmanifest  sw.js  css/app.css  icons/
js/app.js          start-up and navigation
js/ui.js  js/pictures.js
js/config.js       version and database name
js/catalog.js      types, colours, seasons
js/update.js       offline copy and updates
js/screens/        wardrobe, camera, cutout, details, item, outfits, menu, backup
js/store.js        records, filtering
js/segment.js      runs the model; starts js/segment-worker.js
js/local-only.js   keeps the model's code from reporting to Google
js/cut.js          cut-outs: finding, storing, drawing
js/mask.js         largest shape, smoothing, brush (no dependencies)
js/colors.js       main colours of a cut-out
js/backup.js       export and import; js/zip.js reads and writes the file
vendor/magictouch/ inference runtime and model
tests/             unit, e2e, sample photos, test server
```

## 3. Data

Database `fashionscan`, separate object stores:

- **items**: `id` (UUID), `type`, `colors[]`, `seasons[]`, `brand`, `size`, `notes`, `created`,
  `modified`, `photoId`, `maskId`
- **outfits**: `id`, `name`, `parts[]` (`itemId`, x, y, scale, layer), `created`, `modified`
- **images**: `id`, `blob`. Never changed: an edited mask gets a new id.
- **thumbs**: `itemId`, `blob`. Can always be rebuilt; not exported or synced.

Photos are JPEG, long side at most 1600 px. The mask is a separate greyscale PNG, so the cut-out
can be corrected later without a new photo. Thumbnails are small PNGs with transparency.

Deleting an item that is used in outfits asks first, then removes it from them.

At start-up the app calls `navigator.storage.persist()` and shows in the menu whether it was
granted. Browsers can refuse, so export is part of the first version, not an extra.

A backup is a ZIP file, not compressed: `wardrobe.json` with the records, and `images/` with photos
and masks. Restoring adds what is missing and replaces what is older than in the backup. It never
deletes, and a damaged picture costs only its own item.

## 4. Dropbox (phase 5)

pdfScan's sync relies on two things that do not hold here: only `.pdf` files count, and documents
never change on a device. Tags and outfits do change. Therefore:

- One file per record: `items/<id>.json`, `outfits/<id>.json`, `images/<id>.jpg|png`.
- Images are only added and removed, never changed. A mask that was replaced is removed.
- JSON uploads name the `rev` they are based on. If Dropbox has a newer one, merge field by field
  against the last synced version; if both changed the same field, the newer `modified` wins.
- Upload images before the record that uses them, so other devices never see a broken item.
- Deleted on one device, changed on another: the change wins.
- Keep the mass-deletion brake (more than 10 records, or 3 and more than a quarter), cursor and
  trash. Only what the user deletes is deleted in Dropbox. Records that vanish in another way, for
  example because the browser cleared its storage, are fetched again.
- Interrupted runs go on where they stopped. Only one window syncs at a time.
- A separate Dropbox app with its own key and folder; the key is in `js/config.js`.
- Code: `js/dropbox.js` talks to Dropbox, `js/sync.js` has these rules, `js/syncing.js` decides when.

The UUIDs and unchanging images above are there from phase 1 so that this needs no migration.

## 5. Risks

1. **Cut-out quality on the phone. Decided: MediaPipe MagicTouch** (Interactive Segmenter v2 int8,
   Apache 2.0), on the graphics chip, with the processor as fallback. Trial of 2026-12-28 on the
   iPhone, 8 photos, 6 of them rated:

   | | u2netp | MagicTouch |
   |---|---|---|
   | Good / fixable / bad | 1 / 5 / 0 | 5 / 1 / 0 |
   | Per photo | 1.0 s | 1.1 s (processor: 3.9 s) |
   | Per correction mark | not possible | 0.5 s |

   It starts from a short mark in the middle of the photo, in a worker. The runtime and model are
   about 45 MB. Corrections by marks often work only in part, so the editor
   also has a brush that changes exactly what is drawn over.
2. **pdfScan could delete FashionScan's offline files.** Its `sw.js` deleted every cache on the
   origin except its own current one. Two apps under `pebhub.github.io` share that origin in an
   ordinary browser. Fixed in pdfScan version 10, which deletes only `pdfscan-*` caches; FashionScan
   deletes only `fashionscan-*` ones.
3. **Large model downloads on every release.** Keep the runtime and model in their own cache
   (`fashionscan-models-1`), so a new app version does not fetch them again.
4. **Black on dark, white on white, patterns.** Automatic cut-out will fail sometimes. The brush and
   "use whole photo" must be good enough that an item can always be saved.
5. **No test server in pdfScan.** Its tests post to `/report` and `/shot`, but the server is not in
   the repository. FashionScan needs its own. Done: `tests/serve.py`
   and `tests/run.py`, in Python.
6. **Always test on the iPhone over https.** Over http, u2netp took about 53 s per photo on the
   iPhone; over https it takes 1.0 s. Safari turns off its optimising compilers on http pages.
   GitHub Pages uses https; the local test server must too, as `tests/serve.py` does.
   Offline use and installing can only be tried on the real site: Safari refuses them with the
   test server's own certificate.
7. **MediaPipe reports its use to Google** (`odml.pa.googleapis.com`, once a minute; according to
   its notice performance and usage, not pictures). `js/local-only.js` blocks every request to
   other websites in the worker, and `tests/run.py` checks it. The trial page did not block it.

## 6. Phases

| Phase | Work | Done when |
|---|---|---|
| **0. Cut-out trial** (done) | One throwaway page trying both models on about 20 real garment photos | One is chosen from quality, seconds per photo and memory on your iPhone, and its licence is confirmed |
| **1. Shell** (done) | Repository, hosting, UI helpers, store, service worker, test server | Installs on the phone, opens offline, store tests pass |
| **2. Catalogue** (done) | Camera, import, details, grid, filters, item page; whole photos only | You can catalogue and find real clothes |
| **3. Cut-out and colour** (done) | Chosen model in a worker, mask clean-up, brush, colour suggestion | Most trial photos need no correction; the rest can be fixed by hand |
| **4. Outfits and backup** (done) | Outfit editor, export, import | An export restores everything on an empty device |
| **5. Dropbox** (built; still to do: register the Dropbox app, trying it on two devices) | Section 4 | pdfScan's sync scenarios, plus edits on two devices, pass |
| **6. Type suggestion (optional)** | Try a FashionCLIP-style model; quantised image models are about 60–95 MB | Worth it only if it beats one tap on a type |

## 7. Still to decide

- Web app only, or an Android app later as with pdfScan? The plan assumes web only.
- One wardrobe, or one per family member? The plan assumes one; adding an owner field later is easy.
- Language: the plan assumes English, as in pdfScan.
