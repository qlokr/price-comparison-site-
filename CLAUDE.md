# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

An Arabic-first price comparison site for four Saudi retailers (Amazon.sa, Jarir, noon,
AliExpress), built on Next.js 15 App Router + TypeScript + Tailwind v4.

## Commands

```bash
npm run dev        # http://localhost:3000
npm run build      # production build (also type-checks)
npm run typecheck  # tsc --noEmit — the real gate

npm run test:scrape    # 118 assertions, pure parsers, no network
npm run test:pipeline  # 59 assertions, real fetcher against a local HTTP server
npm run test:cache     # 46 assertions, cache TTL/SWR/single-flight/circuit breaker
npm run test:redis     # 26 assertions, real Upstash; skips when creds are unset
```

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

- `emptyOffers()` — four unavailable offers, the default for every product.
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

631 products in `src/lib/data/*.ts`, one file per category, one product per line, built with
`device()` / `accessory()` and aggregated by `products.ts` (the only file the rest of the app
imports). Each product has a broad `category` **and** a fine-grained Arabic `type` ("لابتوب
ألعاب" vs "لابتوب خفيف") — the type is what the badge shows.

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
| **aliexpress** | HTML, but every class name is build-hashed, so the price comes from `findPriceByShape()`. |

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
- **Jarir** — its search API has exactly one price field (verified across 30 products and all
  47 metadata keys). Only the **product page** carries `regular_price` next to `final_price`,
  which is why Jarir needs a known SKU to show a discount.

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
  brand-coloured initial chips — real assets need rights from each store.
- Outbound links carry `rel="nofollow sponsored noopener"` and the footer shows the Arabic
  affiliate disclosure, required by Amazon Associates.
- Results pages set `robots: { index: false }`.
- An affiliate tag still holding `ADD_YOUR_…` is treated as absent; `cleanUnresolved()`
  strips the empty `tag=`. Each store's fallback search URL lives in **three** places that
  must stay in sync: `FALLBACK_SEARCH` in `affiliate.ts`, `.env.local`, `.env.example`.
