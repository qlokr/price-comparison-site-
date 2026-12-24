# قارِن | Qarin: Price Comparison for Saudi Stores

A web application that compares product prices across Saudi online stores in one Arabic interface.

Stores: **Amazon.sa, Jarir, noon, eXtra** and **AliExpress**.

## Why

The same product is listed under different names in every store, and search results often mix phones with cases, or one storage size with another. Qarin tries to match the exact product first, and only then compares prices.

## Features

- **Product matching:** scores each store listing against the requested product and rejects conflicts such as a different capacity, chip, brand or condition.
- **Fair "cheapest" label:** only available offers with the exact requested specifications can receive it.
- **Accessory separation:** searching for a phone does not return cases or chargers unless you ask for them.
- **Price caching:** prices are cached in memory or in Redis (Upstash). If a live request fails, the last known price can be shown.
- **Natural-language search (optional):** one Gemini API call turns an Arabic sentence into product names, for example «لابتوب معالج i5 وكرت 5060 و8 رام».
- **Responsible requests:** `robots.txt` checks, a minimum interval per store, and automatic back-off after failures.

## Tech stack

| Area | Tools |
|---|---|
| Framework | Next.js, React |
| Language | TypeScript |
| Styling | Tailwind CSS |
| Parsing | Cheerio |
| Cache | Upstash Redis or in-memory |
| AI search | Gemini API |
| CI | GitHub Actions |

## How it works

1. The user searches for a product.
2. The app finds matching products in its catalogue.
3. It reads cached prices first, then queries the enabled stores.
4. Each store result is scored, and wrong matches are rejected.
5. The remaining offers are shown side by side.

## Getting started

Requires Node.js 24 (the version used in CI).

```bash
git clone https://github.com/qlokr/price-comparison-site-.git
cd price-comparison-site-
npm install
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000.

### Environment variables

Put real values in `.env.local` only. Never commit them.

| Variable | Purpose |
|---|---|
| `CACHE_BACKEND` | `memory` (default) or `redis` |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Needed only for `redis` |
| `NL_SEARCH_ENABLED` | `1` turns on natural-language search |
| `GEMINI_API_KEY` | Needed only for natural-language search |
| `SCRAPE_*` | Turns on live prices per store, off by default |

All options are documented in `.env.example`.

## Tests

```bash
npm run typecheck
npm run test:scrape
npm run test:cache
npm run test:pipeline
```

These also run in GitHub Actions on every push to `main`, without contacting any store.

## Project structure

```
src/app/           Pages and API routes
src/components/    UI components
src/lib/scrape/    Fetching, parsing, matching, caching and rate limiting
src/lib/ai/        Natural-language search
src/lib/data/      Product catalogue
scripts/           Tests and diagnostic tools
```

## Note

Live price fetching is disabled by default because the stores restrict automated access in their terms. Enable a store only with its permission or through an official product feed. This project is not affiliated with any of the stores.

## Author

**Anas Alhassan**, Software Engineering student at Jouf University


## Copyright

© 2026 Anas Alhassan. All rights reserved. This code is public for portfolio review only. Please contact me before reusing or deploying it.
