# RePlump — Generative Image Compression

**Live site:** https://matipojo.github.io/replump/ · **Research:** https://matipojo.github.io/replump/research/

A static site with no server and no build step. It runs in the browser and calls OpenRouter directly with the visitor's own account.

- `dist/` – the published site
- `dist/research/` – reconstruction experiments and their settings. Experiments, run events and every run with its full-size images are saved in the browser that created them. **Runs** opens the saved runs. Use Experiment JSON in the settings page to move experiments.
- **Crop selection** picks important details, or compares the original with its thumbnail and picks what the thumbnail lost (`cropSelection`: `detail` or `lost`).
- Turn off **Include thumbnail** (`includeThumbnail`) to reconstruct from the description alone, or from the description and crops.
- **Check for thumbnail misreadings** (`checkThumbnail`, full description only, off by default) reads the thumbnail without the original, finds where that reading is wrong, and has the description correct it. It adds two analysis requests per image.
- Each experiment has an **Output size** setting (model default, 1K, 2K or 4K) in the settings page, also available as `outputSize` in Experiment JSON.
- `scripts/build-lpips.py` – regenerates the LPIPS model used for face scoring
- `tests/` – Node tests

## Develop
```sh
npm start   # http://localhost:8000
npm test
```

## Deploy
Every push to `main` runs the tests and publishes `dist/` through `.github/workflows/pages.yml`.
