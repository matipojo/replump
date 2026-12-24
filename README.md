# RePlump — Generative Image Compression

Source snapshot exported from RePlump Site version 31 (commit c1723743c724fd10609644e938ce2a5600d08a99).
The repository contains the main application in dist/, owner-only research UI in research/, Worker in worker/, D1 migrations in drizzle/, and tests.

## Build and tests
```sh
npm ci
npm run build
npm test
```
The build produces dist/server/index.js. This is a source export, not an independent deployment. Outside ChatGPT Sites, configure the Cloudflare Worker, D1 database, migration runner, and secure authentication before exposing research routes. The Worker currently relies on trusted ChatGPT Sites identity headers; replace them with verified server-side identity on a different host. Configure RESEARCH_OWNER_EMAIL via the host's runtime environment, not in source.

The existing .openai/hosting.json is retained for reference to the original Sites configuration. Do not deploy or reuse its project-specific bindings in a separate project without configuring them appropriately. API credentials, live D1 records, user session data, and uploaded runtime files are not included. The bundled demo images and reference crops are included; review their sharing permissions before making a GitHub repository public.

## GitHub Pages
The main application in dist/ is fully static: it runs in the browser and calls OpenRouter directly. Every push to main tests and publishes it through .github/workflows/pages.yml. Set Settings → Pages → Source to "GitHub Actions" once. The Worker, D1 database and research UI are not part of the static site.

## Import into GitHub
Extract the ZIP, create an empty private repository, then from the extracted folder run:
```sh
git init -b main
git add .
git commit -m "Import RePlump v31"
git remote add origin <YOUR_GITHUB_REPO_URL>
git push -u origin main
```
