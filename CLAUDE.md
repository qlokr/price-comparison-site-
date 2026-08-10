# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

An Arabic-first price comparison site for five Saudi retailers (Amazon.sa, Jarir, noon,
eXtra, AliExpress), built on Next.js 15 App Router + TypeScript + Tailwind v4.

## Commands

```bash
npm run dev        # http://localhost:3000
npm run build      # production build (also type-checks)
npm run typecheck  # BOTH projects — the real gate. See below.

npm run test:scrape    # 264 assertions, pure parsers, no network
npm run test:pipeline  # 77 assertions, real fetcher against a local HTTP server
npm run test:cache     # 46 assertions, cache TTL/SWR/single-flight/circuit breaker
npm run test:redis     # 26 assertions, real Upstash; skips when creds are unset
```

### `typecheck` is two projects, and for a long time it was one

`tsconfig.json` has `"exclude": ["node_modules", "scripts"]`. So for the entire
life of this project **nothing typechecked `scripts/`** — 40-odd files holding
every gate, corpus and diagnostic the matcher is judged by. Two argument-order
bugs lived there, in tools whose whole job is to be trusted, and no build ever
looked at them. A diagnostic that measures the diagnostic has cost this project
two investigations; a diagnostic that does not even compile-check is the same
failure one level down.

`npm run typecheck` is now `tsc --noEmit && tsc -p tsconfig.scripts.json
--noEmit`. **Dropping either half restores the hole**, and the second half is
the one that looks redundant — `tsconfig.scripts.json` includes `src/**/*.ts`
as well, so it appears to subsume the first, and it does not: it has no JSX and
no Next plugin, so it cannot see a `.tsx` error. Verified by injecting a type
error into each project separately; both exit 2.

`.github/workflows/ci.yml` runs it, along with every offline suite and the
real-title corpus gate. CI contacts no store — see the note at the top of that
file.

`test:cache` and `test:pipeline` run against whichever `CACHE_BACKEND` is set. Plain
`node` does not read `.env.local`, so they default to memory unless you set the variable
inline.

**Known, pre-existing: `test:pipeline` fails 17 assertions on `CACHE_BACKEND=redis`.**
`test:cache`, `test:redis` and `test:scrape` are clean on both. The cause is test
isolation, not the pipeline: `clearPriceCache()` empties only the in-process tier, while
Redis keeps entries for `PRICE_CACHE_TTL_HOURS` (12), so every run after the first finds a
warm cache and the assertions that expect a *live* fetch — `stale entry is served
immediately`, `cache is fresh again`, `robots yields no offer` — see a cached answer
instead. Memory-backend runs start empty and pass. Two ways to fix it properly: give the
suite a per-run key prefix, or have `clearPriceCache()` clear the active adapter. Until
then, **run `test:pipeline` on memory** and do not read a redis run as a regression. Two
tests added in this file work around it already — `force: true` skips the cache read, and a
run-scoped query key avoids collisions — which is the pattern to copy.

Also note: sourcing `.env.local` into your shell before `test:pipeline` sets `SCRAPE_NOON`
/ `SCRAPE_JARIR` / `SCRAPE_ALIEXPRESS`, and two assertions expect exactly one enabled
store. Pass only the Upstash variables inline.

`npm run lint` is **unusable** — `next lint` is deprecated and drops into an interactive
ESLint setup prompt. Use `typecheck` or `build`.

There is no watch mode and no per-test filter; both suites are single files that run in
about a second. To run one case, comment out the others or add a temporary `check()`.

### Live-store diagnostics

All are opt-in and hit real stores, so they respect the same `SCRAPE_*` flags as the app.

```bash
npm run check:robots                              # what each store's robots.txt permits
npm run diagnose:host -- www.noon.com             # DNS → TCP → TLS → HTTP, layer by layer
SCRAPE_AMAZON=1 npm run try:store -- amazon "iPhone 16"   # ONE request, explains failures
SCRAPE_JARIR=1 npm run discover:skus -- --store jarir --limit 25
```

```bash
npm run diag:selection    # every product x every captured page: what else was on it, and what it cost
CACHE_BACKEND=redis npm run diag:confidence   # confidence x hand-classified truth, over the real cells
npm run audit:probes      # what an empty cell means + store-search coverage per store/category
npm run pin:skus          # SKUs pinnable from captures already on disk. Contacts nothing.
npm run audit:brandfield  # does this store publish the manufacturer as a FIELD? Contacts nothing.
```

`pin:skus` is in the offline block on purpose. `discover:skus` above searches
each store once per product; this one re-reads pages already paid for.

`diag:selection` reads `tmp/captures/` only, because `try:store` overwrites
`tmp/<store>-search.html` on every run — copy a probe out to
`tmp/captures/<store>-<slug>.html` to keep it. It is the only instrument that can
answer "was a cheaper correct row passed over", since the generated corpus prints
one title per product and a store page is the only place two rows for the same
product exist.

`try:store` is the tool for *"this product is on the store but shows no price"*. It prints
the specific rule that rejected each row (see **Ask the matcher why**), and saves the HTML
to `tmp/` when the store serves markup. Do not loop it — that turns a soft throttle into a
ban.

### Verifying by API

The JSON API returns exactly what the pages render (both call the same cached
`searchProducts()`):

```bash
curl "http://localhost:3000/api/search?q=%D8%A7%D9%8A%D9%81%D9%88%D9%86+16&limit=5"
curl "http://localhost:3000/api/search?category=laptops&q=&brands=ASUS&max=4000"
curl "http://localhost:3000/api/prices?p=iphone-16-128"          # live prices, per store
curl "http://localhost:3000/api/prices?p=iphone-16-128&stream=1" # NDJSON, one line per store
curl -o /dev/null -w "%{redirect_url}\n" "http://localhost:3000/go/jarir?p=iphone-16-128"
curl "http://localhost:3000/api/clicks"                          # dev only; 404s in production
```

### Gotchas that cost time

- **Delete `.next` after removing or renaming a route.** Next writes per-route type files
  into `.next/types/`; a stale one fails the typecheck with `Cannot find module
  '../../../../src/app/<route>/page.js'` — a phantom error about a file you deleted.
- **Percent-encode Arabic in curl.** Raw bytes from the shell produce a 400; that is the
  request, not the app.
- **Killing the dev server on Windows:** `Get-NetTCPConnection -LocalPort <port> -State
  Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`.
- **Never import `node:*` from `src/instrumentation.ts`**, even behind a `NEXT_RUNTIME`
  guard or a dynamic `import()`. That file is bundled for the edge and browser builds too,
  and webpack resolves statically: the build dies with `UnhandledSchemeError: Reading from
  "node:dns" is not handled by plugins`.
- **A cache-reading script without `.env.local` reports an EMPTY CACHE.** `next dev` loads
  that file; plain `node` does not, and the price cache key is prefixed by
  `PRICE_CACHE_KEY_PREFIX` (`v2` here, so keys are `v2.0:price:amazon:…`). Run a diagnostic
  without it and it looks under `price:amazon:…`, finds nothing, and reports **0 cells** —
  which is indistinguishable from a genuinely cold cache. That was believed for a whole
  report: `census:cells` said "0 of 2,043 probed" while Redis held 18 price keys and the
  home strip could have rendered 7 cards. `scripts/env-local.ts` now loads it for the
  cache-reading diagnostics (`census:cells`, `census:frozen`, `diag:confidence`,
  `diag:striprender`); an inline variable still wins, so `CACHE_BACKEND=memory npm run …`
  keeps working. It is **not** loaded globally from `register-hooks.mjs` on purpose — that
  would set `SCRAPE_*` for every script and break `test:pipeline`'s one-enabled-store
  assertions, the same trap already recorded for sourcing the file into a shell.
- After editing `src/lib/data/*.ts` the in-process cache can serve stale results for up to
  `SEARCH_CACHE_TTL_SECONDS`. Restart if numbers look frozen.

`.env.local` is required; copy from `.env.example`.

## The product is Arabic-first

The interface is entirely Arabic, `<html lang="ar" dir="rtl">`. Any new user-facing string
must be Arabic, and layout must use logical properties (`ps-*`, `pe-*`, `text-start`) rather
than left/right, or it breaks under RTL.

Numbers are the exception: prices, specs and model numbers stay in Western digits inside
`.ltr-nums` (`direction: ltr; unicode-bidi: isolate`). Without that wrapper `4,699.00 ر.س`
renders with its parts reordered.

### A class Tailwind cannot emit is dropped in silence

`layout.tsx` carried `surface/95` on the sticky header for the life of the
file. `surface` is a Tailwind v4 `@utility` declared as a plain block, and such
a utility has **no opacity modifier** — so `surface/95` matched no rule, was
dropped at build time with no warning, and **the header painted no background
on any page**. It did not look absent: `backdrop-blur` still applies to a
transparent element, so scrolled content showed through it blurred, which reads
as a browser artefact rather than as a missing class.

Nothing here could have caught it. `tsc` does not read strings, `next lint` is
unusable (see above), and both suites are pure functions over the matcher. This
is the same shape as `5g` in `NOISE_TOKENS` and the rotted noon selectors: an
entry that is spelled plausibly and reaches nothing.

```bash
npm run build && npm run audit:classes   # in CI, after the build step
```

It diffs every class the components ask for against the CSS Tailwind actually
wrote, and exits non-zero on any that emits nothing — a bad modifier, or a
plain typo like `bg-brnad-700`. Two things it learned the hard way, both the
ways a checker like this reports noise and gets muted:

- **Scanning every string literal turns SVG path data into classes.**
  `d="M4 13v-1a8 8 0 0 1 16 0v1"` is eight "tokens". Only `const`/`let`/`var`
  initialisers are scanned outside `className`, because the declaration keyword
  is the one thing a JSX attribute cannot have.
- **`css.includes(".16")` matches `rgba(255,255,255,0.16)`.** A substring test
  cannot tell a class selector from the decimal point in a colour, so numeric
  tokens resolved against arbitrary numbers. The lookup is selector-boundary
  aware.

Verified in both directions: it names `surface/95` and `bg-brnad-700` when they
are injected, and reports clean when they are not.

### The product tile is per-brand, and its contrast was measured

`productImage()` seeds on the **brand**, not the product id. Seeding on the id
gave each product its own hue out of 360 at 68% saturation, so a twenty-row
results page rendered twenty unrelated saturated gradients — the loudest thing
on a page whose palette otherwise reserves colour for meaning, green being the
cheapest offer and nothing else. The noise also carried no information: two
iPhones sat under two unrelated colours while the one scannable fact, the
maker, was a single letter. The id now moves hue ±10° and the gradient head a
few points **within** the brand's family, so one brand reads as one family and
rows are still distinguishable.

**It is a pale tint with dark ink, and that direction was measured rather than
chosen.** White initials on a mid-tone fill bottom out at **2.07:1**, and the
failure is at yellow — HSL lightness and perceived lightness diverge most
there, so a hue-blind formula is legible for most of the wheel and mushy for
the rest. Inverted, the worst case over all 360 hues is **4.92:1**.

`TILE_BANDS` is exported from `format.ts` and `test:scrape` samples every
degree against it. Exported rather than re-typed in the test on purpose: the
check exists to fail when *those* numbers move, and a test holding its own copy
would keep passing while the tiles went illegible. Pinned by positive control —
lightening the ink to 55% reports `1.23:1 at hue 60`.

## Architecture

### Where prices come from

Two independent sources feed one UI, and keeping them separate is the point:

- **The catalogue** (`src/lib/data/*.ts` → `products.ts`) supplies *products* — names,
  specs, brands. Everything search operates on.
- **`src/lib/scrape/`** supplies *prices*, and only for products someone actually fetched.

`src/lib/data-source.ts` is the seam every page and route reads through — never
`products.ts` directly. It picks an implementation off `DATA_SOURCE`, memoises it, and wraps
every call in `cached()`. `scrape/cachedOffers.ts` layers real prices on at render time,
reading the price cache and **never** the network.

`affiliate.ts` and `data-source.ts` both `import "server-only"`; importing them from a client
component is a build error. Client components build outbound hrefs with `links.ts`
(`/go/<store>?q=&p=`) and the real URL is resolved during the redirect.

### Prices: real or absent (`src/lib/pricing.ts`)

**There are no generated prices.** This file used to synthesise four plausible offers by
hashing `product.id + storeId`, with guaranteed 10–30% spreads. All of it is gone: an
invented price is indistinguishable from a real one to a shopper and does not match what the
store charges when they click through.

A price is shown only if a store returned it. Otherwise the offer is `{ available: false }`
and the UI renders «لا يوجد سعر». Empty is honest; a number is not.

- `emptyOffers()` — one unavailable offer per store, the default for every product.
- `withOffers(product, offers?)` — the offers argument is where real prices enter.
  `bestOffer` and `maxSaving` are computed from real data only.
- `popularityRank()` — the one surviving hash, for stable ordering. Never for prices.

Fields a search page does not expose — shipping, delivery time, rating, review count — stay
at zero and the UI omits those rows. Filling them with plausible values is the same mistake
in a smaller font. `total` is the price alone, never price + invented shipping.

`basePrice` remains in the catalogue and drives the price *filter* facets. It is reference
metadata, never displayed as a store's price.

Two states that are easy to conflate: `available: false` means **"we have not fetched a
price"**, not "the store does not stock it". `inStock: false` («نفدت الكمية») is a real
scraped fact. Only in-stock offers win the cheapest badge.

### The two search rules (`src/lib/search.ts`)

The product's main promise; do not weaken casually.

1. **No mixing across families.** Every product is `family: "device" | "accessory"`. A query
   reaches accessories only when it contains an accessory word (`ACCESSORY_TERMS`). That is
   why "ايفون 16" returns phones, never cases. An accessory's `fits` list is deliberately
   **excluded from the index** except on accessory-intent queries.
2. **No mixing across categories.** On a phrase hit against a product name
   (`STRONG_MATCH_BONUS`), results are confined to the best match's category — "rtx 4070"
   returns graphics cards, not the laptops containing one. An explicit `?category=` filter
   **replaces** this restriction rather than stacking with it.

Matching is AND across tokens. Arabic variants are folded (`أ/إ/آ → ا`, `ة → ه`,
Arabic-Indic digits) and `SYNONYMS` bridges Arabic/English for spec words.

A gap in the catalogue does not surface as "no results" — it surfaces as plausible adjacent
matches. Check `src/lib/data/` before touching scoring.

After any change to scoring, families or synonyms:

| query | expected | checks |
| --- | --- | --- |
| `ايفون 16` / `iPhone 16` | 9 · device · smartphones | no iPhone 15, no cases, no chargers |
| `جراب ايفون` | 7 · accessory · accessories | accessory intent reaches `fits` |
| `شاحن` | 13 · accessory · accessories | |
| `rtx 4070` | 6 · device · components | no gaming laptops |
| `لابتوب العاب` | 26 · device · laptops | |
| `سماعة بلوتوث` | 59 · device · headphones **+ gaming** | `SYNONYMS` bridges بلوتوث→Bluetooth |

`new Set(items.map(i => i.product.family))` must **always** be size 1.

The last row is the case to understand before "fixing" it: the one-category rule fires only
on a phrase hit, and a generic query scores below it, so it legitimately spans headphones and
gaming headsets. Only *precise product* queries are confined to one category.

A regression hides here: if a token starts matching inside specs by substring, "ايفون 16"
grows from 9 to 11 rows because an iPhone 15's `A16 Bionic` contains "16". That is why specs
are kept out of `blob`.

### Catalogue layout

**681 products across 15 categories** in `src/lib/data/*.ts`, one file per category, one
product per line, built with `device()` / `accessory()` and aggregated by `products.ts` (the
only file the rest of the app imports). Each product has a broad `category` **and** a
fine-grained Arabic `type` ("لابتوب ألعاب" vs "لابتوب خفيف") — the type is what the badge
shows.

The count is **15**, and getting it wrong costs a third of a coverage plan: `keyboards`,
`mice` and `accessories` are separate categories from `gaming`, and `components` is separate
from `storage`. A full four-store sweep at three products each is 15 × 3 × 4 = **180**
requests, not 144. `npm run audit:coverage` prints the live list rather than a remembered
one — read it before planning a spend.

```bash
grep -h "^  \(device\|accessory\)(" src/lib/data/*.ts | wc -l
```

Adding a category needs three edits: the `Category` union in `types.ts`, an entry in
`CATEGORY_LABELS` (exhaustive `Record`, so `tsc` catches a miss), and the products. Give
every product Arabic keywords alongside English ones.

Two conventions that matter more than they look:

- **Accessory names should not embed the device model.** Prefer "Apple Silicone Case with
  MagSafe" + `fits: ["iPhone 16 Pro"]`. The family rule already suppresses accessories on
  device queries; this keeps the no-device-matched fallback path from surfacing cases.
- **`FITS_ALIASES` maps English `fits` entries to Arabic** (iphone → ايفون), which is what
  makes "شاحن ايفون" work. A new accessory targeting a device family absent from that map is
  unreachable in Arabic.

### Routing and caching

`/` is search, `/results/[query]` the results page (filters ride on
`?category=&brands=&min=&max=&page=`), `/search?q=` a 308 kept for old links. Filters are
plain server-rendered `<Link>`s — no client JS beyond the debounced search bar.

`lib/cache.ts` is an in-process TTL `Map` (`SEARCH_CACHE_TTL_SECONDS`, default 300s, capped
at 500 entries). On serverless it is per-instance — swap for Redis before relying on it.
`writePrice()` clears it, so a freshly fetched price appears in listings immediately instead
of after the TTL.

The **price** cache is pluggable (`scrape/cacheAdapter.ts`): `MemoryAdapter` by default,
`RedisAdapter` (Upstash REST) when `CACHE_BACKEND=redis`. Two rules govern everything there:

- **The render path issues exactly one `MGET` per page.** `cachedOffersForMany()` collects
  every (store × product) key the page needs and reads them in one round trip — verified by
  `priceCacheStats().commands`, which a results page moves by exactly 1. It used to call a
  synchronous L1-only `peekPrice`, which was free precisely because it found nothing: on
  Vercel almost every request is a fresh process, so L1 was empty and **35 of 36 price cells
  rendered blank while Redis held all of them**. `peekPrice` still exists for callers where a
  miss is genuinely fine. Never reintroduce a per-product cache read — 80 sequential round
  trips is ~23s.
- **Redis failures fail open.** Any error latches the adapter into degraded mode for the
  process: it logs once and serves L1 from then on. A cache outage costs latency, not
  availability.

Single-flight is two-tier — the in-process promise map first (free, and it hands every
caller the same object), then `SET NX PX` for cross-instance. Losers poll the cache key and
fall through to their own fetch if the winner dies. A duplicated fetch beats a hung request.

## Live price fetching (`src/lib/scrape/`)

A complete pipeline that is **off by default, per store**, and stays that way until someone
with authority to accept the ToS risk turns it on. The code does not decide this;
`SCRAPE_AMAZON=1` and friends do.

```
storeSelectors.ts  per-store config: URLs, selectors, JSON extractors, opt-in flag, pacing
priceFetcher.ts    orchestrates the gates, matches candidates, never throws
tokenVariants.ts   Arabic↔English matching vocabulary and the model/capacity/spec rules
robots.ts          robots.txt fetch + longest-match rules; browser headers; user-agent
rateLimiter.ts     per-store request pacing + graduated back-off
priceCache.ts      6h TTL, keeps stale entries readable as a fallback
cachedOffers.ts    cache → StoreOffer[] for server rendering (never fetches)
globalStore.ts     process-wide singletons (see below — this one is load-bearing)
parsePrice.ts      price text → number (Arabic digits, comma/dot separators)
noonExtract.ts     noon: ld+json names joined to DOM prices by SKU
jarirExtract.ts    jarir: product-page JSON (the only place it publishes discounts)
embeddedJson.ts    generic __NEXT_DATA__ walker
refreshJob.ts      background refresh, started by src/instrumentation.ts
```

### The gates

Five checks run before any store is contacted, each because skipping it caused a real
problem:

1. `isStoreScrapingEnabled()` — the human opt-in.
2. `isBackingOff()` — a store that just failed twice is left alone.
3. Fresh cache — the cheapest request is the one you don't make.
4. `canFetch()` — the store's own robots.txt. **Fails closed.** `RobotsDecision.unknown`
   distinguishes "couldn't read it" from "it said no" — both block, only one is worth
   retrying. Policies are keyed by **origin**, not store, because a store's search can live
   on another host (Jarir's is `ac.cnstrc.com`).
5. `schedule()` — the pacing queue, honouring `Crawl-delay` when it exceeds ours.

A **known SKU skips all matching**: the fetcher calls the product page directly, so every
search-path failure mode becomes structurally impossible. See `src/lib/data/store-skus.ts`;
`discover:skus` fills it automatically. Hand-entered SKUs always beat discovered ones.

### What each store actually needs

| store | how it works |
| --- | --- |
| **amazon** | HTML search via the `/-/en/` prefix for English titles. Throttles after ~10 quick requests. |
| **jarir** | **JSON API** (`ac.cnstrc.com`), not the storefront — its HTML is a 5 MB Vue shell with an empty `<div id="listingContent">`. 14 KB in ~340ms, clean English names, real SKUs. |
| **noon** | HTML: names/SKUs from `ld+json`, prices from the DOM, joined on the SKU in the href. |
| **extra** | **JSON API** (`search.unbxd.io`), and unlike Jarir this is not a preference — its storefront search is robots-disallowed outright. 50 rows, 37 KB, ~350ms. |
| **aliexpress** | HTML, but every class name is build-hashed, so the price comes from `findPriceByShape()`. **Reached only through the background lane** — see below. |

### eXtra's storefront search is closed; its search vendor is not

`www.extra.com/robots.txt` disallows the search path under every locale prefix
**and `/*?*` — every URL carrying a query string.** There is no path-based
search, so no storefront search URL can pass `canFetch()`, ever. The CSS
selectors in the `extra` config are dead by construction rather than merely
rotted, and the store would show nothing at all on the HTML path.

What makes it work is the same arrangement as Jarir's: the storefront's own
frontend calls a vendor host directly with the key published in the page
(`"searchUrl":"//search.unbxd.io/","siteKey":…,"apiKey":…`), and the robots gate
is keyed by **origin**, so it asks `search.unbxd.io` — whose `/robots.txt` is a
404, i.e. no restrictions. Product pages are allowed on the storefront too
(`/en-sa/…/p/<code>`, no query string), and `/en-sa/p/<code>` alone 301s to the
canonical slug, which is why `extractId` stores the bare numeric code.

Three things about the payload, each of which fails silently:

- **`fields` is not an optimisation.** The default `fields=*` returns ~3 KB
  *per row*, most of it a stock array with one entry per Saudi city — 131 KB for
  five rows. Restricted to seven fields it is 37 KB for fifty.
- **`wasPrice` is on every row and equals `price` when nothing is discounted.**
  It is not a discount signal by itself. Passed through unchanged because the
  offer builder already keeps it only when `> price`; that rule stays in one
  place.
- **`available` is the string `"true"`/`"false"`**, so a truthiness test marks an
  out-of-stock row in stock. The per-city `inStock` field is deliberately not
  requested — we have no shopper location to read it against.

Names come back clean and English (`Apple iPhone 16, 5G, 6.1 inch ,128GB,
Black`), so `identityPrefix()` cuts at the first comma onto exactly the model
line, and the guards behave: a `Galaxy S25 128GB` query correctly passes over
eXtra's cheaper `Galaxy S25 FE` rows.

**Measured on the first three live probes, one of three cells is wrong**, and
both halves are pre-existing matcher behaviour rather than anything in this
store's wiring:

- `HyperX Cloud III Wireless Headset` took a **bundle** — `HyperX Cloud III
  Wired Gaming Headset and Pulsefire Fuse Wireless Gaming Mouse` at 399 — over
  the real thing. `wireless` is in `NOISE_TOKENS` (the `Wi-Fi` calibration), so
  Wired is not a conflict, and the title has no comma before `and`, so the mouse
  is inside the identity prefix.
- The genuine `HYPERX Cloud III Wireless Gaming Headset` at **174** (store's own
  was-price 579) was rejected by the headphones floor at 0.268× of a 649
  reference. That is the floor doing what it is calibrated to do, and it is the
  cheaper error, but it means eXtra's clearance prices are the class most likely
  to go missing. Neither is worth a rule change without the real-cell
  measurement CLAUDE.md asks for.

`FETCH_MAX_HOSTS` stays at 4 with five stores configured: three are enabled
today, and the fifth waiting a host slot is the conservative failure. Raising it
to 5 is a ban-risk decision, not a fix.

### AliExpress runs in a background lane (`aliexpressLane.ts`)

AliExpress answers a normal cadence with Alibaba's `_____tmd_____/punish`
interstitial: 200 OK, 2.4 KB, a redirect script to a captcha. Two probes 106s
apart settled which kind of block that is — the first was punished, the second,
**same user-agent, same IP, same code path**, returned a 574 KB page with 12
parsed rows. It is rate-based, so the answer is to ask far less often. It is not
to look like someone else; varying the UA or the source IP is evasion.

The consequence is that an AliExpress price cannot be fetched while a shopper
waits, so `routeStorePrice` hands the store to the lane **before any gate runs**:
the render path registers demand and returns the cache, and the lane fetches on
its own clock, writing through so the value lands on the shopper's next view.

**The lane is the only path to AliExpress.** With `ALIEXPRESS_LANE_ENABLED`
unset the store is never contacted at all and its card reads «غير متوفر حالياً» —
`SCRAPE_ALIEXPRESS=1` alone no longer fetches anything, which is the first thing
to check if you expected a request and saw none. Enabled, a product with no
cached price shows «جاري التحقق من علي إكسبريس».

| knob | default | |
| --- | --- | --- |
| `ALIEXPRESS_LANE_ENABLED` | off | ships dormant |
| `ALIEXPRESS_LANE_INTERVAL_MS` | 120000 | ±40% jitter, so the pattern is not periodic |
| `ALIEXPRESS_LANE_MAX_QUEUE` | 50 | least-wanted evicted; unrequested >24h dropped |
| `ALIEXPRESS_CACHE_TTL_SECONDS` | 86400 | 24h, not 12h — each fetch is expensive in risk |
| `ALIEXPRESS_BLOCK_COOLDOWN_MS` | 3600000 | doubles to a 24h ceiling; 3 blocks latch the lane off |

Isolation from the other three is structural, not a promise: no global host slot
(`schedule(..., { takesHostSlot: false })`), excluded from the load-shed count
(`inFlightCount("aliexpress")`), and no share of the 20s lookup budget because a
lane fetch passes no deadline. `npm run test:lane` asserts all of it against a
local server, and prints the timing tables that show Amazon unaffected at
`FETCH_MAX_HOSTS=1` — the setting where a stolen slot would be visible.

**The lane bypasses the generic circuit breaker on purpose.** They are two
stand-down mechanisms for the same store and the breaker is the shorter one, so
in series it intercepted the *third* punish page: the ladder could never reach
its 24h ceiling or latch off, and worse, a breaker-suppressed attempt looked like
a clean round trip and **reset the block count**. Only `source === "live"` resets
the ladder now. A `backoff` result moves it in neither direction.

**Prefer a JSON API wherever one exists** — stable field names, a few KB instead of
megabytes, and far gentler on the store.

**Amazon is fetched in English** because matching is a text problem and the catalogue names
products in English. That removes the hand-maintained transliteration layer (برو, ماكس, تاف)
from the critical path; it remains as a fallback and for the other stores. The English layout
needs different selectors — `<h2>` holds only the brand ("ASUS") and the title sits in
`a.s-line-clamp-4` beside it.

**Jarir's `externalId` is the URL slug, not the numeric SKU.** Products live at
`/apple-iphone-16-smartphones-642516.html`; `/642516.html` is not a page.

**noon drops self-identifying bot user-agents.** It hangs rather than returning 403, which
looks exactly like a broken network. Whether to identify honestly (and lose noon) or blend in
is a policy choice, so it lives in `SCRAPER_USER_AGENT` rather than in code — the same
user-agent is now used for robots.txt and page fetches, because sending different identities
per path hid this for hours.

**…and it hid it a second time, in `try:store` itself.** The diagnostic was still sending
`userAgent()` plus three hand-picked headers while the app sent `browserHeaders()`. noon
timed out for the tool and answered the app in ~540 ms, so noon was recorded in
`storeSelectors.ts` as "UNREACHABLE — IPv6-only, connection times out, robots.txt cannot be
read" and two investigations were spent on a network fault that did not exist. `try:store`
now sends exactly what `priceFetcher.ts` sends. **A diagnostic that does not reproduce the
app's request measures the diagnostic.** If a store looks dead, confirm the tool and the app
agree before recording a cause.

Two related traps in the same tool, both fixed: it judged "no items" by
`config.selectors.item` even for stores whose real path is `extractFromHtml` (noon), and
`parseSearchHtml` still ignores `extractFromHtml` entirely — so the CSS selectors are only
ever a fallback, and for noon they had rotted to matching nothing at all.

**noon's markup moved, which is what actually emptied its prices.** `_productPrice` no
longer appears anywhere in a 465 KB response; the current price is `_amount` inside
`_sellingPrice`, scoped by `data-qa="plp-product-box-price"`, and the struck original moved
from `_preReductionPrice` to `_oldPrice` / `_preReductionRow`. Prefer the `data-qa`
attributes over any class name — they have now outlived two renames of the hashed classes.

### Matching: cheapest valid row, guarded

Both the HTML and JSON paths collect **every** valid match and return the cheapest in-stock
one. A store lists each colour and seller separately — one noon search returned 3122.85 /
3138.80 / 3206.80 / 3216.50 for the same phone, and taking the first quoted the most
expensive while the shopper could see the cheapest on that page.

Cheapest-selection is only safe because of the guards below. Each was added after a wrong
price reached the UI, and every one produces the same symptom when it over-fires: an empty
cell.

- **Family** — a query with no accessory word must not match a listing that has one.
- **Compatibility** (`looksLikeCompatibilityItem`) — catches accessories that never name
  their type: `شاشة خصوصية … لجهاز ماك بوك اير`, a SAR 135 privacy filter answering a laptop
  query. The tell is being *for* a device (لجهاز ×99, متوافق ×126 on one page). Only the
  first 10 tokens are examined; device descriptions mention compatibility much later.
- **Model qualifiers** — a Pro Max listing must not answer a "Pro" query.
- **Model suffixes** (`modelSuffixes`) — `iPhone 16e` is not `iPhone 16`. Tokenisation splits
  `16e` into `16` + `e` and drops single letters, so the cheaper 16e satisfied every token.
  Checked in both directions.
- **Model numbers** — a *contradicting* number in the identity disqualifies. Jarir writes
  "Apple iPhone 15, …, Apple A16", where the **chip** donates a "16".
- **Condition** — `(Renewed)` / «مجدد» anywhere in the title. Checked against the whole
  string, unlike accessory words, because it never appears innocently.
- **Brand** — soft: a missing brand is tolerated (listings drop it), a *conflicting* one is
  not.
- **CPU family** — Ryzen and Intel are alternatives, not variants, so the component check
  cannot see the conflict between them.
- **Capacity and components** — see below.

**Specs are conflict checks, never requirements.** `ASUS TUF Gaming A15 Ryzen 7 RTX 4060
16GB` is nine tokens; stores print the model line and leave the silicon to bullet points.
Requiring all nine meant *no gaming laptop ever matched*. Capacities and components only
reject on a **stated conflict** — an RTX 4070 listing must never answer an RTX 4060 query.

Capacity gets a second pass: exact configuration first, then the same model in a different
one, flagged `exactVariant: false` and labelled «نسخة مختلفة عن المطلوبة». Without it a
256GB MacBook Air got no price at all because the store's page listed the 512GB.

A listing offering **slash-joined capacities** ("128GB/256GB/512GB") cannot tie its price to
one of them, so it is rejected on the exact pass and accepted only as a labelled fallback.
Having two capacities is *not* the signal — that is RAM plus storage.

`identityPrefix()` cuts a title at the first `:` `,` `،` `؛` `-` (or 20 tokens) so exclusion
rules judge the product, not its marketing copy — a description legitimately contains
"بطارية" (an accessory word) and "برو موشن" (a qualifier).

Two calibrations that were wrong in *both* directions and are easy to re-break:

- Requiring model numbers *inside* the identity over-corrected: Jarir's `Apple MacBook Air
  Laptop, Apple Intelligence, 13.6", M4, …` puts every real detail after the first comma. The
  signal is contradiction, not absence.
- The identity token budget is 20, not 12: a run-on Arabic title puts the chip past the
  twelfth word.

### Two guards that title text cannot provide

Both were added after a wrong price shipped, and both exist because **the title was a
perfect match**. No amount of vocabulary tuning reaches either case.

**Product line is a hard conflict** (`PRODUCT_LINES` in `tokenVariants.ts`). Querying
`Apple MacBook Air 13" M3 8GB 256GB` against Amazon's `Apple iPad Air 13-inch with M3 chip`
scored **0.75** — the two names share "Apple", "Air", "13" and "M3", and `macbook` was one
missing token of four. A tablet answered a laptop query at 4,724.20 SAR and was labelled
«نسخة مختلفة عن المطلوبة», which claims a relationship that does not exist. Lowering
`SEARCH_MIN_SCORE` to reject it would reject half the real laptops too. The line word is
the only token carrying the distinction, so it rejects outright, on **both** capacity
passes — that is also what makes the «نسخة مختلفة» label safe: it can now only be reached
by a listing of the same line and category.

Samsung's `tab` is in `MODEL_QUALIFIERS` instead, because there the signal is an *absence*
("Galaxy S10" is a phone precisely because it does not say Tab) and the qualifier rules
already check both directions. `book` was tried there and reverted: Arabic writes MacBook
as two words (`ماك بوك`), so `بوك` is a standalone token and every Arabic MacBook listing
started carrying an unrequested qualifier — six tests went red.

**Price sanity is a hard floor** (`PRICE_SANITY_FLOOR_RATIO`, default 0.25). AliExpress
answered the same laptop query with an **8.58 SAR** parts listing —
`كمبيوتر محمول A2681 A2941 A3113 A3114 A3240 …`, a run of Apple case model numbers — which
scored a **perfect 1.00** and took the «السعر الأرخص» badge. It names no accessory type, so
the family guard passes; no rival brand; no conflicting capacity; and
`looksLikeCompatibilityItem`'s markers (`لجهاز`, `متوافق`) are absent because it uses the
bare `لـ` prefix. Price is the one signal that generalises — 8.58 / 3,999 is 0.002 — and at
0.25 a 60%-off sale (0.40) still passes comfortably. Evaluated **after** discount
resolution, against the price the shopper pays.

The floor needs a reference price, which only the `?p=` path has (`basePrice`, forwarded by
`/api/prices`; never displayed). So `selectBest` carries a second, reference-free guard:
within the top score tier, a row below `0.25 ×` the **tier's own median** is dropped, given
three or more rows. Cheapest-within-tier was only ever safe while the score separated
accessories from devices, and a title that repeats the device name verbatim defeats that.
**Never reintroduce a bare `reduce` on price**, and note the two guards cover different
gaps: with one candidate row and no reference price, neither fires. The UI always sends
`?p=`, so that gap is API-only.

### One agreeing number is not agreement

`model-number` asks whether **any** query number appears in the listing's
identity, and a product name almost always states more than one. That is the
whole defect: `Apple Watch Series 11 46mm` against `Apple Watch Series 10 46mm
GPS` agrees on the **case size** — identical across every generation Apple has
shipped — so the 11-vs-10 contradiction never got a vote and the older, cheaper
watch answered a query for the newer one.

The iPhone pair was caught all along only by luck. There the generation is the
query's *only* number (`256GB` is a capacity, stripped before the rule runs), so
"any number agrees" and "the right number agrees" were the same test. Nothing
about the rule was ever strict; the iPhone name just never gave it a second
number to be lenient with.

`numberSlots()` in `tokenVariants.ts` keys each number by **the word it
qualifies** — `Series 11` → `series:11`, `Watch8` → `watch:8`, `WH-1000XM5` →
`wh:1000` + `xm:5` — and the `generation` rule compares slots, so an agreement
in one cannot excuse a conflict in another. Across the catalogue it caught 20
pairs nobody had reported: `WH-1000XM5` ← `XM4`, `XPS 14` ← `XPS 13`, `Reno13
Pro` ← `Reno12 Pro`, `LG C4 65"` ← `55"`, `EOS R50` ← `R100`, `RM850x` ←
`RM1000e`.

Three kinds of number stay out of the slots, each because it is not a
generation: capacities (a different configuration is the relaxed pass's
business), components (`RTX 4060` and `M4` have their own rule), and model
years.

**What qualifies a number is decided in three steps, in this order**, and the
order is the whole rule:

1. **A unit that follows it.** `46mm` is a case size and `144 Hz` is a refresh
   rate — both are named by the word *after* them. Keying on the word before
   failed in opposite directions at once: `Series 10 46mm` left the case size
   unslotted so a 42mm answered a 46mm query, while `4K OLED, 144 Hz` invented
   an `oled:144` slot that collided with a `4K OLED` query's `oled:4` and
   rejected a Samsung S90D against its own listing. `SLOT_UNITS` is a short
   list, deliberately **not** `NUMERIC_UNITS`: the latter contains a bare `m`,
   and Jarir's `MacBook Air Laptop, …, 13.6", M4` then yielded `m:6` and
   emptied four MacBooks.
2. **The word after it, when the word before is another number.** This replaces
   the old "skip it entirely", which exempted every screen size and CPU model
   number from comparison — `Surface Laptop 7 15"` ← `13.8"`, `Ryzen 7 9800X3D`
   ← `7800X3D`.
3. **The word before it** — the ordinary `Series 10`, `iPhone 16` case.

A CPU's own model number is *not* left to the slots. `Ryzen 7 9800X3D` keys
`9800` under the `X` that follows it, and `X3D` then donates a `3` to the same
slot, so `{9800,3}` and `{7800,3}` agree on the 3 — "one agreeing number is not
agreement", one level down. `extractComponents` emits `ryzenmodel9800` instead,
where the comparison is within one family and a difference rejects outright.

A chip-shaped number gets a **slot** (`a:16`), not an exemption — see below.

**Absence is still silence.** A slot the listing does not state never rejects —
the same calibration `model-number` learned the hard way, when requiring numbers
*inside* the identity emptied all 12 iPad mini rows.

**A slot key is only bilingual if the word it keys is.** Keys canonicalise
through `tokenVariants`, so `ايفون 16` and `iPhone 16` share a slot — but only
because `iphone → ايفون` is in the table. `سيريز` was **not**, and the first cut
of this rule passed every English test while «ابل واتش سيريز 10» went on
answering a Series 11 query, in the one language amazon.sa actually serves.
`series` is in `TRANSLITERATIONS` now; Huawei's `GT` still is not, because
`جي تي` is two tokens and the key is one. A missing pair costs a rejection that
should have fired, never a wrong one — but the English tests will not tell you,
so add the Arabic case alongside.

### The `5` of a 5G was agreeing with everything

`NOISE_TOKENS` has listed `5g` and `4g` since it was written, and **the entry
never once matched**: `tokenizeForMatch` splits every digit/letter run, so what
reaches the rules is `5` + `g` and the literal key is unreachable — the same
dead-vocabulary shape recorded for `i5` in `intelCoreIndex`.

Unreachable would have been harmless. *Agreeing* was not. `model-number` rejects
only when **no** query number appears in the listing, so between two phones that
both say 5G the stray `5` always agreed and the generations were never compared:
`OnePlus 12 5G 256GB` took its price from `OnePlus Nord 4 5G 256GB`, 1,699 SAR
answering a 3,199 one. The slot rule could not catch it either — `oneplus:12`
against `nord:4` share no key, and absence is silence. 24 catalogue phones carry
a 5G, so the rule was neutered across most of the category, not on one product.

`networkTokenIndexes()` sets those two tokens aside the way
`capacityTokenIndexes` does, on **both** sides of every comparison — filter the
two sides differently and a product stops matching itself, which is the lesson
the `Galaxy A16` cells cost. Single digits only, so `Ryzen 5 5600G` keeps its
chip for the component rule.

### A screen size only counts if both sides spell it the same way

The catalogue writes `Hisense 43" 4K A6N`; noon writes `Hisense 50 Inch …`.
`normalize()` erases the quote, so the two produced **different slot keys** —
`hisense:43` against `inch:50` — and absence is silence, so the sizes never
met. A 50-inch television answered a 43-inch query, and the same held for the
**85 catalogue products** that state a size this way: every TV, monitor, laptop
and tablet.

`spellOutInches()` rescues the mark on the matcher's path, exactly as
`spellOutPlus()` rescues the `+`. The slot key canonicalises through
`tokenVariants`, and `inch: ["بوصه", "انش"]` was already there, so «50 بوصة»
lands in the same slot as `50 Inch` — bilingual by construction rather than by
a second table.

**A screen size is its integer inches.** The fraction is dropped deliberately:
Jarir writes the MacBook as `13.6"`, which tokenises to `13` + `6`, and reading
that `6` as the size is the trap that emptied four MacBooks. Truncating makes
both sides say `inch:13` while 43 against 50 still conflicts. `inch` itself is
in `NOISE_TOKENS` — the *word* must not become a required token, because a
store is free to write `43 A6N` with no unit at all; `numberSlots` reads raw
tokens, so the conflict survives.

**The corpus cannot see any of this.** It prints both sides from the same name,
so the two spellings never differ and the diff was HARMFUL=0, HELPFUL=0,
CHURN=0 — a change worth five wrong rows on one real noon page, completely
invisible. This is the clearest example yet of why the real cells are the
headline.

### A watch names its own body, and the word for it is an accessory word

`Apple Watch Series 10 46mm Jet Black **Aluminium Case** with Black Sport Band`
is the watch. `case` is in `ACCESSORY_TERMS`, so `accessory-word` rejected it —
and Apple, Samsung, Honor and Huawei all title a watch that way, so **all 36
catalogue wearables were rejected against their own listings**. Measured on a
live amazon.sa page for `Apple Watch Series 11 46mm GPS`: 48 rows, **0
accepted**, the genuine 1,579 SAR row among the ones thrown away.

Jarir hid it. It writes `…46 Smartwatch**,** GPS, Jet Black Aluminum Case`, and
`identityPrefix` cuts at the first comma, so the material never entered the
identity there — the category had a price on the one store that could not show
the defect, and none on the two that could.

The signal is the **material one position before the accessory word**
(`BODY_MATERIALS` in `priceFetcher.ts`), the same one-position shape as
`isBrandPhrase`. A genuine accessory names its own construction — `armor`,
`rugged`, `silicone`, `tempered` — never what the *device* is milled from. On
that same live page, all 30 accessory rows still reject: `Rugged Armor Pro 2 …
Case with Band Strap`, `Case with Screen Protector for Apple Watch Series
11/10`, `3 Pack PC Case Screen Protector`. The backstop for the one shape that
is genuinely both — a milled aluminium case sold *for* a watch — is
`looksLikeCompatibilityItem`, which reads the `for` against the query tokens.

**It exposed a conflation that `accessory-word` had been covering by accident.**
`Xiaomi Watch S4 46mm` now accepts amazon's `Watch Series 11 GPS 46mm
Smartwatch with Jet Black Aluminium Case` at 0.80 — amazon states the brand in
a separate field, `s4` tokenises to `s` + `4`, and `watch` is not in
`CATEGORY_NOUNS`, so the row's only missing discriminating token is the `4` and
`no-identity` needs *all* of them missing. Four wrong rows on that page, against
twenty wrong rows removed elsewhere. Accidental cover is not cover — the same
lesson `price-sanity` learned when it was doing identity's job for the Galaxy
A36 — but the fix is not free and is recorded under **Knowingly unfixed**.

### The unit the store dropped, and the noun left standing in its place

Jarir writes `Apple Watch Series 11 **46 Smartwatch**, GPS, …`. The catalogue
writes `Apple Watch Series 11 46mm GPS`. One side keyed `mm:46`, the other
`smartwatch:46` — two slots that can never meet, and absence is silence, so
**nothing compared the case sizes at all**. On the live Jarir page: all 20 rows
of the 46mm watch were accepted for a **42mm** query, at 1,929 SAR against a
product that sells for 1,799.

`SIZE_NOUNS` in `tokenVariants.ts` maps the noun to the unit it is standing in
for, so both sides key `mm`. It ships with one entry, and the constraint on
adding a second is the whole rule: **only a noun that can never be followed by a
generation**. `smartwatch` qualifies — every generation the catalogue stocks is
written *before* it (`Watch Series 11`, `Galaxy Watch8`). Bare `watch` does
**not**: `Galaxy Watch 8` puts a generation exactly where `46 Smartwatch` puts a
size, and mapping it would compare an 8 against a 44 and empty the category from
the other side. Both directions are pinned in `test-scrape.ts`.

This shipped in the same commit as the material rule above, and had to. Fixing
`accessory-word` alone admits the amazon and noon watch listings, where the size
is the only difference between two SKUs 200 SAR apart — a wrong-size price is
what you get for fixing the empty cell on its own.

No Arabic entry, and that is a real gap rather than an oversight: «ساعة ذكية» is
two tokens against a one-token key, the same limitation `vocab-exemptions.tsv`
records for «جي تي». An Arabic title writing «46 ملم» is unaffected; it has its
unit.

### A letter that is really half a brand name

Jarir sells the wheel as `Logitech **G** Driving Force G29 Racing Wheel`.
`standaloneLetters` read that lone `g` as a model designator the query never
asked for — the catalogue spells the model `G29`, fused, so it carries no
standalone letter of its own and *any* letter the store prints is extra. A real
product at 1,099 SAR, reported as «لم يُعثر على المنتج».

**628 of 657 catalogue names have no standalone letter**, so this rejected
against every store that prints a lettered sub-brand, not one product. A
standalone letter is now ignored when the word immediately before it is a brand
token — the `isBrandPhrase` shape, one position wide. `Xbox Series X`,
`Cloud III S` and `Iskur V2 X` all keep their letters, and all three are pinned.

A deliberate audit of all 108 brands found only three whose own name contains a
lone letter or a qualifier: `8BitDo`, `G.SKILL` and `Western Digital`. None is
reachable — `digital` would be a model qualifier, but every WD catalogue name
is written `WD Blue SN580`, so the brand word never enters a query.

### Roman numerals are a generation

One live amazon.sa page answered `Sony Alpha a7 IV Body` with **four** separate
`Alpha a7 III` rows. `iii` is an ordinary token: its absence cost 0.20 of
coverage and no rule called it a conflict. `modelSuffixes` needs digits,
`numberSlots` needs digits, and the head-slot rule only reaches pairs whose head
the catalogue derives — `cloud:iii` works, `a7:iv` does not.

`romanGenerations()` compares `ii`/`iii`/`iv`/`vi`… as a conflict field. Fires
only when the **query** states one, so a store spelling the generation as a
digit, or omitting it, stays silent. **Multi-character numerals only**: `i`, `v`
and `x` alone are designators far more often than numbers (`Xbox Series X`,
`Iskur V2 X`, `Core i5`) and `standaloneLetters` owns those.

Nothing here is language-specific, and that is the point — a numeral is Latin in
an Arabic title too, so this needed no vocabulary entry. An Arabic listing
writing «مارك 4» states no numeral and is silent, which is the correct outcome
rather than a fifth patch to `TRANSLITERATIONS`.

### The third candidate cap, and the one that must stay

Jarir's search asked for `num_results_per_page=**12**`, the same shape as noon's
hard-coded 16. `HyperX Cloud III Wireless Headset` returned 12 rows, all of them
other HyperX models, and the cell read as "Jarir does not carry it". At 50 rows
Jarir returns **13**, and row 13 is the product at 399 SAR. It sat one row past
the window. The wired Cloud III at 349 is row 3, so the connectivity rule is
what keeps the cheaper wrong row from winning now that the window is wide
enough.

**Amazon's `items.slice(0, 12)` is the third instance and it stays.** Measured
on a 48-row capture: the cap currently hides exactly one accepted row, and that
row is `Alpha a7R IV` — a *wrong* match at 1.00. Raising it would import a wrong
price. The cap is compensating for a real hole: `modelSuffixes` needs a word
boundary before the digits, so it fires on `7R` and never on `a7R`. Fix the hole
first; the cap is safe to raise after.

### Price sanity has no reference on the raw `?q=` path

`explainPriceSanity` needs `basePrice`, which only the `?p=` path supplies. That
gap is **API-only**: `PriceSection.tsx` builds every request as
`{ p: product.id, stream: "1" }`, so no user-reachable path omits it. It matters
because price sanity is what stops the newly-admitted `Logitech G Driving Force
G29 **Shifter**` at 249 SAR — 0.166× the reference — from taking the badge from
the real 1,099 wheel. The accessory word that would also catch it sits after the
first comma, outside the identity prefix.

### A qualifier that is really half a brand name

OnePlus is «ون بلس» in Arabic. Two tokens, and the second **is** `plus`, so
every Arabic OnePlus listing read as a Plus variant nobody asked for and was
rejected — including the phone's own title. `isBrandPhrase` suppresses it, the
same shape as `isChipSuffix`: a word that is a genuine qualifier everywhere
except right there.

The corpus is generated from English catalogue names, where `OnePlus` is one
token, so it was green on all of it. This was found by writing the Arabic half
of a test for something else — which is the third time this file has had to
record it: **write the Arabic assertion first.**

### A model name that looks like Apple silicon

`Samsung Galaxy A16 128GB` could not match **itself**, and nor could `Galaxy
A06`, `OPPO A60`, `TUF Gaming A15` or the three `Tab A9`s — seven products with
no price at all, which is the visible half of the defect list.

The cause is not the `a` in `CHIP_PREFIXES` and not the brand. It is that
`model-number` **read its two sides through different filters**: the query side
dropped capacities and kept chip-shaped numbers, the listing side dropped
chip-shaped numbers and kept capacities. Hand the same string to both and they
disagree by construction — `Samsung Galaxy A16 128GB` yields `[16]` as a query
and `[128]` as a listing, so agreement was arithmetically impossible.

Brand is available at that point (`BRAND_TOKENS`, a few lines below) and
gating on it would have been the wrong fix twice over: the bug is not
brand-specific — `A16` is read as silicon whoever made it — and the guard would
have depended on a token real listings routinely drop, which is exactly why
brand matching is soft here. The asymmetry only *cancels out* where the
generation is not chip-shaped (`iPhone 16` keeps its 16 on both sides because
`iphone` precedes it), which is why it stayed invisible on every product the
rule was written for.

So the listing side excludes capacities too, and the two sides are now filtered
identically. That alone would trade an empty cell for a wrong price — with
`model-number` silent on both, `Galaxy A16` accepted `Galaxy A06` at equal
capacity — so `numberSlots` stopped exempting chip-shaped numbers and started
**slotting** them: `a:16` against `a:06` is an ordinary conflict.

That is what makes it safe for Apple. The catalogue keeps silicon in
`specs.cpu`, never in `name`, so an Apple *query* carries no `a` slot and a
listing's `(A17 Pro)` finds nothing to contradict. `M3`/`M4` never reach the
slots at all — `COMPONENT_MARKERS` claims them first. **Do not put a chip into a
product's `name`**; that is the one edit that would turn this back into a
rejection.

Free with the symmetry: seven sibling conflations the corpus had been reporting
all along — `Galaxy A56` ← `A55`, `A36`/`A35` ← `A26`, `Sony a6700` ← `a7 IV`,
`HP Victus 16` ← `Pavilion Aero 13`.

**`isChipSuffix` had the same English-only hole `numberSlots` did.**
`CHIP_SUFFIXES` was a literal `{pro, max}`, so amazon.sa's `A17 برو` had its
`برو` read as an unrequested Pro qualifier and rejected all 12 iPad mini rows
again — in Arabic only, while every English test passed. It is built through
`tokenVariants` now, like `MODEL_QUALIFIERS` and `BRAND_TOKENS`. Second time in
two fixes that an English-only vocabulary shipped green: **write the Arabic
assertion first.**

### `S25+` and `S25` normalise to the same string

`normalize()` maps every non-alphanumeric run to a space. That is right for the
punctuation stores scatter through titles and catastrophic for the one mark that
names a model: `Samsung Galaxy S25+ 256GB` and `Samsung Galaxy S25 256GB` reduce
to identical text, both rows score **1.00**, and cheapest-within-tier hands the
S25+ query a phone ~800 SAR cheaper that the shopper did not ask for.
`MODEL_QUALIFIERS` has known `plus` since it was written — it simply never saw a
token. Five catalogue products shipped this way (`S25+`, `S24+`, `Tab S10+`,
`Tab A9+`, `Tab S9 FE+`).

Fixing `normalize()` is not an option: it is the site search's tokeniser too, and
a bare `+` there changes what every query matches. `spellOutPlus()` runs on the
matcher's path only, and is narrow in two directions on purpose:

- the run before `+` must **start with a letter** — `S25+`, `A9+`, `FE+`, `Pro+`
  qualify; `Dimensity 9400+` and `PCIe 4.0+` do not, and those appear in real
  titles for products with no Plus variant at all;
- nothing alphanumeric may follow, so `48MP + 48MP` and `Laptop + Mouse` keep the
  `+` as the separator it is.

Both traps are pinned in `test-scrape.ts` — widening either regex is how a Tab
S11 listing starts carrying a Plus qualifier nobody asked for.

### The corpus is the proof, not the anecdote

`npm run corpus:matcher` snapshots the matcher's verdict on **every** catalogue
product, two cases each: its own name as a store would print it (must accept),
and its most confusable same-brand, same-category peer (must reject). 1,248 cases
today, and it grows with `src/lib/data/`.

```bash
npm run --silent corpus:matcher > before.tsv    # then change the matcher
npm run --silent corpus:matcher > after.tsv
npm run corpus:matcher -- --diff before.tsv after.tsv
```

The diff is classified, because a raw one is unreadable: **HARMFUL** (a case
moved away from its expected verdict), **HELPFUL** (moved onto it), **CHURN**
(same verdict, different rule). It exits non-zero on any HARMFUL.

**HARMFUL must be 0.** Every guard in this file was added after a wrong price
shipped, and every one produces an empty cell when it over-fires — the corpus is
what tells those two apart before a shopper does. CHURN is noise unless it is
large, in which case a rule is firing for a reason nobody intended.

5 cases are wrong in the current snapshot, down from 63, and that is the
honest baseline rather than a target. **All 5 are sibling pairs the matcher
still conflates; no product fails to match itself.** That asymmetry is
deliberate — a self-reject is an empty cell on a product four stores sell, and
those are worth fixing on sight; a sibling conflation is a wrong price and
worth fixing too, but the remaining ones need catalogue-specific signal the
title does not carry.

### The corpus is not the headline — the real cells are

The corpus generates its titles as `${name} Midnight Black`, so it has **no
commas, no third-party sellers and no bundled accessories**. Two whole defect
classes are structurally invisible to it, and both were the largest real ones:
a TV model code sitting past the first comma, and a listing that names a rival
brand the vocabulary had never heard of.

The counterweight is the price cache itself. Every cached entry stores
`ScrapedOffer.name` — the store's own title — so the (product × store) cells
that hold a price are a corpus of **real** query/title pairs, readable with one
`MGET` and no store requests at all:

```bash
# 1989 keys = 663 products x {amazon, jarir, noon}; AliExpress excluded.
# readManyPrices(pairs) -> hit.entry.offer.name is the store's own title.
```

At the time of writing that is 128 cells, of which 35 were hand-classified as
holding the **wrong** product. Measure both numbers on every change:
a rule that lowers the corpus count while dropping a real cell is a regression
even with every suite green. The wrong-match rate went 25.6% → 4.2% across this
work while the good cells held at 92 of 93.

**Negative results are not in the cache** (`NEGATIVE_TTL_MS` is 30 minutes), so
past failures leave no trace and empty cells cannot be classified from it. A
census of the full grid is ~93% "never fetched", which is on-demand fetching
working as designed, not a coverage problem.

### Coverage may fall, when every lost cell is hand-classified wrong

"A rule that lowers the corpus count while dropping a real cell is a
regression" is the rule above, and read literally it forbids the best change
this project can make. A guard that removes fifteen **wrong** prices and no
correct ones lowers coverage by fifteen cells, and that is precisely the trade
the priority order asks for: a wrong price is worse than an empty one, because
an empty cell is honest and a wrong number is not.

So the rule has one amendment, and it is narrow on purpose:

> Coverage may fall when **every** lost cell is hand-classified wrong, and the
> drop must be reported with that classification attached.

Three things it does not license. The classification must be a **human's**, in
`real-corpus-truth.tsv` or `cell-truth.tsv` — never the matcher's own verdict,
which calibrates the measurement on the defect. It must be **every** lost cell,
not most: one correct cell among fifteen wrong ones makes it an ordinary
trade-off needing an ordinary argument. And "reported with the evidence" means
the cell list, not the count — a number with no titles behind it is the same
claim the corpus exists to stop anyone making.

`corpus:real -- --gate` enforces the mechanical half. It compares case by case
against a committed baseline, so a coverage drop shows up as named cases with
their titles rather than as a rate, and a drop on cases classified `accept`
fails the run.

### Four more conflicts, and the shapes that are not conflicts

**Product type.** `search.ts` confines a phrase hit to one category; the
matcher had no equivalent, so noon answered `NVIDIA GeForce RTX 5090 32GB
Graphics Card` with an `ASUS ROG Strix Scar 18 Laptop … RTX 5090 Graphics` at
17,449 SAR. Every token agreed — the laptop really does contain the card. The
type group in `PRODUCT_LINE_GROUPS` (`card`/`laptop`/`ssd`/`hdd`/`console`/
`vacuum`) rejects it. `tv` and `monitor` are deliberately **absent**: both are
«شاشة», so an Arabic TV listing would conflict with a `tv` query on the
strength of the translation alone.

**No price ceiling, and that is a decision.** The sanity floor has no upper
twin because the data says one cannot work. Across the 131 real cells the
price/`basePrice` ratio runs median 0.90, p95 1.58, max 4.01 — and the high end
is full of *correct* matches (`S90D` at 2.00×, `Fire HD 8 Kids` at 1.72×,
`realme Note 60` at 4.01×, all genuine). `basePrice` is stale reference
metadata, so any ceiling low enough to catch the 1.52× laptop rejects real
products. The floor works because 0.002 is unambiguous; there is no symmetric
signal upward. **Category conflict is the guard for the over-priced case.**

**The letter that names the model**, in two shapes:

- `standaloneLetters()` — a single letter set apart by spaces. `Xbox Series X`
  and `Series S` reduced to identical required tokens and both scored 1.00.
  Read from the **raw** string, not the token stream, because
  `tokenizeForMatch` splits `Q60D` into `q`,`60`,`d` and those fragments are
  indistinguishable from a real designator. Three exclusions, each found by
  regression: a letter between two numbers (`7680 x 4320`), a letter fused by
  punctuation (`M.2` → `m 2`), and an interface letter (`USB C`).
- `modelCodes()` — letters welded to digits. `modelSuffixes` needs a word
  boundary *before* the digits, so it fires on `16e` and never on `S90D`.
  Compared only against codes sharing the same digits, and both parts apply
  absence-is-silence: one prefix being the tail of the other is the same code
  (Amazon lists `CU8000` as `U8000H`), and a suffix on only one side states
  nothing.

**Sub-lines within one brand** — `mate`/`pura`, `vostro`/`inspiron`,
`deathadder`/`basilisk`. **Only the contradiction subset ships**: both sides
must name a line. That is what keeps `Apex Pro TKL Gen 3 Keyboard` ←
`Apex Pro TKL Gen 3` matching, where the only difference is a category noun a
store is free to drop. Generic adjectives were tried and reverted —
`mechanical` and `wireless` appear in half the peripheral titles.

`productLines()` compares **within a group, never across**. The old form
returned the first line word found anywhere and rejected on any difference,
which was survivable with two groups and wrong at eleven: «ساعة جارمن Venu 3»
folds `ساعة` to `watch` (Apple's group) while the query names `venu`
(Garmin's), and every Arabic smartwatch would have lost its price.

### Brands: 108 of them, and two that behave differently

`BRAND_TOKENS` held 41 of the catalogue's 108 brands. An unknown brand disables
the rule in **both** directions — an unknown query brand leaves `queryBrands`
empty and short-circuits the block, an unknown listing brand is never found as
conflicting — which is how `Corsair M75` accepted an `Attack Shark X3` at 1.00.
A whole-catalogue cross-brand probe went from 17 wrong acceptances to 0.

Three things that are not obvious:

- **List the token, not the brand.** `8BitDo` tokenises to `8` + `bitdo`,
  `G.SKILL` to `g` + `skill`, `Insta360` to `insta` + `360`, `De'Longhi` to
  `de` + `longhi`. Spelled as written, none of them ever matched.
- **Component vendors are asymmetric.** `Intel`, `AMD` and `NVIDIA` had to be
  added — nothing else stopped an `AMD Radeon RX 9070 XT` answering an
  `NVIDIA RTX 5080` query — but they are the one kind of brand that
  legitimately appears inside a rival's title. `Lenovo Ideapad 1 Intel Core
  Celeron N4500` is Lenovo's own listing. So a component vendor only conflicts
  when the query is *about* one (`COMPONENT_VENDORS`).
- **Sub-brands canonicalise to the parent** (`BRAND_PARENTS`: xbox→microsoft,
  playstation→sony, alienware→dell, redmi/poco→xiaomi). A bare `playstation`
  brand token would have rejected amazon's *correct* `Playstation 5 Dualsense
  Wireless Controller` for a Sony query; linked through `tokenVariants` it
  rejects the Xbox controller and keeps the DualSense.

Left out on purpose, because `BRAND_TOKENS` makes a token both free on the
coverage side and conflicting on the listing side — ruinous for a common noun:
**Cooler Master** (`master` is `Logitech MX Master`), **Instant Pot**, **Rain
Design**. And Arabic is skipped for **Gigabyte**, because «جيجابايت» is the
capacity unit — mapping it would make every `128 جيجابايت` listing carry a
Gigabyte brand token.

### A closed brand list against an open world — measured, and the bound

`BRAND_TOKENS` disables the brand rule in **both** directions for a brand it
has never seen. The 108-brand sweep closed that for the catalogue's own brands
and cannot close it for anybody else's: noon's third-party sellers are NUEEK,
REMAX, URBBKING, kissun, cherosin, zosvoses, and no edition of the list
contains the next one.

Measured over the 1,014 distinct captured titles (`audit:vocab`, section 5). A
*foreign* leading token is alphabetic, 3+ characters, not in `BRAND_TOKENS`,
and a word the **catalogue has never used anywhere** — that last clause is what
removes `galaxy`, `cloud`, `alpha`, `watch`, `ipad`, which lead titles and are
not rival brands.

| | |
| --- | --- |
| distinct foreign leading tokens | **136** |
| seen exactly once | 90 (66%) |
| growth as titles accumulate | 250→29, 500→43, 750→72, 1000→133 |

**It does not saturate, so enumeration cannot be the fix.** Two thirds are
hapax; the last 250 titles added 63 new names. Any target for "how many brands
should be in the list" is a target on a number that grows with how much you
look.

**The bound that does hold is the catalogue side, which is closed:** 1,530
tokens across 681 products. So the shape of a real fix is *"the listing leads
with a word the catalogue has never seen, and the query's own brand is known
and absent"* — a closed-world test — rather than a longer brand list.

Its cost is measured and it is **not free**: 20 accepted rows lead with a
foreign token, of which **17 are hand-classified wrong and 3 are correct**. The
three are `Colorful` (a genuine RTX 4070 board partner), `Hyperxss` (a knockoff
spelling a human accepted) and a `Video Doorbell + Echo Show 8` bundle. 17
wrong prices removed for 3 empty cells is the trade the priority order asks
for, but it is a matcher change with a real cost and belongs in its own commit,
measured against the real cells — not bundled with a measurement.

### The TV column was where the closed list actually cost money

Ten brands joined `BRAND_TOKENS` — `skyworth`, `haier`, `toshiba`, `nikai`,
`dansat`, `sansui`, `konka`, `changhong`, `seren`, `classpro` — after three
live rows for `Samsung 55" QLED 4K Q60D` reached the UI with the wrong
manufacturer's price. The same eXtra page rejects its Hisense, TCL and LG rows
correctly, **including a Hisense 55" at 1,599 that is cheaper than the Skyworth
which won**: one of fifty rows was accepted and it was the one brand the list
did not know. That is the whole defect and the whole fix — `wrong 105 → 101`,
four cells lost, all four hand-classified wrong.

**Three proposed entries were measured against the 1,187 captured titles and
left out.** The measurement is the point; each looked obviously correct:

- **`sharp`** occurs in Huawei's own `WATCH GT 5 Pro 46 mm Smartwatch,
  **Sharp**-Edged Design` — a *correct* accepted cell it would have emptied.
  The Cooler Master shape exactly, and pinned by a test so the omission is not
  read as an oversight and quietly "fixed".
- **General Supreme** — both words are ordinary; `general` already appears
  inside a Fujifilm case listing.
- **DTD** — occurs only fused (`DTD55QLED120HZ`), never as a token, so the
  entry would be unreachable the way `5g` and `i5` are.

Before adding a brand, grep the captured titles for it as a **non-leading**
token. A brand that only ever leads is safe; one that appears mid-title is a
common word wearing a brand's clothes.

### The store already knew the brand — it is a field, not a word in the title

Every guard above reads the manufacturer out of *title text*, softly, because
listings drop the brand constantly and absence has to stay silent. That
softness is the whole hole: amazon's `55 inch QLED 4K Smart TV 55E7Q,HSR`
names no maker at all, so nothing conflicted, and `BRAND_EXCLUSIVE_TOKENS`
then inferred Samsung from `QLED`.

**Three of the four stores publish the manufacturer as a separate field, and
none of them was being read.** `RawCandidate.brand` carries it and
`brand-field` rejects on it — a hard conflict, because a field is the store's
own answer rather than a guess. Measured with `npm run audit:brandfield`, which
contacts nothing:

| store | rows | branded | where it lives | field vs title brand |
| --- | --- | --- | --- | --- |
| extra | 150 | **100%** | `brandEn` in the unbxd payload | 127 agree, **0 disagree** |
| jarir | 148 | 95.3% | `data.metadata.brand` in the Constructor.io payload | 137 agree, **0 disagree** |
| amazon | 386 | 71.5% | `h2 span.a-size-base-plus`, the byline element | 1 agree, 15 disagree, **184 field-only** |
| noon | 477 | 63.1% | `brand` in the Flight payload's `hits` array | 151 agree, **0 disagree** |

**Amazon is the only store where this changes anything, and it is the whole
payoff.** 184 rows carry a brand the title never states — that is the Hisense
row, and the TCL, Haier, Nikai, Skyworth and DTD rows beside it. jarir and noon
write the brand at the front of the title, so their field re-derives what the
title rule already caught: `CHURN=78` and `CHURN=53`, `HELPFUL=0`, no verdict
changed on either. They are enabled anyway because a title is free to drop the
brand and a field is not, but **do not expect a number to move when a store's
titles already lead with the maker.**

- amazon: **wrong 52 → 25** of 106 classified, `HARMFUL=0`, 27 accepted rows
  removed and **all 27 hand-classified wrong**. Eight (product × store) cells
  lost, 16 rows, every one classified `reject` — the licensed direction under
  **Coverage may fall**, with the cell list in the commit.
- jarir 7 → 7, noon 28 → 28, extra 14 → 14. Nothing leaked.
- Confidence moved on **9 rows, all upward, all amazon** — Huawei's Watch GT 5
  Pro, four iPad minis, three genuine Samsung TVs. Zero demotions anywhere.

**Reliability is per store and the set is `BRAND_FIELD_STORES`, not a
capability check.** All four stores have *a* brand field; what differs is what
it names. noon's is the one to watch: 42 of its 301 branded rows set `brand` to
the **seller's own shop name** (`Raxoom`, `BURAQ`, `Rock Pow`), which is what a
marketplace does. It is in the trusted set because every one of those 42 is a
self-branded accessory whose brand contradicts nothing a device query asks, and
because the third-party sellers of *genuine* Samsung TVs on that same page
(`Electronmax`, `Najm Store`) all leave `brand: "Samsung"`. noon publishes
`store_name` separately, so the two never have to be guessed apart — read
`brand`, never `store_name`.

**An unknown stated brand is silence, not a conflict.** A field value the
catalogue has never seen (`Zosvoses`, `QIRG`) yields no known token and the
rule stays quiet. That is the closed-world rule recorded two sections up,
measured at 15 wrong for 2 correct and not shipped; reading it off a field
instead of a leading title token does not change the trade. Known against
known only.

**eXtra was skipped first and enabled second, and the order is the method.**
Its `brandEn_uFilter` facet enumerated 200 brand values, so the field was
obviously *there* — but `fields` had never requested it, so no capture carried
a value and nobody had measured whether it named the manufacturer or the
seller. A store nobody has measured is not a store to hard-reject on, so
`brandEn` went into the `fields` list (one field on a request already being
made, no extra round trip) and the store stayed out of the trusted set until
three probes could answer it: **150 of 150 rows carry a value, nine distinct
manufacturers, zero disagreement with the title, no seller name among them.**
Cleanest of the four, and it removed 5 wrong rows — `Samsung Silicone Grip
Case` taking the price of an `iPhone 17 Silicone Case with MagSafe` whose
title states no brand and whose field says `APPLE`. HARMFUL=0, no other store
moved. **Requesting is not trusting; three requests are what closed the gap.**

One thing that measurement cannot yet see: `IN HOUSE` is in eXtra's brand
facet and is eXtra's own label rather than a maker. It appears on no row in
the three captures. It is the value to watch on the next one — a house brand
in a manufacturer field is the marketplace hazard wearing different clothes.

No PDP fetch is needed anywhere. Every trusted store answers on the search
response, and the eXtra question is a query parameter rather than a second
request.

**`BRAND_EXCLUSIVE_TOKENS` cannot be retired, and the measurement says so.**
Switching it off for the enabled stores demotes **17 accepted rows** from
`high` to `medium` — amazon 12, noon 5 — every one a row where the store
published no usable brand field (amazon's 110 title-in-the-`<h2>` listings:
AirPods Max, Beats Fit Pro, Galaxy S25). What *has* changed is its reach: a row
that states a known brand field can no longer reach the inference at all,
because an agreeing field confirms first and a conflicting one has already
rejected. The one recorded defect — `qled` read as evidence of Samsung on
amazon's Hisense — now lives on a row that is rejected outright rather than
demoted to `medium`.

### Every diagnostic, and what it hands the matcher

`metrics:matcher` and `audit:vocab` both called `scoreMatch` without the brand
field, so both reported *no change whatsoever* on a commit the real corpus
scored at 31 fewer wrong rows, and `brand-field` read as a zero-fire rule —
the exact signature `audit:vocab` section 3 exists to flag as a defect. That
made four tools in this project that have misreported by handing the matcher
less than production does. **The class is cheap to find deliberately and
expensive to hit by accident**, so here is the whole list, audited once:

| tool | rows from | passes | correct? |
| --- | --- | --- | --- |
| `corpus:real` | captures / titles TSV | name + baseModel + **brand** | yes |
| `metrics:matcher` | captures | name + baseModel + **brand** | fixed |
| `audit:vocab` | captures | name + baseModel + **brand** | fixed |
| `audit:coverage` | captures | name + baseModel + **brand** | fixed |
| `audit:probes` | captures | name + baseModel + **brand** | fixed |
| `diag:bundles` | captures | name + baseModel + **brand** | fixed |
| `diag:calibrate` | captures | name + baseModel + **brand** | fixed |
| `try:store` | **live** rows | name + baseModel + **brand** | fixed |
| `diag:selection` | captures | whole `RawCandidate` → `explainSelection` | yes |
| `diag:empty` · `diag:rows` · `pin:skus` · `report:suspicion` | captures | whole `RawCandidate` → `explainSelection` | yes |
| `cell:census` · `census:frozen` · `diag:confidence` | **price cache** | offer name + baseModel + **brand** | fixed, see below |
| `corpus:matcher` · `check:product` | catalogue only | name + baseModel | correct — no store row exists |

Two structural lessons, and the second is the one worth carrying:

- **Anything that calls `explainSelection` was right for free.** It takes the
  whole `RawCandidate` and does its own per-store gating, so five tools needed
  no change at all. Anything that calls `scoreMatch` with loose arguments has
  to be kept in sync by hand, and four of them were not. **Pass the row, not
  its fields.**

  **The compiler used to be unable to help, and that was not a style opinion —
  it was verified.** `scoreMatch(queryText, candidateName, requireCapacity,
  baseModel, statedBrand)` ended in a run of optional parameters, so the call
  that silently dropped a guard was *type-legal*:

  ```ts
  scoreMatch("q", "n", true, "basemodel");             // no brand — compiled
  scoreMatch("q", "n", true, "Samsung", "basemodel");  // swapped  — compiled
  ```

  Both passed `tsc --strict` with exit 0. The second is the worse one and the
  less obvious: `baseModel` and `statedBrand` are adjacent and both
  `string | undefined`, so transposing them was invisible to every check this
  project owns and produced a plausible-looking wrong answer rather than an
  error. That is the same shape as the two argument-order bugs `scripts/` was
  carrying while nothing typechecked it.

  **The trailing parameters are now one named `MatchOptions` object, so both
  lines above are compile errors** (`Expected 2-3 arguments, but got 4`).
  Vigilance was the mitigation twice and failed twice; this is the structural
  version. `requireCapacity` moved in for the same reason — a bare `true` at a
  call site said nothing about what it meant — and because it defaults to
  `true`, the 65 rewritten call sites mostly got shorter. The two strings stay
  positional: they are required, and a title passed as a query fails loudly and
  immediately, which is the one mistake here that cannot hide.

  A row parameter is still better than either, and for a reason the options
  object does not reach: there is one argument, and a field the callee *starts*
  reading is a field the caller was already passing. **When a new signal enters
  the matcher, the question "which call sites need updating" should have the
  answer "none".** `MatchOptions` makes a wrong call impossible; passing the row
  makes the call site not need changing at all.
- **The cache-reading tools could not be fixed in the tools.** They re-score a
  cached offer's `name`, and the cache did not store the brand — so they were
  structurally incapable of reproducing the verdict production reached, and no
  amount of care in the script would have closed it. `ScrapedOffer.brand` is
  the fix, and the same gap silently affected production's own
  `withConfidence` recompute for pre-confidence entries.

The general shape: **a diagnostic reading a stored record can only be as
faithful as the record.** When a new signal enters the matcher, ask what
persists it, not just what passes it.

**`real-corpus-titles.tsv` has a fourth column now.** It is the committed input
the gate runs on where there are no captures, i.e. CI — without the brand there
the gate would score the pre-change matcher against a post-change baseline and
fail on a machine that had measured nothing. Verified by moving `tmp/captures`
aside: identical output, `OK` either way.

The Arabic reach is exactly `BRAND_TOKENS`' existing Arabic coverage — no new
vocabulary list, so no new gap and no new coverage. «هايسنس» has no Arabic form
in any table, so an Arabic field value for Hisense states nothing. A missing
pair costs a rejection that should have fired, never a wrong one, and it is
pinned as a test rather than quietly fixed.

### Code-shape-as-brand-evidence is dead — the TV column says why

CLAUDE.md named this as the only remaining lever on the Hisense row: read a
rival's model-code shape (Hisense `<size><letter><digit><letter>`, Samsung
`QN`/`QE`, LG `OLED`/`UT`) as evidence of the maker, and called it unmeasurable
without a much larger TV capture set. **Reading the brand field instead
removed the need, and re-measuring the category removes the case for it.**

TVs, before the field and after, over the same captures:

| | accepted | wrong | rate |
| --- | --- | --- | --- |
| before | 39 | 30 | **76.9%** |
| after | 26 | 17 | **65.4%** |

The 81% in the earlier note was the pre-widening figure; on the current
capture set the honest before-number is 76.9%. Per store the TV column went
`amazon 21(21) · jarir 1(1) · noon 3(3) · extra 14(5)` to
`amazon 8(8) · jarir 1(1) · noon 3(3) · extra 14(5)` — thirteen wrong amazon
rows gone, and amazon's TV rate still **100% wrong**, which is the number that
decides this.

Read the eight survivors and the lever disappears:

- **Three state `Samsung` correctly** and are the wrong Samsung — `QN1EH`,
  `QN85F`, and a **75-inch Q60D** answering a 55-inch query. The brand is
  right; a code-shape rule reading brand evidence has nothing to say. These
  are `modelCodes` and screen-size failures inside one brand.
- **Three state a rival brand outright** — `Visio`, `TIT`, `Flexy` — in the
  field, in words. A code shape is a *guess at* what a field already states.
- **One states nothing at all**: `General Supreme 55" QLED Monitor … GSG55QDC`,
  and its code is its own, so a Hisense-shaped pattern would not fire on it
  anyway. `General Supreme` is already recorded above as measured against the
  captured titles and deliberately kept out of `BRAND_TOKENS`.
- **One is a different product**: a TV answering a `Chromecast` query.

So the remaining TV defect is **not a brand problem**. Seven of eight rows
either name the maker correctly or name it wrongly in plain text; the work
that reaches them is same-brand model-code and screen-size discrimination.
Do not revive code-shape inference on the strength of a category-level rate —
read the rows.

### The strict closed-world rule, measured a second time from the field

The rule two sections up — *"the listing leads with a word the catalogue has
never used, and the query's own brand is known and absent"* — was measured at
**15 wrong for 2 correct** and not shipped. Once the brand arrives as a
**field** rather than as a guess at a leading token, the obvious next question
is whether the trade improves. It does not:

```
strict (an unknown stated brand conflicts):  wrong 74 -> 61   HARMFUL=2
shipped (known against known only):          wrong 74 -> 74   HARMFUL=0
```

**15 wrong removed, 2 correct lost — the identical trade, and the identical
two cells:** `Colorful Dual GeForce RTX 4070` (a genuine NVIDIA board partner)
and `Video Doorbell 3 by Amazon` bundled with an Echo Show 8, whose field is
`Ring`. The standing rule is that coverage may fall only when *every* lost
cell is classified wrong, so it stays unshipped — now with the measurement
recorded twice, from two different kinds of evidence, so nobody has to run it
a third time.

`ring: "amazon"` in `BRAND_PARENTS` would recover one of the two. That is a
real one-line fix and it still leaves `Colorful`, which cannot be added to
`BRAND_TOKENS` — `Colorful Quantum Crystal` appears inside TCL's own titles,
the Cooler Master shape exactly.

**Do not measure this a third time.** See the closed list below.

### Measured twice, same answer — the closed list

Two levers have now been measured from two independent kinds of evidence and
returned the same verdict both times. They are recorded here **as closed**,
because the failure mode this section exists to prevent is a future session
noticing an obvious-looking gap, re-deriving the same measurement, and
spending a day arriving where the last two did.

Re-open one only with **new evidence** — a capture set that did not exist when
it was measured, or a defect it would have caught. Not with a new argument;
both already survived a good argument.

| lever | measured | result, both times | why it stays closed |
| --- | --- | --- | --- |
| **strict closed-world brand** — *"the listing leads with a word the catalogue has never used, and the query's own brand is known and absent"* | from a leading title token, then again from the store's brand **field** | **15 wrong removed, 2 correct lost** (`Colorful Dual GeForce RTX 4070`, a genuine board partner; a `Video Doorbell + Echo Show 8` bundle whose field is `Ring`) | coverage may fall only when *every* lost cell is classified wrong. Two correct cells makes it an ordinary trade-off, and the argument for it has not changed |
| **screen size fused into the model code** — read `QA55…`, `55E7Q`, `T55QL2024` as an `inch` slot | against the wrong TV rows, then again beside the leading-size fix | reaches **the same single row** the one-character `numberSlots` fix reaches, and **adds a false reading**: it takes the `60` out of `Q60D` as a size, so the listing "says 60/75 inches" | strictly dominated. It buys nothing the cheap fix does not, and invents a size where the title states a model |

The fused-size lever is the sharper lesson of the two, because it *looks* like
the more thorough fix. It is the same shape as `BRAND_EXCLUSIVE_TOKENS` reading
`QLED` as evidence of Samsung: a pattern inferred from where digits sit,
applied to a field that already states the answer somewhere else. **A guessed
pattern is worse than a missing one** — the missing one is an empty cell and
the guess is a wrong number.

Note what is *not* on this list. The **leading-size slot** (`numberSlots` from
index 0) and the **panel line** both shipped, and both were measured once and
found clean — 1 wrong / 0 correct and 8 wrong / 0 correct respectively. A
lever being adjacent to a closed one says nothing about it.

### Ecosystem inference was considered and rejected — do not propose it again

The idea is that a platform word names its maker: `webOS` → LG, `Tizen` →
Samsung, `VIDAA` → Hisense, so an unbranded TV listing could be branded from
its operating system. It is wrong twice over.

**It does not exist and never did.** `webos`, `tizen` and `vidaa` appear in
exactly one file, `src/lib/data/tv.ts`, inside the `extra:` and `connectivity:`
**spec** fields — and specs are deliberately kept out of `blob`. Nothing in
`src/lib/scrape/` has ever read them. A brief assuming otherwise sent one
investigation looking for a rule that was never written.

**And the captures say it would be wrong.** `Classpro 70 inch 4K UHD **webOS**
Smart LED TV` is a Classpro set licensing LG's operating system. Of the two
platform-naming rows on the only TV pages in hand, one would be branded LG and
rejected against a genuine LG query. Licensed platforms are the norm in the
budget TV market — that is what makes the signal attractive and what makes it
useless.

The unbranded-listing problem is real; the lever for it is `store-skus.ts`, or
code-shape-as-brand-evidence, and not the OS name.

### A closed-world unknown-brand rule: measured at 15 wrong for 2 correct, not shipped

The shape CLAUDE.md proposed above — *"the listing leads with a word the
catalogue has never used, and the query's own brand is known and absent"* —
was built and measured against the widened real corpus:

| | |
| --- | --- |
| accepted rows it newly rejects | **17** |
| hand-classified **wrong** (removed correctly) | **15** |
| hand-classified **correct** (real cells lost) | **2** |

**The two losses are why it did not ship.** `Colorful Dual GeForce RTX 4070
White OC Edition` is a genuine NVIDIA board partner, and `Hyperxss Cloud 3 III`
is a knockoff spelling a human accepted. The standing rule is that coverage may
fall only when **every** lost cell is classified wrong; two correct cells among
seventeen makes this an ordinary trade-off needing an ordinary argument, not
the licensed kind.

One narrowing was tried and is a dead end: requiring the listing to *also* omit
the product's `baseModel` removes **0** wrong rows, because every one of the 15
states the base model — that is why they were accepted in the first place.

**It would have caught Skyworth and Haier on its own** (verified by simulating
the pre-fix `BRAND_TOKENS`), so it is not needed as belt-and-braces: the brand
list gets those two rows at a cost of zero correct cells, and this rule gets
them at a cost of two. It cannot reach the amazon row at all — that title leads
with `55`, not a word.

If it is revived, the missing piece is a board-partner exemption that does not
also exempt the prebuilt-PC listings (`AJYAL`, `GALAX`) answering CPU queries,
which sit in the same shape.

### Outbound queries are English

Every store is asked on its English locale (`amazon.sa/-/en/s`,
`jarir.com/sa-en`, `noon.com/saudi-en`), so the search term goes out in English
too. `/go/[store]?p=` and `/api/prices?p=` already resolve to the catalogue's
English `name`; `toLatinQuery()` covers the raw `?q=` fallback, token by token,
and **never drops a token** — an unknown word passes through as written,
because an incomplete query still finds something where a truncated one
silently changes the question.

It runs at **URL construction only** (`buildSearchUrl`, `fillTemplate`), after
the cache key is derived. `cacheKey` still hashes the catalogue name it was
always given, so **no cached entry is orphaned by this** and there is nothing
to re-warm. Arabic catalogue fields, Arabic site search and every Arabic path
in the matcher are untouched — amazon.sa still answers English URLs with Arabic
titles, and the matcher still has to handle that.

Arabic *letter names* (اكس = X, اس = S, جي = G) are deliberately not mapped:
«اس» is S or Es depending on the product, and a wrong expansion is worse than a
passed-through token.

### One token is a requirement, not a score

`Product.baseModel` is the single token that must appear in a store's title —
`playstation`, `iphone`, `macbook` — and it is the answer to a failure the
score could not catch. Amazon sold `Sony PlayStation 5 Pro 2TB` a **portable
SSD** at 827.99 SAR: the capacity agreed (both 2TB), `Pro` came from
"Macbook/**Pro**/Air", the brand was free, and the one absent token was the one
naming the product. Coverage 0.75, comfortably over `SEARCH_MIN_SCORE`.

Deliberately **not** "every query token must be present" — that was measured
and manufactures empty cells, and Amazon states the brand in a separate field
rather than the title. Exactly one token is promoted; capacity, qualifiers and
generation stay conflict rules.

Explicit per product rather than derived, because derivation gets it wrong in
ways only a human notices: `ULED` is a panel technology, not a model, and
`Xiaomi 15` has no such token at all. **46 of 657 carry no requirement** and
that is correct — a name that is a brand plus a number cannot have one, and
inventing one rejects the product's own listings. Any alias or Arabic form
satisfies it, so «بلايستيشن» counts. Cost measured before shipping: **0
self-match failures, 0 covered cells lost**, corpus 20 → 12.

### The floor is per category above a certain price

The global 0.25 stays — correct matches reach 2.00× and 4.01×, so a lower
universal floor starts rejecting real bargains, and there can be no ceiling for
the same reason. But 0.25 is far too permissive for a console: the SSD above
came to **0.25098**, clearing by 0.00098.

`CATEGORY_PRICE_FLOOR` derives each value as **0.75 × the lowest ratio a
*genuine* match reached in that category**, so there is a stated margin under
the worst real observation rather than a number picked by feel. Exclude wrong
matches from that derivation or it calibrates on the defect — `tablets` reads a
0.245 minimum, and that row is a USB stick answering a Fire HD.

### `for` splits a title, and the query says which half matters

`Sony **Disc Drive** for PlayStation 5 Digital Edition` and `Sony **DualSense
Wireless Controller** For PlayStation 5` are the same shape, and one is an
accessory. Position, window size and marker lists were all tried; every one of
them rejects the DualSense, which is a real cached cell. What separates them is
the *query*: are the words identifying it before the `for` (this is the
product) or after it (this is something for it). `looksLikeCompatibilityItem`
takes the query tokens for exactly this.

The edition words moved with it. `digital`/`disc` reject only in the **absent**
direction now — a query naming an edition still requires it — because a store
names the edition even where only one exists. There is no disc PS5 Pro, yet
Jarir writes `PlayStation 5 Pro (DIG)`, and reading that as an unrequested
qualifier rejected the genuine console at 3,799 SAR.

### Two regressions this file should have predicted

**A sub-brand is not a brand.** `BRAND_PARENTS` was linked into the global
`tokenVariants` map so the brand rule could see `playstation` as `sony`. Two
things followed that nobody intended: `coverage()` auto-satisfies any token
whose variants include a brand, so `playstation` became **free** and the SSD's
score went 0.75 → 1.00; and `PRODUCT_LINES` groups are built through
`tokenVariants` too, so `sony` leaked into the console line group. The parent
mapping is now applied **inside the brand rule only** (`brandOf`), and
`BRAND_PARENTS` keys are excluded from the coverage free pass.

**`toLatinQuery` normalised Latin words.** `normalize` maps every
non-alphanumeric run to a space, which deleted the one mark that names a model:
`Samsung Galaxy S25+ 256GB` went out as `samsung galaxy s25 256gb`, the store
answered with the S25, and the matcher correctly rejected every row for a
missing `plus` — a guaranteed empty cell on **16 products**. A Latin word now
goes out verbatim; only Arabic is rewritten.

### noon returns all 50 rows — the cap was ours

This section used to say noon could never offer more than ~15 candidates
because `extractNoonProducts` keyed names off the `ld+json` `ItemList`. **That
cause was wrong**, and being wrong in the docs cost two investigations: names
have come from the DOM `title` attribute for some time, and the sole limiter
was a hard-coded `found.length >= 16` break in the extractor.

Measured on a live 1.25 MB noon page (`npm run try:store -- noon "Hisense TV"`):
**50 `plp-product-box` blocks, 50 extracted, 15 `ld+json` entries.** The
structured data really does hold ~15 — it simply stopped being what the
extractor reads. The cap is gone; the page is its own bound, and each extra row
costs one `scoreMatch` over pure functions.

**Removing the cap is only safe with the size rule below.** Measured on a
50-row capture for a Hisense query, uncapping took accepted rows from 1 to 5
and *all five were the wrong screen size* — the cap had been hiding wrong rows
rather than preventing them, and the cheapest accepted row was identical either
way. What made those rows wrong was never the cap.

A narrow query is not a failure. Four live probes in one window: `Hisense TV`
returned 50 rows, `Hisense 65 ULED U8N 4K` returned 2, `Hisense 43" 4K A6N`
returned 3 of which the matcher accepted 0. All four were 200 OK in 558–941 ms.
An empty cell on a specific query is usually the matcher, not the fetch.

### The score tier is not the bug — it is the only thing holding the line

The obvious reading of "we showed a pricier row than we had to" is that
`selectBest` ranks by score first, so a correct row at 0.90 never gets compared
on price with a correct row at 1.00. **Measured, that does not happen.**
`npm run diag:selection` runs every catalogue product against every row of every
captured store page through the production selection path: across 20
(product × capture) pairs with more than one accepted row, the row selected was
the cheapest in **every** case. The only rule that ever rejects a cheaper row is
price-sanity, and every one of those rejections is correct.

The hypothesis inverts on Amazon's Galaxy S25 page. Eight rows are accepted for
`Samsung Galaxy S25 128GB`: three genuine S25s at 1.00, and five Galaxy A57/A37
rows at 0.667 priced 1227–1389 — all *cheaper* than the 2397 that wins. **The
tier floor is the only reason a shopper is not looking at a Galaxy A37.** So
"two rows that pass every hard rule and differ only in coverage are the same
product, compare them on price" is false on real pages: a coverage gap is
frequently the *only* thing separating a sibling model. Never narrow the tier on
that reasoning.

`explainSelection` exists so this stays measurable. The old `findOffer`
extracted a price and decided the winner in one loop, so a rejected row never
got a price and nothing could ask *what else was on the page and what did it
cost*.

### A generation hiding behind a letter

`Galaxy S25` keys `s:25` in `numberSlots` and `Galaxy A36` keys `a:36` — two
slots that can never meet, and absence is silence. A live noon page answered
`Samsung Galaxy S25 128GB` with a **Galaxy A36 at 1025 SAR** through that gap.
`letterCodes` keys both under `galaxy` and compares them.

It is a **separate field, not a change to `numberSlots`**, and that cost eight
assertions to learn: re-keying there fuses Apple silicon into the product's own
slot, so `iPad mini A17 Pro` reads `mini:a17` and contradicts an `iPad mini 7`
query. `letterCodes` speaks only when *both* sides name a code, and an
`iPad mini 7` query names none. A listing writing `Samsung S25` with no line word
keys `samsung:s25`, which does not meet `galaxy:s25` — a catch lost, never a
wrong rejection invented.

**Price sanity was doing identity's job here and cannot keep doing it.** It
rejected the A16/A17/A26 rows at 0.14–0.24× of the reference and let the A36
through at 0.293×.

### Three ways a required token required nothing

Each one made a listing satisfy the identity without being the product, and each
is a class rather than an anecdote.

- **A name with no discriminating token left.** `Xiaomi 14T Pro 512GB` accepted
  `Fit Pro – True Wireless Noise Cancelling Earbuds` at 0.667. Brand is free
  (the conflict rule owns it), capacity is not an identity token, `Pro` is a
  qualifier the store happens to share — and the missing token was the
  generation. This is the shape `baseModel` exists for, on the **48 products that
  cannot have one**. `no-identity` rejects when **all** discriminating tokens are
  missing; not "any", which is the all-or-nothing rule the score replaced.
- **A measurement is not identity.** `present()` satisfies a bare number from
  anywhere in the title, so `Dell P2422H 24" FHD` had its screen size satisfied
  by the `24` inside `Galaxy S24, 128GB, Gray`. A number with a `SLOT_UNITS` unit
  after it is a size or a rate, and is excluded from the identity set.
- **A category noun is not identity.** `CATEGORY_NOUNS` — 42 products carry one
  as their `baseModel`. `Intel Core i5-14600K Processor` scored 0.800 against
  `Galaxy A36 5G, … Octa-Core Processor (KSA Version)`: `processor` satisfied by
  a phone, `core` by "Octa-Core", and the `5` of `i5` by the `5` of `5G`.
  Hand-listed, because frequency does not separate the two kinds — `iphone`
  appears in 23 names and is the strongest token there is, `processor` in 5 and
  is worth nothing.

**The guard that keeps these from manufacturing empty cells:** if setting
brands, qualifiers, measurements and category nouns aside would leave *nothing*,
they are all kept. `Sony WH-1000XM5 Wireless Headphones` must stay matchable.

And `coverage` never applied the network filter that `model-number` has had all
along — the `5` of a `5G` satisfying a query's `5`. Filtered on the **candidate
side only**: a query's `5G` is already in `NOISE_TOKENS`, and filtering the two
sides differently is what stopped `Galaxy A16` matching itself once before.

### Confidence, and the right to withhold

`ScrapedOffer.confidence` counts identity fields the listing **positively
stated** — brand, family, and a model code or generation. `high` shows normally,
`medium` shows under «تطابق محتمل», `low` withholds the price and renders «لم
نتمكن من تأكيد المنتج» with a link to the store's own search. The badge and the
delta are computed over `high` only, through `isComparableOffer`.

Two calibrations, both from measurement, and the rule was worse than useless
without them:

- **Amazon states the brand in a separate field.** `Galaxy S25 Cell Phone,
  128GB AI Smartphone` names no Samsung, which is exactly why brand matching is
  soft in `explainMatch`. Asking the title for the brand marked 13 of 43
  badge-eligible rows unconfirmed and every one was correct.
  `BRAND_EXCLUSIVE_TOKENS` answers it with a line word the catalogue only uses
  under one brand — on **dominance, not exclusivity**, because
  `Microsoft Xbox Series X 2TB **Galaxy** Black` is one colour name that
  disqualified the most Samsung-specific word there is.
- **A panel technology is not a maker, and `qled` was the proof.** The
  catalogue writes Samsung's televisions as `Samsung 55" QLED 4K Q60D` and
  everyone else's under their own marketing word — Hisense `ULED`, TCL
  `QD-Mini LED` — so the dominance test saw `qled` under one brand and read it
  as *evidence of Samsung*. Counting only titles that **lead** with a known
  brand, i.e. that maker's own listing:

  ```
  qled -> samsung 13 · hisense 10 · tcl 7 · skyworth 6 · seren 1 · haier 1
  ```

  Samsung's share is 34%. That inference is what let amazon's unbranded
  `55 inch QLED 4K Smart TV 55E7Q,HSR` — a **Hisense**, confirmed by its own
  URL slug — confirm a brand it never stated, reach `high`, and take
  «السعر الأرخص» at 1,499 SAR against a 2,499 reference.

  The exclusion is **derived, not listed**, exactly like the map it filters:
  any token the catalogue uses inside a `specs.display` string is describing
  the panel. That drops `qled`, `qned`, `crystal`, `neo`, `oled`, `retina`,
  `liquid`, `mini` and `led`, and correctly keeps `galaxy`, `frame`, `bravia`,
  `uled` and `nanocell` — those are named in products, never in a display spec.
  Both directions are pinned; loosening re-badges the Hisense, tightening
  re-creates the "most of amazon unconfirmed" failure above.

  **The direction is safe by construction.** Removing a token can only move a
  row from `high` to `medium`, never the other way, so the worst case is a
  correct price shown under «تطابق محتمل» rather than headlined. Measured over
  the captured corpus: **17 rows lose brand confirmation, every one
  hand-classified wrong, zero correct cells demoted.**
- **`n/a` is not `unstated`.** `numberSlots` skips component tokens, so
  `RTX 4070` and `M4` never reach a slot and `code` was permanently unstated for
  every graphics card and every Apple-silicon laptop — nine correct cells
  withheld on that alone. A product that names no code (`Bose Ultra Open
  Earbuds`) is `n/a`, not penalised for how the catalogue spells it.

**The real cells could not see the worst of it.** With only `baseModel` and
`PRODUCT_LINES` as family sources, the 48 products carrying neither were always
`low` — every price for 48 products withheld. None are in the cached cells, so
the census reported nothing and four assertions caught it. The family test falls
back to the discriminating tokens, which is not a loosening because
`no-identity` has already rejected any row carrying none.

**The measured cost argues against the LOW cutoff, and it ships anyway.** Of the
84 shown cells, 2 become withheld and **both are correct**; withholding catches
zero wrong cells. The 4 wrong cells that survive all confirm brand, family and
code, so no confidence rule reaches them. It ships because 2 of 84 is small and
bounded and because withholding a correct price is the honest failure direction —
but do not expect it to move the wrong-price rate.

### Never conclude anything from a truncated title

Three times in one task a shortened title invented a defect that did not exist:
`Intel Core i5-14600K` looked like an inconsistency between `scoreMatch` and the
selection path until the full amazon title turned out to say "Processor"; a GPU
cell looked like a fresh over-rejection until the full title turned out to end
"Graphics Card". Print the whole string, and print "showing N of M".

### Why the wrong rows are wrong — the four buckets, measured

The 20-product audit turned up three WRONG rows of which **two had no rejecting
rule to blame**: every token of the catalogue name was present in the listing,
the brand agreed, and the listing was simply a *more specific* SKU. No matcher
rule can reach those — there is nothing to contradict. So the 93 hand-classified
wrong rows were bucketed to find out how much of the problem that is:

| bucket | rows | products | what it is |
| --- | --- | --- | --- |
| **other** | **45** | **19** | mostly the `baseModel` token satisfied by a *compatibility* mention |
| accessory-or-bundle | 28 | 15 | a case, strap, stand or bundle that survived the accessory rules |
| **under-specified catalogue name** | **16** | **10** | the listing is a more specific SKU of the same product |
| rival-brand | 4 | 4 | the closed-world brand hole, already measured twice and closed |

**Under-specification is the smallest actionable bucket, not the largest.** Ten
products, sixteen rows — `Apple Magic Keyboard with Numeric Keypad` taking the
`with Touch ID and Numeric Keypad` SKU 180 SAR dearer, `BenQ GW2790` taking a
`GW2790Q`, `SanDisk Extreme Portable` taking an `Extreme V2`, `Logitech MX
Keys S` taking the `MX Keys S Combo Desktop`. Two of the sixteen are German
*user manuals* for an Echo Show 8, which is its own small comedy.

The capture-independent bound is **28 of 681**: products whose discriminating
tokens are entirely contained in a same-brand, same-category sibling's name.
Most of those 28 are already covered — the extra word is `Pro Max`, `FE`,
`Plus` or `Pro+`, all `MODEL_QUALIFIERS` entries — so 28 is the structural
exposure, not the defect count. The uncovered residue is where the extra word
is something no rule knows: `Touch ID`, `Combo Desktop`, `V2`, a trailing `Q`.

**The largest bucket is a different defect and worth naming.** Of the 45
"other" rows, the dominant shape is a `baseModel` satisfied by a listing that
merely says what it is *compatible with*: `macbook-air-13-m2` accepts four
Macally keyboards that say "for MacBook Pro/Air", and `galaxy-buds-fe` accepts
**thirteen Galaxy S25 FE phones** because it shares `galaxy` and `fe` and its
required token is not the word that separates them. `looksLikeCompatibilityItem`
exists for exactly this and is not reaching them.

Fixing the catalogue is cheap for the sixteen (rename to the SKU the store
prints) and does nothing for the forty-five. Recorded so the next person picks
the bigger one first.

### Knowingly unfixed

- ~~**`Xiaomi Watch S4 46mm` ← amazon's unbranded `Watch Series 11 GPS 46mm`.**~~
  **Fixed by reading amazon's brand field.** The note used to say "amazon puts
  the brand in a separate field" as the *reason* nothing could catch it, and
  then proposed two large fixes — adding `watch` to `CATEGORY_NOUNS`, or
  inferring an unstated brand across 108 brands. Neither was needed: the
  separate field was sitting in the markup, unread, and says `Apple`. All four
  rows now reject on `brand-field`. **When a note names a field as the reason a
  guard is blind, check whether the field is readable before designing around
  it.**
- **The remaining corpus sibling pairs**, all the "absence" half of the
  line-word class: the query names something (`ANC`, `True`, `HS80`) and the
  listing simply does not. Rejecting on absence is what manufactures empty
  cells, so they stay.
- **`AirPods 4` ← `AirPods 4 with ANC`, `Momentum 4 Wireless` ← `Momentum True
  Wireless 4`.** `anc` and `true` were tried as model qualifiers and reverted:
  they reject `Sony WF-1000XM5` and `AirPods Pro 2` against their own listings,
  because "True Wireless" and "ANC" are category vocabulary for earbuds.
- **`8BitDo Ultimate` ← `Ultimate 2 Wireless`, `Corsair HS80 MAX` ←
  `Virtuoso Max`.** Both are a listing stating a model designator the query
  does not — the `2`, and the sub-line `virtuoso`. `baseModel` cannot separate
  them: the discriminating token is `hs80`, which tokenises to `hs` + `80` and
  has no Arabic one-token form, so requiring it trades a wrong price for an
  empty cell on «كورسير اتش اس 80». A catalogue-derived "this word names a
  *different* product of the same brand" rule would reach both and is the
  obvious next move; it needs measuring against real cells first, because every
  rule of that shape has cost cells somewhere unexpected.
- **`Nikon Zf` is required as one token.** `baseModel` was the category noun
  `body`, which required nothing and let a `Z6 III` answer at 11,499 SAR. It is
  `zf` now, which the retail spelling carries; Nikon's own `Z f`, spaced, would
  not satisfy it. No store title in hand spells it that way, so this is a known
  edge rather than a measured loss.
- **`Hisense 43" A6N` ← `43A61N`** — one real cell, an over-rejection. noon
  fuses the screen size onto the model, giving an `a:61` slot against the
  query's `a:6`. Accepting it back means admitting size-fused codes generally,
  which reopens several wrong prices. One empty cell is the cheaper error.
  **This is a `numberSlots` case, not a `modelCodes` one**, and the distinction
  cost a round trip: `modelCodes` was taught to strip a leading screen size
  precisely to close this, and the row still rejects with
  `generation: listing says a 61, query wants a 6` — a different rule, reading
  the raw tokens, entirely unaffected by how codes are extracted. Pinned by a
  test so the next reader does not repeat the attempt.
- ~~**amazon's Hisense `55E7Q` still answers a Samsung `Q60D` query at 1,499
  SAR**~~ — **fixed**; it is rejected outright on `brand-field`, amazon's own
  byline element having said `Hisense` all along. The paragraph below was
  right that no *title*-reading guard could reach it, and right that a guessed
  code-shape rule would have been worse than one wrong row; it was wrong only
  in assuming the title was all the store had told us. Kept for the reasoning,
  which still applies to the stores that publish no field.
  Confirmed Hisense by the URL slug
  (`/-/en/Hisense-55E7Q-…/dp/B0F1MPWV27`); the title states no brand at all.
  Every guard is silent for a reason and none is loosenable: brand, because
  absence is silence and amazon genuinely puts the maker in a separate field;
  `no-identity`, because `qled`, `4k`, `55` and the `q` split off `55E7Q` are
  all present and this product carries no `baseModel`; price sanity, because
  1499/2499 is 0.600 against a `tv` floor of 0.45; and `modelCodes`, because
  `e:7:q` and `q:60:d` share no digits, which is the rule working — they are
  different codes, not contradicting ones. The only lever that reaches it is
  reading a rival's **code shape** as brand evidence (Hisense
  `<size><letter><digit><letter>`, Samsung `QN`/`QE`, LG `OLED`/`UT`/`UQ`).
  That is unmeasured: it needs a TV capture set several times larger than the
  four pages in hand before anyone can say whether a genuine Samsung listing
  would be rejected by it. A guessed pattern here is worse than one wrong row.
- **The multi-model-code signal was evaluated and not shipped.** "A listing
  naming three or more model codes is an accessory" sounded right and fires on
  **6 genuine device listings and 0 accessories** in the real-cell corpus —
  modern TV titles routinely name model + processor + generation
  (`QN1EF, NQ4, Gen2`). The Dyson parts kit it was meant to catch is caught by
  `attachments` in `ACCESSORY_TERMS` instead.
- **A third-party case naming the host device is not a brand conflict.** noon's
  `Gear4 Apple iPhone 17 Silicone Magsafe Case` says "Apple" too, because a
  case has to name the phone it fits. Price sanity is the guard there
  (21.78 / 249 = 0.087), not brand.

### Coverage is a score; conflicts are still hard rejects

`scoreMatch()` splits the old all-or-nothing rule in two, and the split is the
whole design:

- **Conflicts reject outright** — capacity, component/chip, model number, brand,
  condition, and qualifiers in *both* directions. Each puts a wrong price in
  front of a shopper, which is worse than no price.
- **Coverage is a fraction** (`SEARCH_MIN_SCORE`, default 0.65). One unmatched
  formatting variant used to hide a product entirely: the catalogue says `WiFi`,
  every store writes **`Wi-Fi`**, which tokenises to `wi`+`fi` — Jarir returned
  11 real iPad Pro rows and rejected all 11, including on the relaxed
  different-capacity pass. `NOISE_TOKENS` now drops connectivity and packaging
  words; the score catches the next variant nobody predicted.

**Selection is highest-score-first, cheapest only within the top tier.**
Cheapest-overall was safe only while every survivor was an exact match. With a
score, a partial match survives — and accessories are an order of magnitude
cheaper, so plain cheapest-wins hands the slot to the SAR 299 console *cover*.
Never reintroduce a bare `reduce` on price.

Four traps found live and now pinned by tests in `test-scrape.ts`: Apple names
chips `A17 Pro` (a qualifier that is not a qualifier, and a "17" that is not a
model number); Jarir writes the disc console as `Blu-ray Edition` and the
digital one as `(DIG)`; Samsung's `FE` is a cheaper phone wearing the flagship's
name; and store titles pluralise accessory words (`Covers`) that the catalogue
lists singular.

### Ask the matcher why, don't guess

`explainMatch()` returns the **named rule** that rejected a candidate — `capacity: query
wants 256gb, listing has 16gb/512gb`, `model-number: listing identity says 2, query wants 3`
— and `try:store` prints it per row.

Nine guards stack up and any one turns a real product into an empty cell, all looking
identical. When a product is on the store but shows no price, read the rule name rather than
loosening a guard on instinct.

Reading it correctly matters: for `Attack Shark X3` against Jarir, every row came back
`Razer …` / `HyperX …`. That is not a matching bug — Jarir does not stock the brand.

**And every accepted price now says where it came from.** `ScrapedOffer.provenance` carries
`rawText`, `parsedValue`, `selectorUsed`, `sourcePage`, `priceType`,
`strikethroughRejected`, `referencePrice` and `sanityRatio`; `try:store` prints the block.
Diagnostics only — never rendered, and optional so an offer cached before it existed stays
usable. It exists because the 8.58 SAR badge and "only Amazon shows discounts" each cost a
full investigation to attribute, purely because a number arrived with no record of how it
had been chosen. An empty `strikethroughRejected` on a row that visibly has a discount is
the tell that the price selectors have gone stale.

### The cheapest badge compares only like with like

`isComparableOffer()` in `pricing.ts` is the one rule, shared by the server grid
(`withOffers`) and the live grid (`PriceSection`) — two copies is how the two
grids end up disagreeing about which card is green.

An offer competes for «السعر الأرخص» only if it is in stock, **exact-spec**, and
**new**. Amazon answered a 256GB query with `iPhone 16 (128 GB)` at 3,020,
correctly labelled as a variant, and then took the badge from Jarir's genuine
256GB at 3,599: the headline number on the page was for a product the shopper
had not asked for. Such rows are still *displayed* — a cheaper capacity is a
real option — they are only barred from the comparison **and from the saving
delta**, which must cover the same set or it quotes a difference between
incomparable rows.

With no exact-spec offer anywhere, `bestOffer` is null and no badge renders.
Withholding is correct when there is nothing valid to compare.

Comparability is decided **before** any ranking, so a variant row is never the
min, the max, or a member of a set a plausibility check runs on. Note the
outlier guard in `selectBest` is a different set entirely — it ranks candidate
rows *within one store's page*, before any of this — so the two never interact.

**The variant label names the attribute**: «سعة مختلفة: 128GB», from
`variantCapacity`. «نسخة مختلفة عن المطلوبة» said something differed without
saying what, so a 128GB unit read like a colour choice. Capacity is the only
axis `exactVariant` relaxes, so one field is the whole story.

### Condition: a graded unit is not a new one

Two detectors, because they fail on different shapes. `CONDITION_TERMS` catches
tokens — "(Renewed)", «مجدد». `conditionMarker()` catches the phrases the
tokeniser destroys, which is how AliExpress's
`هاتف iPhone 16 الأصلي الجديد بنسبة 97%` reached the UI at 3,467: it contains no
condition *token*, calls itself الجديد, and its entire signal is «بنسبة 97%» —
a number-plus-percent pattern that splits into `بنسبه` + `97` and vanishes. A
listing that has to state a percentage of newness is not new.

A query naming a condition wants it, and suppresses the rule.
`CONDITION_ALLOW_REFURBISHED` (default **false**) is the operator override; with
it set the row survives, is tagged `condition: "refurbished"`, carries a visible
«مجدد» badge, and is excluded from the cheapest set exactly like a variant.

### A discount code is public, so it is a `NEXT_PUBLIC_` variable

`DiscountCodeNotice.tsx` renders a copyable promo code above the price, on the
cards of stores that have one — today `noon`, from
`NEXT_PUBLIC_NOON_DISCOUNT_CODE`. Unset renders **`null`**: no container, no
margin, so every other store's card is unchanged byte for byte.

**The prefix is load-bearing, not a habit.** The live grid (`LiveStoreCard`) is a
client component, so a server-only `NOON_DISCOUNT_CODE` would show the code on
the cached grid and omit it on the live one — the same offer in two shapes, which
is the exact defect `PriceBlock` and `OfferNotes` were extracted to prevent. A
promo code ships in the HTML either way, so there is nothing to protect by
keeping it server-side and no reason to thread a prop through five components.
Adding a store is adding a line to `CODES`, and the access must be a **literal**
`process.env.NEXT_PUBLIC_…`: Next inlines those at build time, and a computed
`process.env[name]` is `undefined` in the browser — indistinguishable from unset.

Three things the notice does not do, each deliberate:

- **No percentage, no conditions, no expiry.** «كود خصم» is a claim the shopper
  can check at checkout; «خصم 20%» would be one we cannot support from here.
- **No colour of its own.** Dashed border on `--surface-muted`, 11px, `text-muted`
  label with the code at full `--text`. Green and «السعر الأرخص» stay reserved for
  the cheapest offer; this is a hint beside the price, not a second CTA.
- **No confirmation it did not earn.** `navigator.clipboard.writeText` rejects on
  an insecure origin or a denied permission, and the catch stays silent rather
  than showing «تم النسخ» over a copy that never happened.

**The label truncates; the code never does.** Five cards across a 1280px grid
leaves each ~148px, and one `truncate` on the whole line clipped the code itself
to «…OSE» — a code that cannot be read, typed or verified. The label is
`min-w-0 truncate` and the code is `shrink-0`. The store name was dropped from
the label for the same reason: it is on the badge two rows above, and spending
40px repeating it is what made the code clip. It stays in `aria-label`, where
there is no width to run out of.

Zero layout shift is structural rather than reserved: the notice is in the same
paint as the price, and «تم النسخ» **replaces** the label inside a full-width,
one-line box at a fixed `leading-5`. Measured over CDP at both widths, with the
code set and unset: **390px CLS 0 → 0, desktop 0.0259 → 0.0259** (same
run-to-run band of 0.0239–0.0259 in both configurations), and the button
rectangle is 294×30 before the click and 294×30 after. The noon card grows
215px → 253px at 390px, in an 844px viewport, so «اشتر من نون» cannot leave the
card's own fold; the price grid on a results page already started below 844px
before this existed.

### Cache age is part of the price

`toOffer` read `hit.entry.fetchedAt` and threw it away, so the server grid could
not render an age and «تحديث الأسعار» had to be clicked *twice* — once to fetch
(returning the same cached price, now via `/api/prices`, which does carry
`ageMs`) and once to actually refresh. The age looked like a reward for
interacting. It is now on the `StoreOffer`, from the same lookup — no second
read — and the button always forces.

Relative times render only after mount. `mounted` is threaded
`PriceSection → PriceComparison → StoreCard` rather than re-derived, because the
server and the browser compute «منذ 21 ساعة» against different clocks.

`OfferNotes` in `StoreCard.tsx` is shared with `LiveStoreCard`, and the discount
pair (struck price + «خصم N%») is now identical markup in both. The live grid
used to render neither: `LiveResult.offer` declared only
`{name, price, inStock, exactVariant}`, so `wasPrice` survived the scraper and
the API and died at the client type boundary. One offer rendering two shapes
reads as unreliable even when the number is right.

### The savings badge is not the price

AliExpress answered `Anker PowerCore 10000` with a leaf node reading
**`وفّر 123.77ر.س.`** — "save 123.77" — and `findPriceByShape()` quoted it. The
listing's own href said `pdp_npi=…!SAR!281.29!157.52!…`, and 281.29 − 157.52 =
123.77 exactly: the number shown was the discount on a 157.52 item. It is the
cheapest number on the row, so it always wins «السعر الأرخص».

`PRICE_ONLY` did not stop it — the regex allows six leading non-digit characters
for a currency mark, and `وفّر ` is five. Three guards now, in order:

1. **`pdp_npi` beats text parsing.** `structuredPriceFromHref()` reads
   `<n>@dis!<currency>!<original>!<discounted>` off the product link. Structured
   data cannot be confused with the badge beside it, and it carries the currency
   and the real `wasPrice` too. Keyed on the parameter name, so it simply does
   not fire for stores that do not emit it. Note the marker field is `6@dis`, not
   a bare `dis` — matching the whole field finds nothing.
2. **`SAVINGS_TEXT` / `SAVINGS_SELECTOR` disqualify the element**, exactly as
   `STRUCK_PRICE_SELECTOR` does — not a score penalty. Applied in **both**
   `pickPrice` and `findPriceByShape`: the hole was found on the shape path but
   a configured selector can land on a savings badge just as easily. The parent
   is consulted only when its text is ≤60 chars, so a card that advertises a
   sale somewhere does not lose its real price.
3. **An arithmetic warning.** If the chosen price is the *smaller addend* of a
   triple on the row (`123.77 + 157.52 = 281.29`), it is logged with every
   candidate. Direction is what makes it usable — the correct price is an addend
   too, just never the smaller one. A warning, not a rejection: three unrelated
   numbers can add up by coincidence.

**The price-sanity floor would not have caught this, and must not be lowered to
try.** 123.77 / 281.29 = **0.44**, well above the 0.25 floor — the savings on a
44%-off item is not an implausible price for that item. Any floor low enough to
reject 0.44 sits above a genuine 60%-off sale (0.40) and would start rejecting
real bargains. The floor is for a *different* class of error (the 8.58 SAR parts
listing at 0.002) and it still catches that. Pinned in `test-scrape.ts` with the
exact probe text.

### Discounts are the store's figure or nothing

`wasPrice` is only the pre-discount price the **store itself** publishes, and only when it is
genuinely higher than the selling price. Never computed.

- **Amazon** — struck-through basis price on the search row.
- **noon** — `_sellingPrice` is already the *discounted* figure. Two traps: React hydration
  comments sit between the tag and the number, and the hashed class **contains digits**, so
  "first number after the marker" returned `1` from `1g0br`. Both still apply; the class
  names have since moved (see below), which is why the extractor reads by semantic prefix
  scoped to `data-qa="plp-product-box-price"` and not by any single class:

  ```html
  <div data-qa="plp-product-box-price">
    <div class="_sellingPrice_1o2w0_13"><strong class="_amount_1o2w0_59">2,299</strong></div>
    <div class="_preReductionRow_1o2w0_74"><span class="_oldPrice_1o2w0_85 strikeThrough">2,999</span></div>
  ```

  `_productPrice` (the old current-price class) and `_preReductionPrice` (the old was-price
  class) now appear **zero times** in a real response. The first cost every noon price; the
  second silently dropped every noon discount.
- **Jarir** — ~~its search API has exactly one price field~~ **wrong, and it cost 43.9% of
  Jarir's rows a price that was too high.** The row's `price` is the *pre-discount* figure;
  the price Jarir charges is `GTM_final_price`, and the search payload has carried it all
  along. Read from `metadata.additionalDataToReturn` by `finalPriceFromJarirBlob()`, with the
  list price becoming the struck `wasPrice` — so Jarir shows a discount on the **search**
  path now, and needs no known SKU for it.

  Verified over all 244 captured rows with no exceptions: `price - GTM_product_save ===
  GTM_final_price` on the 107 carrying a save, `price === GTM_final_price` on the 137 where
  `GTM_product_save` is `""`. Every row carries the field. Measured effect: 107 rows repriced
  downward, mean overstatement **29.6%**, worst **61.7%** (an Odyssey G6 at 3,649 against
  1,399 charged); 10 selected offers changed, **0 cells lost** to the sanity floor.

  **Why the original audit could not have found it, which is the part to keep.** That audit
  said "verified across 30 products and all 47 metadata keys" and it was *correct*: there are
  47 keys and `price` is the only price-like one. The discount is **not a key** — it is inside
  `additionalDataToReturn`, a **JSON string**, one `JSON.parse` deeper than any key
  enumeration reaches. A field nested in a stringified blob is invisible to the exact
  technique that proved it absent, so "I enumerated the keys" is not evidence a field is
  missing. **Re-parse string values that start with `{` or `[` before concluding anything is
  absent.**

  The other three stores were swept for the same shape with a scanner that descends into
  stringified JSON, and it was **positive-controlled against this very field** before its
  negatives were believed — the first two versions of it silently found nothing, including in
  Jarir. Result: `extra` publishes only `price`/`wasPrice` on a row; `noon` and `amazon` carry
  **no embedded JSON prices at all** (their prices are markup-only), and amazon's `low-price`/
  `high-price` are the price-filter slider's URL parameter names, not offers. One bound worth
  stating: eXtra returns exactly the eight fields we ask for in `fields=`, so a promotional
  field we have never requested could not appear in any capture. Closing that needs a live
  `fields=*` probe, which has not been spent.

**The struck price is now rejected by the markup that struck it**, not by per-store sale
selectors. `pickPrice()` skips anything inside `<del>`, `<s>`, `[data-a-strike]`, or a class
matching `strikeThrough` / `lineThrough` / `oldPrice` / `wasPrice` / `preReduction` /
`a-text-price` — `[class*=…]` so build-hashed names like `_oldPrice_1o2w0_85` still match.
Only Amazon ever got this right, and only by the accident that its current price sits under
`.a-price .a-price-whole` while the original is `.a-text-price`, tried in that order;
everywhere else the chain could land on either number. Selection is still "first non-empty
selector wins", so the per-store chains are unchanged.

When a row yields two or more distinct prices and the chosen one is **not** the lowest,
`pickPrice` logs `[scrape] multiple prices, chose higher` with every candidate. Silent
mis-selection is what kept this invisible: a wrong price looks exactly like a right one.

### Streaming (`/api/prices?stream=1`)

Stores answer at wildly different speeds — Jarir ~340ms, a blocked store only after its full
8s timeout. Returning one object made every card move at the pace of the slowest.

The endpoint emits **NDJSON**: `start`, one `result` per store as it answers, then `done`.
`PriceSection` paints each store on arrival and shimmers the rest. First price at ~413ms, all
four by ~1.9s. NDJSON rather than SSE because the payload is one-way and the client is
`fetch`.

The non-streaming shape is unchanged and still the default; `fetchPricesFromStores` gained an
`onResult` callback rather than a new return type.

While streaming, the cheapest badge is provisional and the UI says so («بانتظار بقية
المتاجر…»). Silently re-ranking under the shopper would be worse.

### Pacing and back-off (`rateLimiter.ts`)

Pacing is **per store**: Jarir 2.5s (a few KB of JSON, robots asks only `Crawl-delay: 1`),
noon 5s, Amazon 9s, AliExpress 12s — the last two both refused us during testing.
`SCRAPE_MIN_INTERVAL_MS` raises the floor for every store and can only slow things down.

Back-off is **graduated by cause**. A flat hour treated a two-second blip like a bot-check
page and took a working store offline for a whole session:

| cause | wait |
| --- | --- |
| bot-check page (`blocked`) | 60 min |
| broken selectors (`parse-error`) | 30 min |
| 429 / 503 | 10 min |
| timeout / network | 90s |

Escalates on repeats, capped at an hour. `SCRAPE_BACKOFF_MS` overrides all of it with one
flat number, which is rarely what you want — it is commented out in `.env.local`.

Transient failures get **one in-slot retry** before counting at all, because connection
failures to these hosts arrive in bursts. HTTP statuses and bot-check pages are never
retried — those are answers.

### Traps that produce a silently empty page

- **In-memory state must go through `globalStore.ts`.** Next gives route handlers and RSC
  rendering separate module registries, so a module-scope `Map` becomes several. This showed
  up as `/api/prices` caching a price and the page still rendering empty. Worse for the rate
  limiter: two instances means two independent windows, i.e. double the request rate.
- **Stores throttle with a 200.** Amazon returns a ~2 KB body containing only `&nbsp;` — no
  CAPTCHA, no error status. `looksBlocked()` catches it, gated on zero items found so a
  small-but-valid page is not misreported. Without it the block was cached as "no match" for
  six hours.
- **Zero items means broken selectors, not "no stock"**, and is counted as a failure so
  back-off engages. Distinct from "items parsed, none matched", which is legitimate.
- **The client paces on `chargedRateLimit`**, not on "did we hit a store". Those diverge when
  every store is backing off — the server charges a slot while the client sees no network use
  — which produced a page-wide 429 storm. A 429 is retried once, not surfaced as an error.
- **`<body>` carries `suppressHydrationWarning`.** Browser extensions (Bitdefender's
  `bis_register`, `__processed_<uuid>__`) write attributes before React hydrates. Suppression
  applies one level deep, so genuine mismatches inside components still surface. Check the
  diff for those names before assuming the bug is yours.

### The nine failure modes are distinguishable — read `status`, then `detail`

`[scrape.span]` logs one JSON line per lookup, and `status` already separates
every mode that produces an identical empty cell in the UI: `no-match`,
`parse-error`, `blocked`, `robots-disallowed`, `backoff`, `timeout`,
`network-error`, `http-error`, `load-shed`. A block is not a fetch failure is
not an open circuit, and the log says which.

What `status` could **not** carry is the split *inside* `no-match`, which
`audit:probes` measures as two thirds of every empty cell: 50 rows all losing
to one guard is a matcher problem, 50 rows of unrelated stock is the store not
stocking it, and they need opposite fixes. `detail` was computed at every one
of those sites and simply never made it into the span. It is logged now and
states the row count (`"48 html rows, none matched"`), so the two are one field
apart.

### Silent degradation — where a failure still produces an empty result

Audited across `src/`. Most catch blocks are correct: a UI convenience
(clipboard, search history), an input guard that fails closed (`canFetch` on a
malformed URL, `isSafeHttpUrl`), or a documented non-failure (an aborted fetch).
Four were **parsers going quiet**, which is the class that runs for weeks —
the stale noon "unreachable" note cost two investigations, and noon's markup
moving twice showed up as prices going to zero rather than anything erroring:

| site | what went silent |
| --- | --- |
| `embeddedJson.ts` `parseScriptJson` | found the script tag, could not parse it |
| `embeddedJson.ts` brace walker | balanced braces that are not JSON |
| `noonExtract.ts` `namesFromLdJson` | an `ld+json` block skipped |
| `PriceSection.tsx` NDJSON reader | a malformed stream line skipped |

All four now `console.warn` with a length or the offending text, and all four
still degrade exactly as before — the point is a trace, not a throw. The tell
they exist for: **we found the marker and could not use it**, which is a store
redesign, not an absent field.

### Prices fill in automatically

Once a store is enabled, each product card fetches when it scrolls near the viewport
(`IntersectionObserver`, 300px margin) through a shared client queue (`lib/priceQueue.ts`):

- **One at a time, paced at 5.2s**, matching the per-IP limit on `/api/prices`.
- **Only charged responses cost a delay.** A revisited page whose prices are cached fills
  instantly, because `/api/prices` skips the caller limit when every enabled store can answer
  from cache. Without that, 20 cached products would 429 nineteen times.
- **Off-screen rows are never fetched.**
- **Only the first `EAGER_PRICE_RESULTS` rows auto-fetch** (default 1, via
  `NEXT_PUBLIC_EAGER_PRICE_RESULTS`). Everything below keeps its «اعرض الأسعار المباشرة»
  button. Viewport-triggering alone bounds nothing on a short page — all four cards of a
  4-result page are visible at once, and each `/api/prices` call fans out to four stores, so
  that page was spending 16 store requests while the shopper read row one.

`autoFetch` comes from the server and is false when no store is enabled, so cards never poll
an endpoint that can only answer `disabled`.

### The queue is generational, not FIFO

`priceQueue.ts` used to be one module-scope `chain = chain.then(task)`. In the App Router
the module survives client navigation, so **the chain outlived the page that filled it**:
search "iPhone", let four cards queue, navigate back, search something else — and the new
search waited out every abandoned item at 5.2s each. Nothing could remove them, and nothing
told the server to stop either.

- Each page claims a **generation** (`beginPriceGeneration`, once per `PriceSection` mount).
- Dequeue is **newest generation first, oldest item first within it** — the page on screen
  always wins, while its own cards still fill top-to-bottom.
- Unmount calls `cancelPriceGenerationsBefore`, which **removes** older items rather than
  deprioritising them; their `/api/prices` call would still charge the caller limit and
  still ask four stores about a page that no longer exists.
- Caps: 8 items per generation, 45s max age. Both drop rather than run.

Measured: a new search now starts in **~60 ms** where three abandoned items previously cost
**3 × 5,200 ms**. Pinned in `test:pipeline`.

Two things that look like bugs and are not. The **first** queued item runs immediately —
that is the reported "only the first resolves", and it is correct; it starts before there is
anything to prioritise against. And an already-running item cannot be un-started, so after a
navigation the order is `old-1, new-1, new-2, old-2`: the guarantee covers work still
*queued*, not work already in flight.

### Cancellation is not a failure

`/api/prices` wires both `request.signal` and the stream's `cancel()` to one
`AbortController`, threaded through `fetchPricesFromStores` → `fetchStorePrice` →
`fetchFromStore` → `fetch` (combined with the timeout via `AbortSignal.any`).

Three rules, each load-bearing:

- **A cancelled fetch never touches the circuit breaker** (`reason: "cancelled"`, returned
  before the classifier). Without this the two defects feed each other: fast navigation
  aborts four fetches, two consecutive "failures" open the circuit, and every store goes
  dark for up to an hour — indistinguishable from the "no store returns a price" report
  this began as. Pinned: 20 cancellations leave the breaker closed.
- **A response already received is still cached**, even though the caller has gone. The
  store request was spent and the price is valid.
- **Aborting is refcounted per flight** (`flightAborts`). A single-flight hands every caller
  the *same* promise, so aborting because one caller left would cancel the fetch out from
  under the others. The fetch stops only when the last waiter goes. Note
  `addEventListener("abort", …)` does **not** fire on an already-aborted signal — that is
  checked explicitly, and missing it meant an abandoned request ran to completion anyway.

## Before you add a product or a word: four commands

Every defect above has the same shape — a rule that worked until a product
arrived it had never seen (`5G`, «ون بلس», `Logitech G`, `43"` vs `50 Inch`,
`2T` vs `2TB`, `i5` splitting into `i`+`5`). Each was found weeks late, by a
screenshot. These catch the next one on the commit that causes it.

```bash
npm run check:product            # the gate — also runs before test:scrape
npm run check:product -- iphone  # one product, or any id substring
npm run audit:vocab              # dead rules, tokenisation, bilingual table
npm run corpus:real -- --gate    # the standing bar: wrong count may not rise
npm run report:suspicion         # where the next defect probably is
npm run metrics:matcher          # the four numbers that must not move
npm run pin:skus                 # what can be pinned from captures already on disk
npm run audit:brandfield         # is the manufacturer a field, or only a word in the title?
npm run test:seo                 # which result URLs may be indexed + sitemap agreement
```

### The four shapes, and why listing them is worth more than listing the fixes

Nearly every defect in this file is one of four things. A new symptom is
almost never a new *kind* of problem, so the cheapest first move is to ask
which of these it is:

1. **The catalogue and the store write the same fact differently.** `43"`
   against `50 Inch`, `S25+` against `S25`, `2T` against `2TB`, `46mm` against
   `46 Smartwatch`, `Zf` against `Z f`. `normalize()` erases the mark that
   carried the distinction, both sides key different slots, and *absence is
   silence*, so nothing ever compares them. **Caught by:** the `notation` check
   in `check:product`. **Tell:** the product has no price on any store, and the
   two strings look identical when you print them.
2. **A word that names the product is read as something else.** `case` on a
   watch is an accessory word; `plus` in «ون بلس» is a model qualifier; `G` in
   `Logitech G` is a standalone letter; `Air` in `iPad Air` is a product line.
   The listing is a *perfect* match and one guard rejects it. **Caught by:**
   `corpus:real`, never the generated corpus. **Tell:** `try:store` names one
   rule, and the rejected title is obviously the right product.
3. **A vocabulary entry destroyed by tokenisation.** `5g`, `4g`, `i5`, `i7` —
   entries that have never matched once, because `tokenizeForMatch` splits
   every digit/letter run and the literal key is unreachable. Harmless if the
   rule then stays silent; the `5g` case was not, because the loose `5` went on
   *agreeing* with every other 5G phone. **Caught by:** `audit:vocab`
   round-trip. **Tell:** a rule with zero fires — see below.
4. **`identityPrefix` cut the title at the first comma.** Everything after it
   is invisible to the exclusion rules, which is what the prefix is *for* — and
   it is also why a TV's model code, a bundled mouse, and Jarir's entire spec
   list fall outside the identity. It hides defects as often as it prevents
   them: Jarir was the one store that could not show the watch-case bug,
   because its comma came first. **Tell:** the same query behaves differently
   on Jarir than on amazon/noon.

A fifth is not a matcher shape at all and is now the biggest single cause —
see **An empty cell is usually the store's answer**.

### `check:product` — seven checks, and what a failure means

Run it before adding a catalogue row; `pretest:scrape` runs it for you, so
`npm run test:scrape` cannot pass with a bad product.

| failure | what it means |
| --- | --- |
| **self-match** | the product does not match its own name. Dead data — an empty cell on every store. In practice always a `baseModel` the name never states. |
| **arabic-parity** | `nameAr` does not resolve to the product. **Latent exposure, not an active defect** — see below; it was a guaranteed empty cell only while amazon.sa answered in Arabic, which it no longer does. Usually a `baseModel` with no Arabic form. |
| **sibling** | it matches, or is matched by, another product of the same brand and family. A wrong price. Checked **both directions** against every peer, not one — the generated corpus only compares within a category, and the worst real conflations cross categories (`Galaxy S25 FE` ← `Galaxy Buds FE`). |
| **base-model** | the required token is a `CATEGORY_NOUNS` entry (`processor`, `pad`, `keyboard`), so every competitor in the category satisfies it, or it appears in neither the name, `nameAr` nor the keywords. |
| **under-specific** | the name matches itself but no listing that names the device it fits. See below — this is the one class self-match is structurally blind to. |
| **price** (warn) | `basePrice` is >3× or <⅓ its `category/type` median. Never displayed, but `explainPriceSanity` and `CATEGORY_PRICE_FLOOR` divide by it — a 10× typo does not show up as a wrong price, it shows up as a working guard going quiet. |
| **notation** (warn) | the name carries a mark `normalize()` erases with nothing to spell it out. This is the `43"` class: 85 products lost their screen size for weeks, and `S25+`/`S25` reduced to the same string. |

**The baseline is not an exemption list.** `check-product-baseline.tsv` holds
605 known failures, so the gate answers *did this commit make it worse*. Every
line is a product that will show a wrong or missing price somewhere. Shrink it;
never grow it to turn a run green. A baselined entry that starts passing fails
the run too (`FIXED`), so the file cannot rot.

**…and it stopped answering that question entirely for a while, over a line
ending.** `core.autocrlf=true` is set globally on the machine this repo is
developed on, so every TSV checked out grows CRLF endings, and every loader
split on `"
"` — which left a trailing `` on the last column of every line.
The baseline has two columns, so every key became `<id>|sibling`, nothing
matched, and the gate reported **KNOWN=0, NEW=626, FIXED=605**: it had stopped
comparing anything at all while still exiting non-zero, which reads as noise
rather than as a broken gate.

Whether a CRLF file breaks a gate is **pure luck** — it depends on whether the
last column happens to be one nobody reads. `real-corpus-truth.tsv` is equally
CRLF and survived only because its verdict is column 4 of 5 and a free-text
note absorbed the ``. Fixed at both ends: `.gitattributes` pins `*.tsv` to
LF (the cause), and every loader now splits on `/?
/` (the effect, because
a file hand-edited on Windows arrives the same way regardless).

### A name that matches itself and nothing a store sells

`apple-smart-folio-ipad` is «Apple Smart Folio for iPad». It passes
`self-match` at **1.00** and cannot match a single thing Apple sells: the real
product is `Smart Folio for iPad Pro 13-inch (M4)`, `Pro` is a
`MODEL_QUALIFIERS` entry the query never asked for, and `qualifier` therefore
rejects every listing in the category. Every guard is correct and the product
has no price anywhere.

**Self-match is structurally blind to this, and always will be.** It asks
whether a name matches itself, and the vaguer a name is the more certainly it
passes — the defect is a relation between the name and the *world*, so the
check needs a second, more specific string. The catalogue already carries one:
`fits` names the device, which is the word a store puts in the title. Appending
a fits entry to the name reproduces the real listing's rejection exactly.

**Read the rule name, not the count.** `qualifier` / `generation` /
`model-number` mean the listing is more specific about the same product —
genuine under-specificity, and an empty cell on every store that names the
device. `brand` means the fits entry is another manufacturer's device
(`UGREEN HDMI Cable` ← `PlayStation 5`), which is the third-party-case shape
recorded under **Knowingly unfixed** and not this class.

22 products fail today, all accessories, and they sit in the baseline. Note the
tension the check exposes rather than resolves: **"accessory names should not
embed the device model"** is a deliberate convention (see *Catalogue layout*),
and it is exactly what makes these unmatchable. The fix is therefore not
obviously "rename them" — teaching the matcher to read `fits` is the other
half, and neither is free. The check's job is to stop the class being
invisible.

### amazon.sa answers the English URL in English — the old premise is false

This file says in several places that amazon.sa answers an English URL with an
**Arabic** title, and treats that as the reason Arabic parity is urgent. It is
no longer true, and the stale note has already misdirected work once.

Measured across the five amazon captures in `tmp/captures`, including one taken
today: **237 rows, 0 with an Arabic title.** The `/-/en/` prefix does what it
says. The premise was accurate when `toLatinQuery` was written — the fix landed,
and the note describing the problem outlived it.

What follows from that, and what does not:

- **The 512 `arabic-parity` entries in `check-product-baseline.tsv` are latent
  exposure, not 512 empty cells.** No enabled store currently answers in Arabic,
  so no user-reachable path reads `nameAr` against a store title. They become
  live the moment a store starts serving Arabic titles, or an Arabic-titled
  store is enabled — which is why the entries stay in the baseline and the gate
  keeps counting them.
- **The bilingual rule for vocabulary stands unchanged.** Every defect it was
  written for — «ون بلس», `A17 برو`, «ابل واتش سيريز 10» — was real when it was
  found, and the site's own search, the catalogue and every `nameAr` are Arabic
  regardless of what a store returns. The justification is the product, not
  amazon's current locale behaviour.
- **Do not spend a live probe re-confirming this.** It is measured, on captures
  in the repo, and re-checkable offline.

### A vocabulary addition needs its Arabic form in the same commit

`audit:vocab` fails on an English entry with no Arabic counterpart, in any list
whose rule **compares** the query against the listing. Four English-only entries
have shipped green on an all-English suite and failed live in the language
amazon.sa actually serves. Write the Arabic assertion first.

A gap that genuinely cannot be closed goes in `vocab-exemptions.tsv` **with a
reason** — «جي تي» is two tokens against a one-token key, and that is a real
limitation. Recording it is not the same as tolerating it; an unrecorded gap
fails the run.

A list where the rule only asks "is this token in the set" (`CONDITION_TERMS`,
`ACCESSORY_TERMS`, `NOISE_TOKENS`, `CATEGORY_NOUNS`) needs no pair: an Arabic
member fires on an Arabic title by itself. That distinction is in the script,
and getting it wrong in the strict direction reports 70 working entries.

### A rule with zero fires is suspect until explained

`audit:vocab` counts every rule's rejections across the generated corpus and
every captured store row, and every vocabulary entry against the tokens of every
catalogue name, spec and captured title. Zero is not proof of a bug. It is a
question that always deserves an answer, and **three real defects have had
exactly this signature**.

Two kinds, and the first is the one that keeps recurring:

- **unreachable** — `tokenizeForMatch` splits the entry, so the rule reading it
  can never see it. `5g` and `4g` in `NOISE_TOKENS` and `i3`/`i5`/`i7`/`i9` in
  `COMPONENT_MARKERS` are still in this state today; each is handled by a
  workaround elsewhere (`networkTokenIndexes`, the `corei` special case) and the
  entry itself has never once matched. Recorded in `vocab-exemptions.tsv` under
  `roundtrip:`; a **new** one fails the run.
- **dead** — survives tokenisation but appears in no real text we hold. Mostly
  alternate spellings kept deliberately; read the list rather than trusting it.

### Three ways a rule read a spec as a model

All three came out of one 20-request sweep across the categories the captures
under-represented, and all three had the same signature: a **correct** row on a
**live** page, rejected by a rule doing exactly what it was told.

- **An ordinal is a generation.** amazon writes `2024 iPad mini (Wi-Fi, 256GB) -
  Blue (**7th** generation)`, and `modelSuffixes` read `7th` as a suffix the
  query never asked for — the `16e` rule. All eight genuine rows on the page
  went, the product's whole amazon presence. Nothing is lost by ignoring it:
  `7th` still tokenises to `7` + `th`, so `numberSlots` keys the 7 and the
  `6Th Generation` row is still rejected on `model-number`.
- **A spaced unit is not a designator.** noon writes `dyson V15 Detect Absolute
  Cordless Vacuum **0.77 L 660 W** V15`, and the `W` read as a standalone model
  letter. Only `w` and `l` are exempt, never `NUMERIC_UNITS` wholesale: that set
  contains `v`, and `v` is how Sony writes a camera generation — `Alpha 7 V`
  must keep rejecting an `a7 IV` query. The test is "the previous word **ends**
  in a digit", because each word is normalised alone and `0.77` arrives as
  `0 77`.
- **A colour or a form factor is not an identity.** `WD Blue SN580` required
  `blue` and eXtra answered with 49 *blue-coloured* products, a steam iron among
  them. `Samsung 990 PRO NVMe SSD` required `nvme`, which Jarir's own listing
  does not print. `check:product` now rejects that class as well as
  `CATEGORY_NOUNS`; it flagged 24 products on the first run.

Two shapes worth carrying forward. **Accidental cover is not cover** — twice
here a rule was the only thing rejecting a defect it had no business knowing
about (`10th` rejecting a Magic Keyboard Folio, `compact` rejecting a SmallRig
handgrip), and fixing the rule exposed the real hole underneath. Expect one and
budget for it in the same commit. And **a store's own search is a bigger source
of empty cells than the matcher**: of 20 probes, **8 were class (d)** — the
correct row was simply not on the page — against 3 over-rejections and 3 wrong
selections. Read `try:store` before assuming a guard is at fault.

### `keyboard` must never enter `ACCESSORY_TERMS` — measured

It looks like the fix for a third-party keyboard case answering Apple's Magic
Keyboard, and it destroys the category. `runSearch` routes an accessory-intent
query to **accessories only** (`pool = accessories.length > 0 ? accessories :
devices`), so any query containing the word stops returning devices the moment
one accessory matches:

| query | today | with `keyboard` in the set |
| --- | --- | --- |
| «keyboard» | 28 device keyboards | **2 accessories, 0 keyboards** |
| «كيبورد» | 28 | **3 accessories, 0** |
| «لوحة مفاتيح» | 28 | **2 accessories, 0** |
| «logitech keyboard» | 9 | **1 accessory, 0** |
| «apple magic keyboard» | 2 devices | **1 accessory, 0** |

The plainest query a shopper can type would return no keyboards at all. Three of
ten test queries survive, and only by the fallback firing when no accessory
scores — that is luck, not design. The cost is the primary navigation path for a
28-product category; the benefit was two matcher rows.

**The type group in `PRODUCT_LINE_GROUPS` is the right lever and costs nothing
here**, because it is read only by the matcher and never by site search. That is
the general shape: a word that separates two *listings* belongs in the matcher's
vocabulary, and only a word that describes what a *shopper is asking for*
belongs in `ACCESSORY_TERMS`. Measure the routing before adding to that set —
`runSearch(q, {}).matches` is one call.

### An empty cell is usually the store's answer, not the matcher's fault

`npm run audit:probes` classifies every capture taken **with that product's own
query**, which is the case `diag:empty` correctly calls undecidable for an
arbitrary capture and which is decidable here. Measured over 37 probes, **15
produced no accepted row**, and the split is not what the guard-by-guard
debugging of this file would predict:

| | n | ours? |
| --- | --- | --- |
| store does not stock it — page of on-brand near-neighbours | 10 | no |
| store's search returned unrelated stock | 3 | measured below |
| store's search ranked accessories over the device | 2 | yes, but not via the query |

**Shortening the outbound query was tested and made it worse, 3 times out of 3.**
`WD Blue SN580 NVMe SSD 1TB` → 49 rows of *blue-coloured* products; the shorter
`WD SN580` → 45 rows of **water dispensers**, because eXtra reads `WD` as one.
`Dell UltraSharp U2723QE 27" 4K` → 5 monitors; `Dell U2723QE` → 1 HP desktop.
`Samsung 65" Neo QLED 4K QN90D` → 48 televisions; `Samsung QN90D` → 2, both
8K and neither 65". The long query is the better query at every store tested,
and an off-topic page is mostly what these engines return when they have **no
match at all** — so two of the three "search missed our query" cells are really
"not stocked", and the third is unresolved.

The genuinely unreachable case is the accessory flood, and no query text fixes
it: amazon answers `Apple AirPods Pro 2 (USB-C)` with 46 rows of which 19 name
no accessory type and **not one is an AirPods Pro**. noon answers `Xiaomi Pad 7
128GB` with 48 rows of which exactly **one** is a tablet, and that one is the
Pro at a different capacity. Both stores sell the product.

**The lever for those is `store-skus.ts`, not the matcher and not the query.**
A known SKU calls the product page directly and every search-path failure mode
becomes structurally impossible — which is what `discover:skus` exists to fill.
Before opening a guard because a cell is empty, run `audit:probes`: two thirds
of empty cells are a store not carrying the product, and no rule change reaches
them.

`audit:probes` also prints **store-search coverage** — of the products actually
probed, how many the store surfaced at all — per store and per category. The
denominator is *probes, not the catalogue*, and that is the honest bound: "what
fraction of 681 products does amazon surface" is not answerable from disk and
costs ~2,700 requests to answer live. Currently 22 of 37 probes surfaced
(amazon 6/7, extra 5/7, noon 7/12, jarir 4/11). Several categories have one
probe; a rate over a sample of one means nothing, which is why the `probes`
column is printed beside it.

### Pinning is the structural fix, and the truth file is what makes it safe

`npm run pin:skus` reports which SKUs can be pinned from evidence **already on
disk** — no store is contacted. It replays `explainSelection`, the production
selection path, at the production row cap, so a pin is the row the pipeline
would actually have chosen.

Measured over the 37 captures: **69 pinnable, covering 61 distinct products.**
The rest of the reachable set is 27 hand-rejected, 26 variant, 4 low-confidence
and 1 conflict. Only 128 of the 2,724 grid cells are reachable from disk at all
— captures are the bound, not the matcher, and pinning the whole catalogue is a
2,724-request spend and a ban-risk decision rather than a code change.

**The load-bearing part is that `confidence: high` is not correctness.** The
first run of this report offered to pin amazon's `Sony Alpha A7 III` as
`philips-243v7-24` and noon's `Colorful RTX 4070` as two different cards — all
at `high`, because the confidence rule asks whether the listing *stated* a
brand, family and code, not whether it is the product. Cross-checking against
`real-corpus-truth.tsv` moved 27 cells out of "pinnable", and a wrong pin is
the worst thing in this project: permanent, invisible, and it defeats the
search path that would otherwise have self-corrected. **Never pin the matcher's
own verdict.** A row nobody has classified is reported as `unverified`, not
pinned.

### Rank a rule by products affected, not by cells

`audit:vocab` and the rule×category table both *count* rejections, and a raw count
is dominated by page size: one 50-row capture multiplies cells without touching
how many products are actually blocked. Read the same data by **distinct products
affected** and the ranking changes — tablets' `qualifier` is 344 cells and 13
products, laptops' `base-model` is fewer cells and **60 products**, which is the
largest real cell in the table. `audit:coverage` ranks by products for this
reason; a cell count answers "how noisy", a product count answers "how much of the
catalogue cannot be priced".

Related: a category with **zero classified rows** has an unknown wrong-rate, not a
zero one. Four of the fifteen are in that state, so the headline rate is measured
on eleven.

### Never conclude absence from truncated output

Three wrong diagnoses in this project came from reading the first five rows.
Every tool here prints `showing N of M`, and `corpus:real -- --accepted` prints
whole titles. If a report says a rule never fires, check the tool is measuring
the same thing the app runs — counting through `explainMatch` instead of
`scoreMatch` reported `no-identity` and `low-score` as zero-fire, which looks
exactly like the real defect.

### Two corpora, and the real one is the headline

`corpus:matcher` generates both sides from the catalogue, so it can only test
vocabulary the catalogue already contains — and it missed **every** defect
listed in this file. `corpus:real` reads the same matcher against real captured
store titles, with their commas, third-party sellers and bundles.

```
generated   1295 cases,   6 wrong   (sibling conflations)
real       48776 cases, 314 accepted, 101 of 357 classified wrong
            1187 real store titles across 40 captured pages
            amazon 52/106 · noon 28/115 · extra 14/75 · jarir 7/61
```

**A case is not only a row that names the product.** The filter was "carries
the product's `baseModel` or its brand word", and a listing stating **only a
rival brand** carries neither — so the entire unknown-brand class was outside
the corpus by construction. All three live TV rows that prompted the brand work
were invisible to the gate while being wrong prices at `high` confidence:

```
case?  NO  <- "Skyworth, 55 inch, QLED 4K Google TV"   accepted, 1899 SAR
case?  NO  <- "Haier 55" Smart TV, 4K QLED, 60 Hz"     accepted, 2999 SAR
case?  NO  <- "inch QLED 4K 55 Smart TV 55E7Q,HSR"     accepted, 1499 SAR
case?  YES <- "Samsung 55 Inch QLED 4K Q60D Smart TV"
```

A row is now also a case when it shares **three or more** of the product's
non-brand, multi-character name tokens. Measured: `N>=2` costs 35k extra pairs
to buy 4 accepted rows, `N>=4` misses two of the three. The filter stays pure
tokenisation — no conflict check — so the corpus still cannot be filtered by
the rules it tests, but it *is* coverage-shaped, and that bias must never be
allowed to become `coverage()` itself or the corpus agrees with the matcher by
construction.

**A gate that cannot see a defect class is worse than no gate**, because it
gets quoted as evidence that the class does not exist. When a defect arrives by
screenshot rather than by a red run, fix the measurement before the matcher —
otherwise the fix is unverifiable in exactly the place it matters.

The rate **rose** from 24.7% while the matcher got better, and that is the
measurement working. The 24.7% was 11 categories; the 30.4% is 15. Four
categories had zero classified rows and therefore an unknown rate, not a good
one — `audit:coverage` prints which. Never compare two rates across different
capture sets; compare a before and an after on the *same* set, which is what
`corpus:real --diff` is for.

The same thing happened again, twice over, when the case filter widened and
three TV captures landed: `77 → 105` wrong with no matcher change at all. Both
moves are measurement catching up. **TVs are the worst category in the
catalogue** — 42 accepted rows, 34 of them wrong before the brand fix — and
they read as clean for as long as they did because one eXtra page was the
entire TV evidence base.

The gate prints **per-store** wrong rates now. "No store may worsen" is a
per-store promise, and a total can hide a trade between two of them.

Report both counts on every change. A rule that lowers the generated count while
dropping a real cell is a regression with every suite green — subject to the
amendment in **Coverage may fall**. `corpus:real` grows by copying a probe into
`tmp/captures/<store>-<slug>.html`; classify the newly accepted rows with
`corpus:real -- --accepted`, merge them with `corpus:real -- --append-truth
<file>` (additive and idempotent — an existing verdict is never overwritten),
and never seed that file from the matcher's own verdict.

### The real corpus is the standing gate — how it avoids the rate trap

```bash
npm run corpus:real -- --gate            # the bar. Runs in CI.
npm run corpus:real -- --write-baseline  # after reading what changed
```

Three things make it a gate rather than a number:

- **It diffs case by case against a committed baseline**, never a stored rate.
  A raw count is not comparable across capture sets: one added 50-row noon page
  adds wrong cases with no rule changing, which is exactly how the headline rate
  "rose" 24.7% → 30.4% while the matcher got strictly better. Added and dropped
  cases are reported separately instead of being counted.
- **Both sides are judged against *today's* truth.** Reading `expect` out of the
  baseline made *classifying a row* fail the gate — a case counted as not-wrong
  while `?` and wrong the moment a human marked it — which penalises the one
  activity the whole mechanism exists to encourage.
- **It watches the accepted count too.** The case-by-case diff structurally
  cannot see over-acceptance: newly accepted rows are *new keys* and fall
  outside it. Measured — dropping `SEARCH_MIN_SCORE` to 0.30 produced 412 newly
  accepted rows and `HARMFUL=0`, and the gate said OK. Raising it to 0.95 was
  caught (`HARMFUL=37`, while the wrong count *fell* 77→62, which is also why a
  bare threshold would have passed it). So the baseline stores the accepted
  total and compares it whenever the capture set is identical. Without this the
  gate watched only the direction that produces empty cells and ignored the one
  that produces wrong prices.

**`tmp/` is gitignored, so the extracted titles are committed and the raw pages
are not** (`real-corpus-titles.tsv`, 180 KB, against 22 MB of HTML). Before
that, this corpus could only be a gate on the machine that took the probes: run
anywhere else it found zero captures, produced zero cases and **passed green
having measured nothing**. If the gate ever goes quiet, check that file first.
Captures still win when present — that is how a new title enters — and
`--write-baseline` refreshes both together so they cannot drift.

The baseline stores only the cases the gate can fire on (classified or
accepted: 329 of 36,881) and records **per-category coverage in its header**, so
a future session can see which categories its numbers do not cover. A category
with zero classified rows has an *unknown* wrong-rate, not a good one.

## Launch-traffic settings, and when to revert them

These are loosened on purpose for a low-traffic launch where concurrent-user ban
risk is near zero. Every one is env-configurable; the table is the trigger to tighten.

| setting | launch default | revert to | when |
| --- | --- | --- | --- |
| `FETCH_MAX_HOSTS` | 4 | 2 | sustained concurrent searches — four hosts hit inside one 50ms window stops looking like a person once many users overlap |
| `STORE_TIMEOUT_MS` | 6000 | 8000 | `timeout` appears in `[scrape.span]` for stores that used to succeed |
| `SCRAPE_INTERVAL_<STORE>_MS` | per-store config (9s/5s/2.5s/12s) | — | see below |
| `CACHE_READ_BUDGET_MS` | 1000 | 400 | after moving Redis into the deployment's region |

**`SCRAPE_MIN_INTERVAL_MS` cannot loosen anything.** It is a floor
(`Math.max(configured, floor)`), so it only ever slows a store down, and all four
stores are configured above any value you would set it to. The knob that actually
changes pacing is `SCRAPE_INTERVAL_AMAZON_MS` and friends. The per-store defaults
are evidence, not guesses — amazon served bot-check shells after ~10 quick
requests and aliexpress blocked us twice during testing — so lowering those two
is the most likely way to get blocked.

**The cache read budget is a symptom.** The configured Upstash instance is not
co-located with the app: a full-page `MGET` is ~290ms in steady state, and the
first calls in a fresh process run 863ms → 446ms before settling, which is why
`instrumentation.ts` warms the connection three times at boot. Moving Redis into
the deployment's region makes the read ~10ms and this whole section moot.

## Constraints to preserve

- **Scraping is not a code decision.** Each store's ToS restricts it; it needs legal review
  before shipping (see `README.md`). The pipeline ships disabled — do not flip a `SCRAPE_*`
  flag on someone's behalf, and do not add a default that turns one on.
- **The user-agent identifies the bot; it is not for evading blocks.** If a store blocks you,
  that is an answer. `UA_POOL` exists so a default install doesn't look like a malformed
  client, not to get around a 403.
- **`externalId` only ever comes from a real URL** (`/dp/<ASIN>`, a Jarir slug) or a
  hand-verified entry. A fabricated SKU sends shoppers to a hard 404; `undefined` correctly
  degrades to a store search.
- Product images are locally generated SVG data URIs (`productImage()`) and store "logos" are
  brand-coloured initial chips — real assets need rights from each store. **A store's own
  photo is now renderable but ships off**: see *Store photos are a flag* below.
- Outbound links carry `rel="nofollow sponsored noopener"` and the footer shows the Arabic
  affiliate disclosure, required by Amazon Associates.
- Results pages set `robots: { index: false }` — **except the fifteen category landings**,
  see *The indexable surface* below. Free-text, filtered and paginated result URLs are
  unchanged.
- An affiliate tag still holding `ADD_YOUR_…` is treated as absent; `cleanUnresolved()`
  strips the empty `tag=`. Each store's fallback search URL lives in **three** places that
  must stay in sync: `FALLBACK_SEARCH` in `affiliate.ts`, `.env.local`, `.env.example`.

## The indexable surface, and the one exception to results-are-noindex

Everything Google reads is built from `SITE_URL` in `src/lib/seo.tsx`. **Set
`NEXT_PUBLIC_SITE_URL` before launch.** Unset it falls back to
`http://localhost:3000`, and the failure mode is not an error — the site
happily serves `<link rel="canonical" href="http://localhost:3000">` to a
crawler, i.e. tells Google its real address is the crawler's own machine. On
Vercel the project's production URL is used, so a preview canonicalises to
itself instead of to production.

`metadataBase` is the line the rest depends on: without it Next emits
`og:image` and `canonical` as **relative** paths, which every crawler and chat
preview resolves against its own origin.

**Canonical is set per page, never in the root layout.** Metadata is
shallow-merged down the tree, so an `alternates.canonical` on the layout is
inherited by every page that forgets to override it — and the pages most likely
to forget are the result URLs, which would then all declare themselves to be
the home page.

### The exception, and the path check that is the whole guard

"Results pages set `robots: { index: false }`" exists because this route can
mint a URL for every string a shopper types — an unbounded set of
near-identical pages. That reason does not reach the **fifteen** URLs the home
page's own category tiles link to: a fixed, enumerable set, each a real
listing. So `categoryLanding()` in `src/lib/seo.ts` allows indexing only when
**all** of these hold:

1. a known `category`, **and**
2. the path segment is **that category's own Arabic label**, and
3. no `brands` / `min` / `max`, and
4. page 1.

**Condition 2 is the guard, and the first cut of this shipped without it.**
`?category=` is crawler-supplied and the path segment is free text, so
`/results/<anything>?category=smartphones` passed every other test, rendered
the same fifteen listings, and **canonicalised to itself** — the unbounded
indexable set the constraint exists to prevent, reintroduced by the very
exception meant to be narrower than it. The property being protected is
*enumerability*, so every condition is an equality against the enumerated set
rather than a shape the URL happens to have.

`categoryLanding` returns the `Category`, not a boolean, so the caller builds
the canonical from `categoryUrl()` too. **A canonical re-derived from the
incoming request can only ever point at itself**, which is what made the bad
URLs self-canonicalising; deriving it from `CATEGORY_LABELS` makes that
impossible rather than merely fixed.

**Three files must name the same URL** — `sitemap.ts`, the home page's tiles,
and this canonical — or the sitemap advertises pages whose own markup says
`noindex`. All three call `categoryUrl()` in `products.ts`; there is one
spelling, and `test:seo` asserts every sitemap URL is one `categoryLanding`
accepts.

`npm run test:seo` pins it and is **positive-controlled**: deleting condition 2
turns exactly the four trap assertions red. Verified live on all four shapes —
landing → canonical + `ItemList`, no `noindex`; the trap URL, `&page=2` and
free-text → `noindex, follow`, no canonical.

### `Disallow` and `noindex` are alternatives, never a pair

The first cut of `robots.ts` disallowed `/*?brands=`, `/*?min=`, `/*?max=` and
`/*?page=`. Wrong twice over.

It does not match: `?` is a **literal** in robots.txt, not a wildcard, so
`/*?page=` matches `…?page=2` and never `…?category=x&page=2` — the only form a
paginated URL takes here, since pagination lives inside a filtered view.

And had it matched it would have been worse. Those pages carry
`robots: { index: false }`, and **a crawler forbidden to fetch a page can never
read the `noindex` on it** — the URL stays indexable from an inbound link, with
no snippet and no way to remove it. The meta tag is the mechanism, so crawling
has to stay open for it to be seen. `robots.ts` disallows `/api/` and `/go/`
only. `/search` is crawlable on purpose: it is a 308, and blocking a redirect
strands whatever still links to the old path.

### `lib/seo.ts` holds no JSX, and that is a constraint

`JsonLd` lives in `components/JsonLd.tsx`. The suites in `scripts/` run under
plain node, which strips types but **cannot parse JSX**, so one component in
`lib/seo` made the whole module — `categoryLanding` included — impossible to
import from a test. `scripts/ts-hooks.mjs` resolves `.ts` only, and teaching it
`.tsx` would not help: the parse is what fails, not the resolution. Logic in
`lib/`, JSX in `components/`.

### Structured data is generated from the page's own strings

`listingLd()` builds `Product`/`AggregateOffer` from `bestOffer` — the same
number «السعر الأرخص» is computed from — and **omits `offers` entirely for a
product with no fetched price**. A price in markup that is not on the page is a
policy violation and is the invented-price failure this project deleted a whole
code path to avoid.

Same rule on `/about`: the four Q&A sections and the `FAQPage` markup are
rendered from one `FAQ` array. They were about to be two copies of the same
prose, which is the drift defect this file keeps recording — the split price
grids, `isComparableOffer`.

### The OG card is Latin by construction

The old note here said `og:image` was impossible because `next/og` ships Latin
faces only and «قارِن» would render as tofu. That was right about the fonts and
wrong about the options: `opengraph-image.tsx` renders a card that **contains
no Arabic string at all** — a mock price comparison, four store chips, Latin
numerals — so it cannot break that way. The `og:title` beside it is still
Arabic. Swap for an Arabic card when a licensed Arabic face is bundled; only
`fonts` on the `ImageResponse` options changes.

## Store photos are a flag, and the flag is about rights

Every fetcher has been populating `ScrapedOffer.imageUrl` and **`toOffer` was
dropping it** — byte for byte the `fetchedAt` defect recorded under *Cache age
is part of the price*: the request was paid for, the field was cached, and the
one line that carried it into `StoreOffer` was missing. Nothing was broken;
nothing was rendered either.

`NEXT_PUBLIC_STORE_IMAGES=1` renders it. **Off by default, and that is the
rights constraint above, not a performance one** — store photography is
licensed to the store, the same class of question as `SCRAPE_*`, settled the
same way: not in code.

What it does **not** cost is a third-party request. `next/image` fetches the
original server-side and serves an optimised copy from this origin, so a
shopper's IP never reaches a store's CDN — a stronger guarantee than the data
URIs gave, not a weaker one. The trade is that `next.config.ts` must list every
CDN hostname; one that is missing throws at render rather than degrading.
Positive- and negative-controlled through the optimizer: a listed host serves
`200 image/jpeg`, `evil.example.com` gets `400 "url" parameter is not allowed`.

`ProductThumb` picks the photo from **any** store that has one, not a preferred
one. Ordering by store would mean an Amazon-only product renders a photo while
an identical Jarir-only product renders a tile, for no reason a reader could
infer. The generated tile is not an apology — it is the default state of most
cells, since a price is only fetched for products someone asked about.

### "Some products get a picture, some don't" was two separate defects

Both were found by measuring the 63 captures through the production extraction
path, and neither was visible from the code:

| store | before | after | host |
| --- | --- | --- | --- |
| amazon | 572/572 | 572/572 | `m.media-amazon.com` |
| extra | 393/393 | 393/393 | `media.extra.com` |
| jarir | 244/244 | 244/244 | **`ak-asset.jarir.com`** |
| noon | **0/679** | 679/679 | `f.nooncdn.com` |

**noon returned no image at all.** Its real path is `extractFromHtml`
(`noonExtract.ts`) — the CSS selectors in `storeSelectors.ts` are only ever a
fallback and for noon match nothing — and that extractor never read one. So
every noon-priced product rendered the tile and looked like a product with no
photograph.

**The hostname list was written from memory and was wrong for Jarir.** It said
`cdn.jarir.com`; Jarir serves `ak-asset.jarir.com`. `next/image` does not throw
on an unlisted host — it renders a URL the optimiser answers `400`, so the card
shows the browser's broken-image glyph, which is **worse than the tile it
replaced** and logs nothing. Hence `src/lib/storeImageHosts.ts`: one list,
imported by `next.config.ts` *and* by `ProductThumb`, which rejects a
non-renderable URL before rendering it. An unlisted host, a store changing CDN,
or a `data-srcset` that is not a URL now costs a tile instead of a broken card.

AliExpress is **deliberately not in the list** — there are no AliExpress
captures, so its host is unmeasured, and a guess is the defect above.

**Read noon's image by the `/p/` path, never by class or SKU.** Measured over
the same captures: `/p/` 679/679, the hashed `_productImage` class 661/679
(97.3%), the SKU inside the URL 457/679 (67.3%). The SKU looks like the natural
key — that file already joins names and prices on it — and would have dropped a
third of the rows silently. The `/p/` prefix is also what excludes the
**placeholder**: the first `<img>` in every image section is
`/s/app/…/media-placeholder.svg`, so "first image in the block" returns a grey
SVG for every row and looks like it is working. Pinned in `test:scrape` and
positive-controlled — dropping `/p/` fails exactly four assertions, one of them
being that a row with no photo stays `undefined` rather than falling back to
page furniture.

**A cached price predates the fix.** `imageUrl` is stored on the cache entry,
so noon cells already in Redis carry no photo until they turn over —
`PRICE_CACHE_TTL_HOURS` is 12. `npm run cache:clear` forces it. An unchanged
card after enabling the flag is usually this, not a bug.

### A pinned SKU had no photograph, and the hole widens as you pin more

`parseProductPage` and `buildOfferFromProductJson` both assembled a
`ScrapedOffer` with **no `imageUrl` field at all**, so a product with a pinned
SKU rendered the generated tile while every unpinned neighbour showed a
photograph. One SKU is pinned today (`iphone-16-128` → jarir), which is the only
reason nobody saw it — and *Pinning is the structural fix* lists **69** more as
pinnable, so this would have grown precisely as that work proceeded.

Read from **`og:image`**, not a per-store selector, because there are no
product-page captures on disk: a hand-written selector per store is the same
unmeasured guess that put `cdn.jarir.com` in the host list. Open Graph is
emitted by every major storefront and is the store's own canonical image.

It ships without a live probe because it is **strictly non-regressive**: no tag
yields `undefined`, which is today's behaviour, and a URL on an unmeasured host
is rejected by `isRenderableStoreImage` and falls back to the tile. Only a
correct, allowlisted URL can change what a shopper sees. All four attribute
spellings are pinned in `test:scrape` — a regex assuming `property` precedes
`content` is a rule that silently never fires, the `5g`/`i5` shape.

### A page past the last one threw, and `error.tsx` hid it

`logSearch(result.items[0].product.id)` ran straight after a `total === 0`
guard, which cannot see the case where the query matched but *this page* is
empty. `?page=999` on a nine-result query gives `total: 9, items: []`, so the
render threw `Cannot read properties of undefined` — surfacing as a **200**
only because `error.tsx` caught it and painted a generic error page for a URL
with an ordinary answer.

`EmptyState` is the wrong destination too: «لا توجد نتائج مطابقة» with links to
search the stores instead is a lie when the catalogue holds `total` matches one
page back. The out-of-range branch says so and links to page 1.

### A search shows a photo without a single extra request

A fresh search is by definition products nobody has fetched, so the server —
which renders from the price cache and **never** the network — has no photo for
any of them. The picture would appear on your *second* search for the same
product, which is the «تحديث الأسعار» defect wearing a different coat: an
outcome that reads as a reward for interacting.

**The photo was already on the wire.** `/api/prices` streams a complete
`StoreFetchResult`, whose `offer` is a whole `ScrapedOffer`, and `imageUrl` has
been on that object all along — it died in `LiveResult.offer` in
`PriceSection.tsx`, the same client type boundary where `wasPrice` died
(defect 4). Adding the field costs no fetch and no store traffic. **Never
"solve" this by fetching an image on the render path**: a results page is 20
products, and CLAUDE.md's whole pricing design exists because 80 outbound
requests per page view is the abuse the rate limiter is for.

`ProductCardBody` is the lift. The thumbnail is in the card header and the live
prices are in the footer panel, so the nearest common parent owns the photo;
the middle of the card (badges, title, specs) passes through as `children` and
stays server-rendered, so the scrape config never enters the browser bundle.

**Amazon first, and it is an ordering, not a filter** (`PHOTO_STORE_ORDER`).
Amazon shoots on white with consistent framing, so a grid sourced Amazon-first
reads as one set rather than four studios. Filtering to Amazon alone would
delete the noon, Jarir and eXtra photos and re-create the missing-picture
complaint that started this — for strict Amazon-only, cut the array to
`["amazon"]` and change nothing else. **`SCRAPE_AMAZON=1` is required for
Amazon to ever be the source**; with it off the order silently falls through to
noon.

`pickStorePhoto` lives in `storeImageHosts.ts` and is called by both the cached
card and the live grid, so a live price replacing a cached one cannot change
which photo the product has — the "same offer rendering two shapes" defect.

**The generated tile is the placeholder, via `blurDataURL`.** `next/image`
paints nothing until the remote bytes arrive, so the box went tile → *blank* →
photo, and the blank frame is longest on the slowest connection. The tile is
already generated for the fallback, so handing it over costs no element and no
request, keeps the brand colour through the load instead of flashing white, and
covers the one failure the host allowlist cannot: an allowed host that 404s.
The `<Image>` is keyed on the URL so a photo arriving after first paint
remounts and replays `settle` — without the key React swaps `src` in place, the
mount animation never runs, and the picture changes in a single frame seconds
after the card settled, which reads as a glitch.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
