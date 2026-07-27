# قارِن — مقارنة أسعار المنتجات في السعودية

Search a product once and see it side by side on **Amazon.sa**, **Jarir**, **noon** and
**AliExpress**, with the cheapest **total** (price + delivery) highlighted in green. The
entire interface is in Arabic and right-to-left. Every outbound link is an affiliate link
resolved on the server.

Next.js 15 (App Router) · TypeScript · Tailwind CSS v4.

> ⚠️ **Prices are real or absent — never estimated.** The catalogue supplies ~590 *products*;
> *prices* are scraped live per store and only shown when a store actually returned one.
> Anything else renders as an empty cell. Scraping is off by default, per store, so a fresh
> install shows no prices at all until you enable one — see
> [Going live with real prices](#going-live-with-real-prices).

---

## Quick start

```bash
npm install
cp .env.example .env.local   # then paste your affiliate IDs
npm run dev                  # http://localhost:3000
```

Other scripts: `npm run build`, `npm start`, `npm run typecheck`.
(`npm run lint` is unusable — `next lint` is deprecated and prompts for interactive setup.
`npm run build` type-checks, so use that as the gate.)

---

## What it does

| Route             | What it does                                                       |
| ----------------- | ------------------------------------------------------------------ |
| `/`               | Arabic search page, categories, trending products, how-it-works     |
| `/results/[query]`| Results with brand / price / category filters and pagination        |
| `/about`          | Where prices come from, ranking rules, affiliate disclosure         |
| `/go/[store]`     | Affiliate redirect + click tracking                                 |
| `/api/search`     | JSON search — `?q=&category=&brands=&min=&max=&limit=&offset=`      |
| `/api/suggest`    | Debounced typeahead for the search bar                              |
| `/api/clicks`     | Recent affiliate clicks (**dev only**, 404s in production)          |
| `/search?q=`      | 308 redirect to `/results/[query]`, kept for old links              |

### The four rules that shape the product

**1. All four stores, always.** Every product renders four store cards in a fixed order.
A store with no fetched price shows **«لا يوجد سعر»** instead of vanishing, so a gap reads as
a real gap and not as missing data. Note what that does *not* claim: it means "we have no
price", not "the store doesn't stock it". A store that has it but sold out shows **«نفدت
الكمية»** — a scraped fact, and one that can never win the cheapest badge.

**2. Ranking is on price + delivery.** A cheap item with a delivery fee often loses to a
slightly pricier one that ships free. The winner gets the green **«السعر الأرخص»** badge.

**3. Search never mixes product types.** Searching "ايفون 16" returns iPhone 16 phones —
never cases, chargers or screen protectors. Accessories are a separate family and only
surface when the query asks for one ("جراب ايفون", "شاحن"). Likewise a precise query stays
inside its category: "rtx 4070" returns graphics cards, not the gaming laptops containing
one.

**4. Arabic in, Arabic out.** Queries work in either language (`ايفون` matches `أيفون` and
`iPhone`; `بلوتوث` matches specs written as `Bluetooth 5.3`), and everything the shopper
reads is Arabic.

### Catalogue

~630 products across 15 categories — smartphones, laptops, tablets, headphones, monitors,
keyboards, mice, gaming, wearables, cameras, PC components, storage, TVs, home appliances
and accessories. Every product carries an exact name (Arabic + English), a brand, a
fine-grained Arabic type ("لابتوب ألعاب" vs "لابتوب خفيف"), structured specs (CPU, GPU,
RAM, storage, display…), and a SAR reference price.

The reference price is **catalogue metadata**, not a store's price. It drives the price
filter facets and is never displayed as what a store charges.

Store prices are not derived from it. An earlier version generated four plausible offers per
product with a guaranteed 10–30% spread; that is gone, because a number a shopper cannot act
on is worse than no number. Prices now come only from `src/lib/scrape/`, and a product
nobody has fetched shows four empty cells.

---

## Plugging in your affiliate links

Everything lives in `.env.local` — **no code changes needed**. All values are server-only,
so your affiliate tags never appear in the HTML.

```bash
AMAZON_AFFILIATE_TAG=yourtag-21
AMAZON_AFFILIATE_URL=https://www.amazon.sa/s?k={query}&tag={tag}
AMAZON_PRODUCT_URL=https://www.amazon.sa/dp/{id}?tag={tag}
```

Placeholders available in any `*_AFFILIATE_URL` / `*_PRODUCT_URL` template:

| Placeholder    | Becomes                                                     |
| -------------- | ----------------------------------------------------------- |
| `{query}`      | URL-encoded product name (`iPhone%2016%20Pro`)               |
| `{queryPlus}`  | same, with `+` instead of `%20`                              |
| `{querySlug}`  | dash-slug (`iphone-16-pro`) — AliExpress `/w/wholesale-…`    |
| `{id}`         | the store's SKU / ASIN, when the data source knows one       |
| `{tag}`        | that store's `*_AFFILIATE_TAG`                               |
| `{url}`        | the raw destination store URL                                |
| `{urlEncoded}` | the destination URL, encoded — for deep-link networks        |

Deep-link networks (AliExpress Portals, Admitad, etc.) work too:

```bash
ALIEXPRESS_AFFILIATE_URL=https://s.click.aliexpress.com/deep_link.htm?aff_short_key={tag}&dl_target_url={urlEncoded}
```

**Before your affiliate accounts are approved**, leave the `ADD_YOUR_…` placeholders in
place. The app detects them, strips the empty `tag=` parameter and links to the store's
plain search page — so the site is fully usable today and starts earning the moment you
paste a real tag.

> ⚠️ `{id}` only works with a **real** store SKU. It is populated only when a scraper parses
> one out of an actual product URL (`/dp/<ASIN>`); a fabricated ASIN would send shoppers to
> `amazon.sa/dp/<fake>`, which is a hard 404. Deep links switch on by themselves once real
> SKUs are available.

### How a click flows

```
"اشتر من أمازون"  →  /go/amazon?q=<product>&p=<productId>
                     ├─ resolves the canonical product name + store SKU
                     ├─ builds the affiliate URL from env vars  (server-side)
                     ├─ records the click                       (analytics.ts)
                     └─ 302 → https://www.amazon.sa/s?k=…&tag=yourtag-21
```

Links carry `rel="nofollow sponsored noopener"` and the footer shows the Arabic affiliate
disclosure — both required by Amazon Associates and good practice for the others.

---

## Architecture

```
src/
├── app/
│   ├── page.tsx                    home / search (Arabic)
│   ├── results/[query]/page.tsx    results + filters (Suspense + skeleton)
│   ├── results/[query]/error.tsx   route error boundary
│   ├── about/page.tsx
│   ├── go/[store]/route.ts         affiliate redirect + tracking
│   ├── search/route.ts             308 → /results/[query]
│   └── api/{search,suggest,clicks}/route.ts
├── components/                     SearchBar, ProductCard, StoreCard,
│                                   PriceComparison, FilterPanel, …
└── lib/
    ├── types.ts                    domain types + ProductDataSource interface
    ├── data-source.ts              ← the ONE seam: picks & caches the source
    ├── sources/mock-source.ts      catalogue-backed source (products, not prices)
    ├── products.ts                 catalogue entry point + category labels
    ├── data/*.ts                   ~630 products, one file per category
    ├── search.ts                   Arabic matching + the no-mixing rules
    ├── pricing.ts                  offer assembly — no generated prices
    ├── scrape/                     live price fetching (opt-in per store)
    ├── affiliate.ts                env-driven affiliate URLs (server-only)
    ├── links.ts                    /go href builder (client-safe)
    ├── analytics.ts                click tracking
    ├── cache.ts                    TTL cache in front of the data source
    └── format.ts                   Arabic formatting + generated product images
```

The whole app talks to **`ProductDataSource`** and nothing else.

---

## Going live with real prices

None of the four stores publishes a public price-comparison API. Realistic options, best
first:

1. **Official affiliate product feeds** — Amazon PA-API (needs qualifying sales first),
   AliExpress Portals API, noon/Jarir partner feeds if you can get one. Cleanest and
   ToS-safe.
2. **A manually curated database** — a few hundred products you update on a schedule.
   Boring, legal, and enough to launch.
3. **Scraping** — technically possible, but **each store's Terms of Service prohibits or
   restricts it**, and rate-limiting is aggressive. Get a legal review before shipping
   this; it is not a decision to make in code.

### The scraping pipeline (built, tested, disabled)

`src/lib/scrape/` implements option 3 end to end — fetch, parse, cache, rate-limit,
back off, refresh — and every store ships **off**:

```bash
SCRAPE_AMAZON=0      # flip to 1 only with permission / legal sign-off for THAT store
SCRAPE_NOON=0
SCRAPE_JARIR=0
SCRAPE_ALIEXPRESS=0
```

This split is deliberate. Writing the code is an engineering question and it is finished;
turning it on is a legal question and it is not ours to answer. With the flags off,
`/api/prices` makes zero network calls and reports `reason: "disabled"` per store.

Before enabling anything, ask the stores themselves:

```bash
npm run check:robots
```

That fetches only `/robots.txt` — the file published to be read — and reports whether each
store permits the search path. Last run: **amazon** and **aliexpress** allowed, **jarir**
allowed with `Crawl-delay: 1`, **noon** unreachable (so blocked, by fail-closed default).
Amazon's robots.txt separately names ~99 bots with `Disallow: /`.

A pass here is **not** permission. robots.txt is a crawling convention; the Terms of Service
is a contract, and it is the thing that needs the legal review.

What it does when enabled, per store: at most 1 request / 5s (or the store's `Crawl-delay`,
whichever is longer), 6-hour price cache, a 1-hour back-off after two consecutive failures,
and a hard block whenever robots.txt disallows or cannot be read. Failures fall back to the
last cached price — labelled with its age — rather than an empty cell.

Run `npm run test:scrape` after touching any selector: 48 assertions cover price parsing
(Arabic-Indic digits, `1.299,00` vs `4,699.00`), robots.txt rule precedence, and the
device/accessory guard that stops a SAR 49 phone case being priced as an iPhone 16 Pro.
Store markup changes without warning, and a broken selector fails silently — it looks
exactly like "this store doesn't carry it".

Whichever you pick, the work is one file:

```ts
// src/lib/sources/db-source.ts
export class DatabaseProductDataSource implements ProductDataSource {
  readonly isMock = false;
  async search(options) { /* SELECT … FROM offers WHERE … */ }
  async getById(id)     { /* … */ }
  async trending(limit) { /* … */ }
  async suggestions(q, limit) { /* … */ }
}
```

Then register it in `src/lib/data-source.ts` under `case "database"` and set
`DATA_SOURCE=database`. No page or component changes.

**Note:** there are no seeded prices to replace. The app shows a price only when a store
actually returned one, and an empty cell otherwise — so a new source adds prices where
there were none, rather than overwriting invented ones.

**Caching:** `lib/cache.ts` is an in-process TTL map (`SEARCH_CACHE_TTL_SECONDS`, default
300s). It exists so that the moment the data source does real network calls, repeated
searches are already throttled. On serverless it is per-instance — swap the `Map` for
Redis / Vercel KV when you need a shared cache.

**Analytics:** `recordClick()` logs to console + an in-memory ring buffer. Point it at your
database or analytics provider; `/go/[store]` never changes.

---

## Notes & disclaimers

- Product images are locally generated SVG placeholders — no external image host, no CDN
  config. Swap `productImage()` in `lib/format.ts` for real images once you have rights.
- Store "logos" are brand-coloured initial chips for the same reason. Using the real logos
  needs each store's permission.
- Amazon, Jarir, noon and AliExpress are trademarks of their respective owners; this
  project is independent and not endorsed by any of them.
#   p r i c e - c o m p a r i s o n - s i t e -  
 