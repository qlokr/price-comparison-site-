# CLAUDE.md

Guidance for Claude Code (claude.ai/code) working in this repository.

An Arabic-first price comparison site for five Saudi retailers (Amazon.sa, Jarir, noon,
eXtra, AliExpress). Next.js 15 App Router + TypeScript + Tailwind v4.

> **How to read this file.** Every rule below was added after something broke. The
> *why* clause is the part that stops it being re-broken — a rule that looks
> arbitrary usually cost an investigation. When a section says a lever was
> **measured and closed**, do not re-derive it; re-open only with new evidence.

## Commands

```bash
npm run dev        # http://localhost:3000
npm run build      # production build (also type-checks)
npm run typecheck  # BOTH projects — the real gate

npm run test:scrape    # 264 assertions, pure parsers, no network
npm run test:pipeline  # 77 assertions, real fetcher against a local HTTP server
npm run test:cache     # 46 assertions, cache TTL/SWR/single-flight/circuit breaker
npm run test:redis     # 26 assertions, real Upstash; skips when creds are unset
npm run test:lane      # AliExpress background lane isolation
npm run test:seo       # which result URLs may be indexed + sitemap agreement
```

**`typecheck` is two projects.** `tsconfig.json` excludes `scripts/`, so for most of this
project's life nothing typechecked the 40-odd files holding every gate and diagnostic —
and two argument-order bugs lived there undetected. It is now `tsc --noEmit && tsc -p
tsconfig.scripts.json --noEmit`. **Dropping either half restores the hole**, including the
second, which only *looks* redundant: it includes `src/**/*.ts` but has no JSX and no Next
plugin, so it cannot see a `.tsx` error. Verified by injecting an error into each project.

**`npm run lint` is unusable** — `next lint` is deprecated and drops into an interactive
setup prompt. Use `typecheck` or `build`.

No watch mode, no per-test filter. Both suites are single files running in ~1s; to run one
case, comment out the others.

`.github/workflows/ci.yml` runs typecheck, every offline suite, and the real-title corpus
gate. CI contacts no store.

### Test-environment traps

- `test:cache` / `test:pipeline` honour whatever `CACHE_BACKEND` is set. Plain `node` does
  not read `.env.local`, so they default to memory.
- **Known, pre-existing: `test:pipeline` fails 17 assertions on `CACHE_BACKEND=redis`.**
  Test isolation, not the pipeline — `clearPriceCache()` empties only the in-process tier
  while Redis keeps entries for `PRICE_CACHE_TTL_HOURS`, so assertions expecting a *live*
  fetch see a warm cache. **Run `test:pipeline` on memory**; a redis run is not a
  regression. Proper fixes: per-run key prefix, or have `clearPriceCache()` clear the
  active adapter. Two newer tests already work around it (`force: true`, run-scoped keys) —
  copy that pattern.
- **Do not source `.env.local` into your shell before `test:pipeline`.** It sets
  `SCRAPE_*`, and two assertions expect exactly one enabled store. Pass only the Upstash
  variables inline.

### Live-store diagnostics

Opt-in, hit real stores, respect the same `SCRAPE_*` flags as the app.

```bash
npm run check:robots                              # what each store's robots.txt permits
npm run diagnose:host -- www.noon.com             # DNS → TCP → TLS → HTTP, layer by layer
SCRAPE_AMAZON=1 npm run try:store -- amazon "iPhone 16"   # ONE request, explains failures
SCRAPE_JARIR=1 npm run discover:skus -- --store jarir --limit 25
```

Offline (contact nothing):

```bash
npm run diag:selection    # every product × every captured page: what else was on it, at what price
npm run audit:probes      # what an empty cell means + store-search coverage
npm run pin:skus          # SKUs pinnable from captures already on disk
npm run audit:brandfield  # does this store publish the manufacturer as a FIELD?
CACHE_BACKEND=redis npm run diag:confidence   # confidence × hand-classified truth
```

`try:store` is the tool for *"this product is on the store but shows no price"* — it prints
the specific rule that rejected each row. **Do not loop it**; that turns a soft throttle
into a ban.

`diag:selection` reads `tmp/captures/` only, because `try:store` overwrites
`tmp/<store>-search.html` every run. Copy a probe to `tmp/captures/<store>-<slug>.html` to
keep it. It is the only instrument that can answer *"was a cheaper correct row passed
over"*.

### Verifying by API

Pages and JSON both call the same cached `searchProducts()`.

```bash
curl "http://localhost:3000/api/search?q=%D8%A7%D9%8A%D9%81%D9%88%D9%86+16&limit=5"
curl "http://localhost:3000/api/prices?p=iphone-16-128"          # live prices, per store
curl "http://localhost:3000/api/prices?p=iphone-16-128&stream=1" # NDJSON, one line per store
curl -o /dev/null -w "%{redirect_url}\n" "http://localhost:3000/go/jarir?p=iphone-16-128"
```

### Gotchas that cost time

- **Delete `.next` after removing or renaming a route.** A stale per-route type file fails
  typecheck with a phantom error about a file you deleted.
- **Percent-encode Arabic in curl.** Raw shell bytes produce a 400 — that is the request,
  not the app.
- **Kill the dev server on Windows:** `Get-NetTCPConnection -LocalPort <port> -State Listen
  | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`.
- **Never import `node:*` from `src/instrumentation.ts`**, even behind a `NEXT_RUNTIME`
  guard or dynamic `import()`. That file is bundled for edge and browser too, and webpack
  resolves statically: the build dies with `UnhandledSchemeError`.
- **A cache-reading script without `.env.local` reports an EMPTY CACHE.** Keys are prefixed
  by `PRICE_CACHE_KEY_PREFIX`, so a diagnostic without it looks under the wrong prefix and
  reports **0 cells** — indistinguishable from a cold cache. `scripts/env-local.ts` loads it
  for the cache-reading diagnostics; an inline variable still wins. It is **not** loaded
  globally on purpose — that would set `SCRAPE_*` for every script and break
  `test:pipeline`.
- After editing `src/lib/data/*.ts` the in-process cache can serve stale results for up to
  `SEARCH_CACHE_TTL_SECONDS`. Restart if numbers look frozen.
- **TSV files are pinned to LF in `.gitattributes`, and every loader splits on `/\r?\n/`.**
  With `core.autocrlf=true`, a trailing `\r` on the last column silently made every baseline
  key unmatchable — the gate reported `KNOWN=0, NEW=626, FIXED=605`, i.e. it had stopped
  comparing anything while still exiting non-zero. Whether a CRLF file breaks a gate is pure
  luck: it depends on whether the last column is one anybody reads.

`.env.local` is required; copy from `.env.example`.

## The product is Arabic-first

Entirely Arabic, `<html lang="ar" dir="rtl">`. Any new user-facing string must be Arabic,
and layout must use logical properties (`ps-*`, `pe-*`, `text-start`) or it breaks under RTL.

Numbers are the exception: prices, specs and model numbers stay in Western digits inside
`.ltr-nums` (`direction: ltr; unicode-bidi: isolate`). Without that wrapper `4,699.00 ر.س`
renders with its parts reordered.

### A class Tailwind cannot emit is dropped in silence

`surface/95` sat on the sticky header for the life of the file. `surface` is a Tailwind v4
`@utility` declared as a plain block, so it has **no opacity modifier** — the class matched
no rule, was dropped at build time with no warning, and **the header painted no background
on any page**. It did not look absent: `backdrop-blur` still applies to a transparent
element, so it read as a browser artefact.

Nothing here could have caught it — `tsc` does not read strings, `next lint` is unusable,
and both suites are pure functions over the matcher.

```bash
npm run build && npm run audit:classes   # in CI, after the build step
```

Diffs every class the components ask for against the CSS Tailwind actually wrote; exits
non-zero on any that emits nothing. Two things it learned the hard way, both being how a
checker like this gets muted as noise:

- **Scanning every string literal turns SVG path data into classes.** Only `const`/`let`/
  `var` initialisers are scanned outside `className` — the declaration keyword is the one
  thing a JSX attribute cannot have.
- **`css.includes(".16")` matches `rgba(255,255,255,0.16)`.** The lookup is
  selector-boundary aware.

### The product tile is per-brand, and its contrast was measured

`productImage()` seeds on the **brand**, not the product id. Seeding on the id gave twenty
unrelated saturated gradients per results page, carrying no information. The id now moves
hue ±10° and the gradient head a few points **within** the brand's family.

**It is a pale tint with dark ink, and that direction was measured.** White initials on a
mid-tone fill bottom out at **2.07:1**, failing at yellow — HSL lightness and perceived
lightness diverge most there. Inverted, the worst case over all 360 hues is **4.92:1**.

`TILE_BANDS` is exported from `format.ts` and `test:scrape` samples every degree against
it. Exported rather than re-typed in the test on purpose: the check exists to fail when
*those* numbers move, and a test holding its own copy would keep passing while the tiles
went illegible.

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

`affiliate.ts` and `data-source.ts` both `import "server-only"`; importing them from a
client component is a build error. Client components build outbound hrefs with `links.ts`
(`/go/<store>?q=&p=`); the real URL is resolved during the redirect.

### Prices: real or absent (`src/lib/pricing.ts`)

**There are no generated prices.** This file used to synthesise four plausible offers by
hashing `product.id + storeId`. All of it is gone: an invented price is indistinguishable
from a real one to a shopper and does not match what the store charges.

A price is shown only if a store returned it. Otherwise the offer is `{ available: false }`
and the UI renders «لا يوجد سعر». Empty is honest; a number is not.

- `emptyOffers()` — one unavailable offer per store, the default for every product.
- `withOffers(product, offers?)` — the offers argument is where real prices enter.
- `popularityRank()` — the one surviving hash, for stable ordering. **Never for prices.**

Fields a search page does not expose — shipping, delivery time, rating, review count — stay
at zero and the UI omits those rows. `total` is the price alone, never price + invented
shipping. `basePrice` remains in the catalogue and drives the price *filter* facets; it is
reference metadata, never displayed as a store's price.

Two states that are easy to conflate: `available: false` means **"we have not fetched a
price"**, not "the store does not stock it". `inStock: false` («نفدت الكمية») is a real
scraped fact. Only in-stock offers win the cheapest badge.

### The two search rules (`src/lib/search.ts`)

The product's main promise; do not weaken casually.

1. **No mixing across families.** Every product is `family: "device" | "accessory"`. A query
   reaches accessories only when it contains an accessory word (`ACCESSORY_TERMS`). An
   accessory's `fits` list is **excluded from the index** except on accessory-intent queries.
2. **No mixing across categories.** On a phrase hit against a product name
   (`STRONG_MATCH_BONUS`), results are confined to the best match's category — "rtx 4070"
   returns graphics cards, not the laptops containing one. An explicit `?category=` filter
   **replaces** this restriction rather than stacking with it.

Matching is AND across tokens. Arabic variants are folded (`أ/إ/آ → ا`, `ة → ه`,
Arabic-Indic digits) and `SYNONYMS` bridges Arabic/English for spec words.

A gap in the catalogue surfaces as plausible adjacent matches, not "no results". Check
`src/lib/data/` before touching scoring.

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
on a phrase hit, and a generic query scores below it, so it legitimately spans headphones
and gaming headsets. Only *precise product* queries are confined to one category.

A regression hides here: if a token starts matching inside specs by substring, "ايفون 16"
grows from 9 to 11 rows because an iPhone 15's `A16 Bionic` contains "16". **That is why
specs are kept out of `blob`.**

### Catalogue layout

**681 products across 15 categories** in `src/lib/data/*.ts`, one file per category, one
product per line, built with `device()` / `accessory()` and aggregated by `products.ts` (the
only file the rest of the app imports). Each product has a broad `category` **and** a
fine-grained Arabic `type` — the type is what the badge shows.

The count is **15**, and getting it wrong costs a third of a coverage plan: `keyboards`,
`mice` and `accessories` are separate from `gaming`, and `components` is separate from
`storage`. A four-store sweep at three products each is 15 × 3 × 4 = **180** requests, not
144. `npm run audit:coverage` prints the live list — read it before planning a spend.

Adding a category needs three edits: the `Category` union in `types.ts`, an entry in
`CATEGORY_LABELS` (exhaustive `Record`, so `tsc` catches a miss), and the products. Give
every product Arabic keywords alongside English ones.

Two conventions that matter more than they look:

- **Accessory names should not embed the device model.** Prefer "Apple Silicone Case with
  MagSafe" + `fits: ["iPhone 16 Pro"]`.
- **`FITS_ALIASES` maps English `fits` entries to Arabic** (iphone → ايفون), which is what
  makes "شاحن ايفون" work. A new accessory targeting a device family absent from that map is
  unreachable in Arabic.

### Routing and caching

`/` is search, `/results/[query]` the results page (filters ride on
`?category=&brands=&min=&max=&page=`), `/search?q=` a 308 for old links. Filters are plain
server-rendered `<Link>`s — no client JS beyond the debounced search bar.

`lib/cache.ts` is an in-process TTL `Map` (`SEARCH_CACHE_TTL_SECONDS`, default 300s, capped
at 500 entries). On serverless it is per-instance. `writePrice()` clears it, so a freshly
fetched price appears in listings immediately.

The **price** cache is pluggable (`scrape/cacheAdapter.ts`): `MemoryAdapter` by default,
`RedisAdapter` (Upstash REST) when `CACHE_BACKEND=redis`. Two rules govern everything:

- **The render path issues exactly one `MGET` per page.** `cachedOffersForMany()` collects
  every (store × product) key and reads them in one round trip — verified by
  `priceCacheStats().commands`, which a results page moves by exactly 1. It used to call a
  synchronous L1-only `peekPrice`, free precisely because it found nothing: on Vercel almost
  every request is a fresh process, so **35 of 36 price cells rendered blank while Redis held
  all of them**. Never reintroduce a per-product cache read — 80 sequential round trips is
  ~23s.
- **Redis failures fail open.** Any error latches the adapter into degraded mode for the
  process: logs once, serves L1 from then on. A cache outage costs latency, not availability.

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
rateLimiter.ts     per-store request pacing + graduated back-off; shared cross-instance lock
priceCache.ts      6h TTL, keeps stale entries readable as a fallback
cachedOffers.ts    cache → StoreOffer[] for server rendering (never fetches)
globalStore.ts     process-wide singletons (load-bearing — see below)
parsePrice.ts      price text → number (Arabic digits, comma/dot separators)
noonExtract.ts     noon: ld+json names joined to DOM prices by SKU
jarirExtract.ts    jarir: product-page JSON (the only place it publishes discounts)
embeddedJson.ts    generic __NEXT_DATA__ walker
refreshJob.ts      background refresh, started by src/instrumentation.ts
aliexpressLane.ts  the background lane (the only path to AliExpress)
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
`discover:skus` fills it. Hand-entered SKUs always beat discovered ones.

### Pacing is shared across instances (`rateLimiter.ts`)

On Vercel every request may be a fresh process, so a per-process rate limiter is no limiter
at all: N concurrent instances each think they are the only caller and all hit noon at once,
which is what got the production deployment throttled. `claimSharedSlot()` takes a Redis
`SET NX PX` lock keyed by store before a fetch, and `shareBackoff()` writes a store's
back-off deadline to Redis so every instance stands down together. `robots.ts`'s policy cache
is likewise a `globalSingleton` shared across the process rather than per-module. Falls open
if Redis is unreachable — the in-process pacing still applies, so the worst case is the old
per-instance behaviour, not an unbounded request rate.

### What each store actually needs

| store | how it works |
| --- | --- |
| **amazon** | HTML search via the `/-/en/` prefix for English titles. Throttles after ~10 quick requests. |
| **jarir** | **JSON API** (`ac.cnstrc.com`), not the storefront — its HTML is a 5 MB Vue shell with an empty `<div id="listingContent">`. 14 KB in ~340ms, clean English names, real SKUs. |
| **noon** | HTML: names/SKUs from `ld+json`, prices from the DOM, joined on the SKU in the href. |
| **extra** | **JSON API** (`search.unbxd.io`) — not a preference; its storefront search is robots-disallowed outright. 50 rows, 37 KB, ~350ms. |
| **aliexpress** | HTML, build-hashed class names, so the price comes from `findPriceByShape()`. **Reached only through the background lane.** |

**Prefer a JSON API wherever one exists** — stable field names, a few KB instead of
megabytes, and far gentler on the store.

**Amazon is fetched in English** because matching is a text problem and the catalogue names
products in English. The English layout needs different selectors — `<h2>` holds only the
brand and the title sits in `a.s-line-clamp-4` beside it.

**Jarir's `externalId` is the URL slug, not the numeric SKU.**
`/apple-iphone-16-smartphones-642516.html`; `/642516.html` is not a page.

**noon drops self-identifying bot user-agents.** It hangs rather than returning 403, which
looks exactly like a broken network. Whether to identify honestly (and lose noon) is a
policy choice, so it lives in `SCRAPER_USER_AGENT` rather than in code — and the same
user-agent is used for robots.txt and page fetches, because sending different identities per
path hid this for hours. **The UA is chosen once per process, not once per request** — see
*Constraints to preserve*.

**…and it hid it a second time, in `try:store` itself.** The diagnostic sent `userAgent()`
plus three hand-picked headers while the app sent `browserHeaders()`. noon timed out for the
tool and answered the app in ~540ms, so noon was recorded as "UNREACHABLE — IPv6-only" and
two investigations were spent on a network fault that did not exist. **A diagnostic that
does not reproduce the app's request measures the diagnostic.** If a store looks dead,
confirm the tool and the app agree before recording a cause.

**noon's markup moved, which is what emptied its prices.** `_productPrice` no longer appears
anywhere in a 465 KB response; the current price is `_amount` inside `_sellingPrice`, scoped
by `data-qa="plp-product-box-price"`, and the struck original moved to `_oldPrice` /
`_preReductionRow`. **Prefer the `data-qa` attributes over any class name** — they have
outlived two renames of the hashed classes.

Related trap: `parseSearchHtml` ignores `extractFromHtml` entirely, so the CSS selectors are
only ever a fallback — and for noon they had rotted to matching nothing.

### eXtra's storefront search is closed; its search vendor is not

`www.extra.com/robots.txt` disallows the search path under every locale prefix **and `/*?*`
— every URL carrying a query string.** No storefront search URL can pass `canFetch()`, ever;
the CSS selectors in the `extra` config are dead by construction.

What makes it work is the same arrangement as Jarir's: the storefront's own frontend calls a
vendor host directly with the key published in the page, and the robots gate is keyed by
**origin**, so it asks `search.unbxd.io` — whose `/robots.txt` is a 404. Product pages are
allowed on the storefront (`/en-sa/…/p/<code>`, no query string), which is why `extractId`
stores the bare numeric code.

Three things about the payload, each of which fails silently:

- **`fields` is not an optimisation.** Default `fields=*` returns ~3 KB *per row* — 131 KB
  for five rows. Restricted to seven fields it is 37 KB for fifty.
- **`wasPrice` is on every row and equals `price` when nothing is discounted.** Passed
  through unchanged because the offer builder already keeps it only when `> price`.
- **`available` is the string `"true"`/`"false"`**, so a truthiness test marks an
  out-of-stock row in stock.

`FETCH_MAX_HOSTS` stays at 4 with five stores configured. Raising it to 5 is a ban-risk
decision, not a fix.

### AliExpress runs in a background lane (`aliexpressLane.ts`)

AliExpress answers a normal cadence with Alibaba's `_____tmd_____/punish` interstitial: 200
OK, 2.4 KB, a redirect script to a captcha. Two probes 106s apart settled which kind of
block it is — the first was punished, the second, **same user-agent, same IP, same code
path**, returned a 574 KB page with 12 parsed rows. It is rate-based, so the answer is to
ask far less often.

So an AliExpress price cannot be fetched while a shopper waits. `routeStorePrice` hands the
store to the lane **before any gate runs**: the render path registers demand and returns the
cache, and the lane fetches on its own clock, writing through.

**The lane is the only path to AliExpress.** With `ALIEXPRESS_LANE_ENABLED` unset the store
is never contacted and its card reads «غير متوفر حالياً» — `SCRAPE_ALIEXPRESS=1` alone no
longer fetches anything, which is the first thing to check if you expected a request and saw
none.

| knob | default | |
| --- | --- | --- |
| `ALIEXPRESS_LANE_ENABLED` | off | ships dormant |
| `ALIEXPRESS_LANE_INTERVAL_MS` | 120000 | ±40% jitter, so the pattern is not periodic |
| `ALIEXPRESS_LANE_MAX_QUEUE` | 50 | least-wanted evicted; unrequested >24h dropped |
| `ALIEXPRESS_CACHE_TTL_SECONDS` | 86400 | 24h — each fetch is expensive in risk |
| `ALIEXPRESS_BLOCK_COOLDOWN_MS` | 3600000 | doubles to a 24h ceiling; 3 blocks latch it off |

Isolation is structural, not a promise: no global host slot (`takesHostSlot: false`),
excluded from the load-shed count, and no share of the 20s lookup budget. `npm run test:lane`
asserts all of it.

**The lane bypasses the generic circuit breaker on purpose.** They are two stand-down
mechanisms for the same store and the breaker is the shorter one, so in series it intercepted
the *third* punish page: the ladder could never reach its ceiling, and worse, a
breaker-suppressed attempt looked like a clean round trip and **reset the block count**. Only
`source === "live"` resets the ladder now.

### Pacing and back-off (`rateLimiter.ts`)

Pacing is **per store**: Jarir 2.5s, noon 5s, Amazon 9s, AliExpress 12s — the last two both
refused us during testing. `SCRAPE_MIN_INTERVAL_MS` raises the floor for every store and can
only slow things down.

Back-off is **graduated by cause**. A flat hour treated a two-second blip like a bot-check
page and took a working store offline for a session:

| cause | wait |
| --- | --- |
| bot-check page (`blocked`) | 60 min |
| broken selectors (`parse-error`) | 30 min |
| 429 / 503 | 10 min |
| timeout / network | 90s |

Escalates on repeats, capped at an hour. `SCRAPE_BACKOFF_MS` overrides all of it with one
flat number, which is rarely what you want.

Transient failures get **one in-slot retry** before counting, because connection failures to
these hosts arrive in bursts. HTTP statuses and bot-check pages are never retried — those are
answers.

### Traps that produce a silently empty page

- **In-memory state must go through `globalStore.ts`.** Next gives route handlers and RSC
  rendering separate module registries, so a module-scope `Map` becomes several. This showed
  up as `/api/prices` caching a price and the page still rendering empty. Worse for the rate
  limiter: two instances means two independent windows, i.e. double the request rate.
- **Stores throttle with a 200.** Amazon returns a ~2 KB body containing only `&nbsp;`.
  `looksBlocked()` catches it, gated on zero items found so a small-but-valid page is not
  misreported. Without it the block was cached as "no match" for six hours.
- **Zero items means broken selectors, not "no stock"**, and counts as a failure so back-off
  engages. Distinct from "items parsed, none matched", which is legitimate.
- **The client paces on `chargedRateLimit`**, not on "did we hit a store". Those diverge when
  every store is backing off, which produced a page-wide 429 storm.
- **`<body>` carries `suppressHydrationWarning`.** Browser extensions write attributes before
  React hydrates. Suppression applies one level deep, so genuine mismatches inside components
  still surface.

### The nine failure modes are distinguishable — read `status`, then `detail`

`[scrape.span]` logs one JSON line per lookup. `status` separates every mode that produces an
identical empty cell: `no-match`, `parse-error`, `blocked`, `robots-disallowed`, `backoff`,
`timeout`, `network-error`, `http-error`, `load-shed`.

What `status` could not carry is the split *inside* `no-match`, which `audit:probes` measures
as two thirds of every empty cell: 50 rows all losing to one guard is a matcher problem, 50
rows of unrelated stock is the store not stocking it, and they need opposite fixes. `detail`
now states the row count (`"48 html rows, none matched"`).

### Silent degradation — parsers that went quiet

Four sites now `console.warn` with a length or the offending text, and all four still degrade
exactly as before — the point is a trace, not a throw. The tell they exist for: **we found
the marker and could not use it**, which is a store redesign, not an absent field.

| site | what went silent |
| --- | --- |
| `embeddedJson.ts` `parseScriptJson` | found the script tag, could not parse it |
| `embeddedJson.ts` brace walker | balanced braces that are not JSON |
| `noonExtract.ts` `namesFromLdJson` | an `ld+json` block skipped |
| `PriceSection.tsx` NDJSON reader | a malformed stream line skipped |

### Cancellation is not a failure

`/api/prices` wires both `request.signal` and the stream's `cancel()` to one
`AbortController`, threaded through to `fetch` (combined with the timeout via
`AbortSignal.any`). Three rules, each load-bearing:

- **A cancelled fetch never touches the circuit breaker** (`reason: "cancelled"`, returned
  before the classifier). Without this the two defects feed each other: fast navigation
  aborts four fetches, two consecutive "failures" open the circuit, and every store goes dark
  for up to an hour. Pinned: 20 cancellations leave the breaker closed.
- **A response already received is still cached.** The store request was spent.
- **Aborting is refcounted per flight** (`flightAborts`). Single-flight hands every caller the
  *same* promise, so aborting because one caller left would cancel the fetch out from under
  the others. Note `addEventListener("abort", …)` does **not** fire on an already-aborted
  signal — that is checked explicitly.

## Matching: cheapest valid row, guarded

Both the HTML and JSON paths collect **every** valid match and return the cheapest in-stock
one. A store lists each colour and seller separately — one noon search returned 3122.85 /
3138.80 / 3206.80 / 3216.50 for the same phone, and taking the first quoted the most
expensive while the shopper could see the cheapest.

Cheapest-selection is only safe because of the guards below. Each was added after a wrong
price reached the UI, and **every one produces the same symptom when it over-fires: an empty
cell.**

**Coverage is a score; conflicts are hard rejects.**

- **Conflicts reject outright** — capacity, component/chip, model number, brand, condition,
  and qualifiers in *both* directions.
- **Coverage is a fraction** (`SEARCH_MIN_SCORE`, default 0.65). One unmatched formatting
  variant used to hide a product entirely: the catalogue says `WiFi`, every store writes
  `Wi-Fi`, which tokenises to `wi`+`fi` — Jarir returned 11 real iPad Pro rows and rejected
  all 11. `NOISE_TOKENS` drops connectivity and packaging words; the score catches the next
  variant nobody predicted.

**Selection is highest-score-first, cheapest only within the top tier.** Never reintroduce a
bare `reduce` on price — accessories are an order of magnitude cheaper, so plain
cheapest-wins hands the slot to the SAR 299 console *cover*.

**Specs are conflict checks, never requirements.** `ASUS TUF Gaming A15 Ryzen 7 RTX 4060
16GB` is nine tokens; stores print the model line and leave the silicon to bullet points.
Requiring all nine meant *no gaming laptop ever matched*.

`identityPrefix()` cuts a title at the first `:` `,` `،` `؛` `-` (or **20** tokens, not 12 —
a run-on Arabic title puts the chip past the twelfth word) so exclusion rules judge the
product, not its marketing copy.

### The guard list

| guard | what it rejects |
| --- | --- |
| **family** | a query with no accessory word must not match a listing that has one |
| **compatibility** (`looksLikeCompatibilityItem`) | accessories that never name their type — the tell is being *for* a device. Only the first 10 tokens are examined |
| **model qualifiers** | a Pro Max listing must not answer a "Pro" query |
| **model suffixes** | `iPhone 16e` is not `iPhone 16`. Checked in both directions |
| **model numbers** | a *contradicting* number in the identity disqualifies. Jarir's "Apple iPhone 15, …, Apple A16" — the **chip** donates a "16" |
| **condition** | `(Renewed)` / «مجدد» anywhere in the title — checked against the whole string, because it never appears innocently |
| **brand** | soft: a missing brand is tolerated, a *conflicting* one is not |
| **CPU family** | Ryzen and Intel are alternatives, not variants |
| **capacity / components** | reject only on a **stated conflict** |

Capacity gets a second pass: exact configuration first, then the same model in a different
one, flagged `exactVariant: false` and labelled «نسخة مختلفة عن المطلوبة». A listing offering
**slash-joined capacities** ("128GB/256GB/512GB") cannot tie its price to one of them, so it
is rejected on the exact pass and accepted only as a labelled fallback. Having two capacities
is *not* the signal — that is RAM plus storage.

### Guards title text cannot provide

**Product line is a hard conflict** (`PRODUCT_LINES`). `Apple MacBook Air 13" M3 8GB 256GB`
against Amazon's `Apple iPad Air 13-inch with M3 chip` scored **0.75** — a tablet answering a
laptop query at 4,724 SAR, labelled «نسخة مختلفة عن المطلوبة», which claims a relationship
that does not exist. Rejects outright on **both** capacity passes — which is also what makes
the variant label safe.

Samsung's `tab` is in `MODEL_QUALIFIERS` instead, because there the signal is an *absence*.
`book` was tried there and reverted: Arabic writes MacBook as two words (`ماك بوك`), so `بوك`
is a standalone token and every Arabic MacBook listing started carrying an unrequested
qualifier.

`productLines()` compares **within a group, never across**. The old form returned the first
line word found anywhere, which was survivable with two groups and wrong at eleven: «ساعة
جارمن Venu 3» folds `ساعة` to `watch` (Apple's group) while the query names `venu`
(Garmin's).

**Price sanity is a hard floor** (`PRICE_SANITY_FLOOR_RATIO`, default 0.25). AliExpress
answered a laptop query with an **8.58 SAR** parts listing that scored a **perfect 1.00** and
took the «السعر الأرخص» badge. Price is the one signal that generalises — 8.58 / 3,999 is
0.002 — and at 0.25 a 60%-off sale (0.40) still passes. Evaluated **after** discount
resolution.

The floor needs a reference price, which only the `?p=` path has. So `selectBest` carries a
second, reference-free guard: within the top score tier, a row below `0.25 ×` the **tier's own
median** is dropped, given three or more rows. The UI always sends `?p=`, so the gap is
API-only.

**No price ceiling, and that is a decision.** Across the real cells the price/`basePrice`
ratio runs median 0.90, p95 1.58, max 4.01 — and the high end is full of *correct* matches
(`realme Note 60` at 4.01×). Any ceiling low enough to catch the 1.52× laptop rejects real
products. **Category conflict is the guard for the over-priced case.**

`CATEGORY_PRICE_FLOOR` derives each value as **0.75 × the lowest ratio a *genuine* match
reached in that category**. Exclude wrong matches from that derivation or it calibrates on
the defect.

**Product type** (`PRODUCT_LINE_GROUPS`). noon answered `NVIDIA GeForce RTX 5090 Graphics
Card` with an `ASUS ROG Strix Scar 18 Laptop … RTX 5090` at 17,449 SAR — every token agreed,
because the laptop really does contain the card. The type group (`card`/`laptop`/`ssd`/`hdd`/
`console`/`vacuum`) rejects it. **`tv` and `monitor` are deliberately absent**: both are
«شاشة», so an Arabic TV listing would conflict on the strength of the translation alone.

### One agreeing number is not agreement

`model-number` asks whether **any** query number appears in the listing's identity, and a
product name almost always states more than one. `Apple Watch Series 11 46mm` against `Apple
Watch Series 10 46mm GPS` agrees on the **case size** — identical across every generation —
so the 11-vs-10 contradiction never got a vote.

`numberSlots()` keys each number by **the word it qualifies** — `Series 11` → `series:11`,
`WH-1000XM5` → `wh:1000` + `xm:5` — so an agreement in one slot cannot excuse a conflict in
another. It caught 20 pairs nobody had reported.

**What qualifies a number, in this order** — and the order is the whole rule:

1. **A unit that follows it.** `46mm` is a case size, `144 Hz` a refresh rate. Keying on the
   word before failed in opposite directions at once. `SLOT_UNITS` is a short list,
   deliberately **not** `NUMERIC_UNITS` — the latter contains a bare `m`, and Jarir's
   `MacBook Air …, 13.6", M4` then yielded `m:6` and emptied four MacBooks.
2. **The word after it, when the word before is another number.** Replaces the old "skip it
   entirely", which exempted every screen size and CPU model number.
3. **The word before it** — the ordinary `Series 10` case.

Three kinds of number stay out of the slots: capacities, components (`RTX 4060`, `M4` have
their own rule), and model years. A CPU's own model number is not left to the slots —
`extractComponents` emits `ryzenmodel9800`, where a difference rejects outright.

**Absence is still silence.** A slot the listing does not state never rejects.

**A slot key is only bilingual if the word it keys is.** `سيريز` was **not** in
`TRANSLITERATIONS`, so the first cut passed every English test while «ابل واتش سيريز 10» went
on answering a Series 11 query — in the one language amazon.sa actually serves. Huawei's `GT`
still is not, because «جي تي» is two tokens and the key is one.

### The vocabulary defects, in one table

Every one is a rule that read a word as something it was not, and every one shipped green on
an all-English suite.

| what | the defect |
| --- | --- |
| **`5g` / `4g`** | listed in `NOISE_TOKENS` since it was written and **never once matched** — `tokenizeForMatch` splits `5g` into `5`+`g`. Unreachable would be harmless; *agreeing* was not: the stray `5` always agreed, so `OnePlus 12 5G` took its price from `OnePlus Nord 4 5G`, 1,699 answering 3,199. `networkTokenIndexes()` sets both aside on **both** sides. Single digits only, so `Ryzen 5 5600G` keeps its chip |
| **`43"` vs `50 Inch`** | `normalize()` erases the quote, so the two keyed `hisense:43` against `inch:50` and never met — **85 catalogue products** state a size this way. `spellOutInches()` rescues the mark on the matcher's path. **A screen size is its integer inches** — Jarir's `13.6"` tokenises to `13`+`6`, and reading that `6` as the size is the trap that emptied four MacBooks |
| **`S25+` vs `S25`** | `normalize()` maps every non-alphanumeric run to a space, so both reduce to identical text and score 1.00. Fixing `normalize()` is not an option — it is site search's tokeniser too. `spellOutPlus()` runs on the matcher's path only: the run before `+` must **start with a letter**, and nothing alphanumeric may follow |
| **`case` on a watch** | `Apple Watch Series 10 46mm … Aluminium Case` — `case` is in `ACCESSORY_TERMS`, so **all 36 catalogue wearables were rejected against their own listings**. The signal is the **material one position before** (`BODY_MATERIALS`); a genuine accessory names its own construction (`armor`, `silicone`), never what the *device* is milled from |
| **`46 Smartwatch`** | Jarir drops the unit, keying `smartwatch:46` against the catalogue's `mm:46`. `SIZE_NOUNS` maps the noun to the unit. **Only a noun that can never be followed by a generation** — bare `watch` does **not** qualify (`Galaxy Watch 8` puts a generation where `46 Smartwatch` puts a size) |
| **`Logitech G`** | `standaloneLetters` read the lone `g` as a model designator. **628 of 657 catalogue names have no standalone letter**, so this rejected against every store printing a lettered sub-brand. A standalone letter is now ignored when the word before it is a brand token |
| **Roman numerals** | one amazon page answered `Sony Alpha a7 IV` with four `a7 III` rows. `romanGenerations()` fires only when the **query** states one. **Multi-character numerals only** — `i`, `v`, `x` alone are designators far more often (`Xbox Series X`, `Core i5`) |
| **«ون بلس»** | OnePlus is two tokens in Arabic and the second **is** `plus`, so every Arabic OnePlus listing read as a Plus variant — including the phone's own title. `isBrandPhrase` suppresses it |
| **`A16` read as Apple silicon** | `Samsung Galaxy A16` could not match **itself**. `model-number` read its two sides through **different filters** — query side dropped capacities and kept chip-shaped numbers, listing side the reverse, so agreement was arithmetically impossible. Both sides are filtered identically now, and `numberSlots` **slots** chip-shaped numbers (`a:16` vs `a:06`) instead of exempting them. Safe for Apple because the catalogue keeps silicon in `specs.cpu`, never in `name` — **do not put a chip into a product's `name`** |
| **`A17 برو`** | `CHIP_SUFFIXES` was a literal `{pro, max}`, so Arabic `برو` read as an unrequested qualifier and rejected all 12 iPad mini rows — in Arabic only. Built through `tokenVariants` now |
| **`Galaxy S25` vs `A36`** | two slots that can never meet, so a noon page answered with an A36 at 1025 SAR. `letterCodes` keys both under `galaxy`. A **separate field, not a change to `numberSlots`** — re-keying there fuses Apple silicon into the product's own slot |
| **`7th generation`** | `modelSuffixes` read amazon's `(7th generation)` as an unwanted suffix and took all eight genuine iPad mini rows. Nothing is lost by ignoring it — `7th` still tokenises to `7`+`th` |
| **spaced units** | noon's `0.77 L 660 W V15` had the `W` read as a model letter. Only `w` and `l` are exempt, never `NUMERIC_UNITS` wholesale — that set contains `v`, and `v` is how Sony writes a camera generation |

**The lesson, recorded three times: write the Arabic assertion first.** `audit:vocab` fails
on an English entry with no Arabic counterpart in any list whose rule **compares** query
against listing. A gap that genuinely cannot be closed goes in `vocab-exemptions.tsv` **with
a reason**. A list where the rule only asks "is this token in the set" (`CONDITION_TERMS`,
`ACCESSORY_TERMS`, `NOISE_TOKENS`, `CATEGORY_NOUNS`) needs no pair.

### One token is a requirement, not a score

`Product.baseModel` is the single token that must appear in a store's title. Amazon sold
`Sony PlayStation 5 Pro 2TB` a **portable SSD** at 827.99: capacity agreed, `Pro` came from
"Macbook/**Pro**/Air", brand was free, and the one absent token was the one naming the
product. Coverage 0.75, comfortably over `SEARCH_MIN_SCORE`.

Deliberately **not** "every query token must be present" — that was measured and manufactures
empty cells. Explicit per product rather than derived: `ULED` is a panel technology, `Xiaomi
15` has no such token at all. **46 of 657 carry no requirement** and that is correct. Any
alias or Arabic form satisfies it.

### Three ways a required token required nothing

- **A name with no discriminating token left.** `no-identity` rejects when **all**
  discriminating tokens are missing — not "any", which is the all-or-nothing rule the score
  replaced.
- **A measurement is not identity.** `Dell P2422H 24" FHD` had its screen size satisfied by
  the `24` inside `Galaxy S24`. A number with a `SLOT_UNITS` unit after it is excluded from
  the identity set.
- **A category noun is not identity.** `CATEGORY_NOUNS` — 42 products carry one as their
  `baseModel`. Hand-listed, because frequency does not separate the two kinds: `iphone`
  appears in 23 names and is the strongest token there is, `processor` in 5 and is worth
  nothing.

**The guard that keeps these from manufacturing empty cells:** if setting brands, qualifiers,
measurements and category nouns aside would leave *nothing*, they are all kept.

### Brands: 108 of them

`BRAND_TOKENS` held 41 of the catalogue's 108. An unknown brand disables the rule in **both**
directions, which is how `Corsair M75` accepted an `Attack Shark X3` at 1.00. A whole-catalogue
cross-brand probe went from 17 wrong acceptances to 0.

- **List the token, not the brand.** `8BitDo` tokenises to `8`+`bitdo`, `G.SKILL` to
  `g`+`skill`, `De'Longhi` to `de`+`longhi`. Spelled as written, none ever matched.
- **Component vendors are asymmetric.** `Intel`/`AMD`/`NVIDIA` legitimately appear inside a
  rival's title (`Lenovo Ideapad 1 Intel Core Celeron`), so one only conflicts when the query
  is *about* one (`COMPONENT_VENDORS`).
- **Sub-brands canonicalise to the parent** (`BRAND_PARENTS`: xbox→microsoft,
  playstation→sony, alienware→dell, redmi/poco→xiaomi).

**Left out on purpose**, because `BRAND_TOKENS` makes a token both free on the coverage side
and conflicting on the listing side — ruinous for a common noun: **Cooler Master** (`master`
is `Logitech MX Master`), **Instant Pot**, **Rain Design**, **General Supreme**, **Sharp**
(occurs in Huawei's own `Sharp-Edged Design`), **DTD** (only ever fused, so unreachable).
Arabic is skipped for **Gigabyte** — «جيجابايت» is the capacity unit.

**Before adding a brand, grep the captured titles for it as a non-leading token.** A brand
that only ever leads is safe; one that appears mid-title is a common word wearing a brand's
clothes.

Ten brands joined after three live rows reached the UI with the wrong manufacturer's price:
`skyworth`, `haier`, `toshiba`, `nikai`, `dansat`, `sansui`, `konka`, `changhong`, `seren`,
`classpro`.

### The store already knew the brand — it is a field

Every guard above reads the manufacturer out of *title text*, softly. That softness is the
hole: amazon's `55 inch QLED 4K Smart TV 55E7Q,HSR` names no maker, so nothing conflicted,
and `BRAND_EXCLUSIVE_TOKENS` then inferred Samsung from `QLED`.

**Three of four stores publish the manufacturer as a separate field, and none was being
read.** `RawCandidate.brand` carries it and `brand-field` rejects on it — a hard conflict,
because a field is the store's own answer rather than a guess.

| store | rows | branded | where it lives | field vs title |
| --- | --- | --- | --- | --- |
| extra | 150 | **100%** | `brandEn` in the unbxd payload | 127 agree, **0 disagree** |
| jarir | 148 | 95.3% | `data.metadata.brand` | 137 agree, **0 disagree** |
| amazon | 386 | 71.5% | `h2 span.a-size-base-plus`, the byline | 1 agree, 15 disagree, **184 field-only** |
| noon | 477 | 63.1% | `brand` in the Flight payload's `hits` | 151 agree, **0 disagree** |

**Amazon is the only store where this changes anything, and it is the whole payoff** — 184
rows carry a brand the title never states. amazon: **wrong 52 → 25**, `HARMFUL=0`, 27 accepted
rows removed and all 27 hand-classified wrong. jarir and noon write the brand at the front of
the title, so their field re-derives what the title rule caught (`CHURN=78`/`53`, `HELPFUL=0`).
They are enabled anyway because a title is free to drop the brand and a field is not, but **do
not expect a number to move when a store's titles already lead with the maker.**

**Reliability is per store — the set is `BRAND_FIELD_STORES`, not a capability check.** All
four have *a* brand field; what differs is what it names. noon's is the one to watch: 42 of
301 branded rows set `brand` to the **seller's shop name**, which is what a marketplace does.
It is trusted because every one of those 42 is a self-branded accessory contradicting nothing
a device query asks. noon publishes `store_name` separately — read `brand`, never `store_name`.

**An unknown stated brand is silence, not a conflict.** Known against known only.

**eXtra was skipped first and enabled second, and the order is the method.** Its brand facet
enumerated 200 values, so the field was obviously *there* — but `fields` had never requested
it, so no capture carried a value and nobody had measured whether it named the manufacturer or
the seller. `brandEn` went into `fields` (one field on a request already being made) and the
store stayed out of the trusted set until three probes could answer it: 150/150 rows, nine
manufacturers, zero disagreement. **Requesting is not trusting.**

Watch `IN HOUSE` on the next eXtra capture — a house brand in a manufacturer field is the
marketplace hazard wearing different clothes.

**`BRAND_EXCLUSIVE_TOKENS` cannot be retired.** Switching it off demotes 17 accepted rows from
`high` to `medium`, every one a row where the store published no usable brand field. What
changed is its *reach*: a row stating a known brand field can no longer reach the inference at
all.

**A panel technology is not a maker.** The dominance test saw `qled` under one brand and read
it as evidence of Samsung — actual split: `samsung 13 · hisense 10 · tcl 7 · skyworth 6`,
i.e. 34%. The exclusion is **derived, not listed**: any token the catalogue uses inside a
`specs.display` string is describing the panel. That drops `qled`, `qned`, `crystal`, `neo`,
`oled`, `retina`, `mini`, `led` and correctly keeps `galaxy`, `frame`, `bravia`, `uled`,
`nanocell`.

### Confidence, and the right to withhold

`ScrapedOffer.confidence` counts identity fields the listing **positively stated** — brand,
family, and a model code or generation. `high` shows normally, `medium` under «تطابق محتمل»,
`low` withholds the price and renders «لم نتمكن من تأكيد المنتج» with a link to the store's own
search. The badge and delta are computed over `high` only, through `isComparableOffer`.

- **`n/a` is not `unstated`.** `numberSlots` skips component tokens, so `RTX 4070` and `M4`
  never reach a slot and `code` was permanently unstated for every graphics card and every
  Apple-silicon laptop — nine correct cells withheld on that alone.
- The 48 products carrying neither `baseModel` nor a `PRODUCT_LINES` entry were always `low`
  — every price for 48 products withheld. **None are in the cached cells, so the census
  reported nothing** and four assertions caught it. The family test falls back to the
  discriminating tokens.
- **The measured cost argues against the LOW cutoff, and it ships anyway.** Of 84 shown cells,
  2 become withheld and both are correct; withholding catches zero wrong cells. It ships
  because withholding a correct price is the honest failure direction — but do not expect it
  to move the wrong-price rate.

### The cheapest badge compares only like with like

`isComparableOffer()` in `pricing.ts` is the one rule, shared by the server grid (`withOffers`)
and the live grid (`PriceSection`) — two copies is how the two grids end up disagreeing about
which card is green.

An offer competes for «السعر الأرخص» only if it is in stock, **exact-spec**, and **new**.
Amazon answered a 256GB query with `iPhone 16 (128 GB)` at 3,020, correctly labelled a
variant, and then took the badge from Jarir's genuine 256GB at 3,599. Such rows are still
*displayed* — a cheaper capacity is a real option — they are only barred from the comparison
**and from the saving delta**.

With no exact-spec offer anywhere, `bestOffer` is null and no badge renders. Comparability is
decided **before** any ranking. The outlier guard in `selectBest` is a different set entirely
— it ranks rows *within one store's page* — so the two never interact.

**The variant label names the attribute**: «سعة مختلفة: 128GB». Capacity is the only axis
`exactVariant` relaxes.

### Condition: a graded unit is not a new one

Two detectors, because they fail on different shapes. `CONDITION_TERMS` catches tokens.
`conditionMarker()` catches the phrases the tokeniser destroys — AliExpress's `هاتف iPhone 16
الأصلي الجديد بنسبة 97%` reached the UI at 3,467: no condition token, calls itself الجديد,
and its entire signal is a number-plus-percent pattern that splits and vanishes.

A query naming a condition wants it and suppresses the rule.
`CONDITION_ALLOW_REFURBISHED` (default **false**) is the operator override; with it set the
row survives, is tagged `condition: "refurbished"`, carries a «مجدد» badge, and is excluded
from the cheapest set exactly like a variant.

### Discounts are the store's figure or nothing

`wasPrice` is only the pre-discount price the **store itself** publishes, and only when
genuinely higher than the selling price. Never computed.

- **Amazon** — struck-through basis price on the search row.
- **noon** — `_sellingPrice` is already *discounted*. Two traps: React hydration comments sit
  between the tag and the number, and the hashed class **contains digits**, so "first number
  after the marker" returned `1` from `1g0br`.
- **Jarir** — the row's `price` is the *pre-discount* figure; the price Jarir charges is
  `GTM_final_price`, inside `metadata.additionalDataToReturn`. Verified over all 244 captured
  rows with no exceptions. Effect: 107 rows repriced downward, mean overstatement **29.6%**,
  worst **61.7%**; 0 cells lost to the sanity floor.

  **Why the original audit could not have found it.** It said "verified across 30 products and
  all 47 metadata keys" and was *correct*. The discount is **not a key** — it is inside a JSON
  **string**, one `JSON.parse` deeper than key enumeration reaches. **Re-parse string values
  that start with `{` or `[` before concluding anything is absent.** The scanner that swept the
  other three stores was positive-controlled against this very field before its negatives were
  believed — the first two versions silently found nothing, including in Jarir.

  Result of that sweep: `extra` publishes only `price`/`wasPrice`; `noon` and `amazon` carry
  **no embedded JSON prices at all**. One bound: eXtra returns exactly the fields we ask for,
  so a promotional field we have never requested could not appear in any capture.

**The struck price is rejected by the markup that struck it**, not by per-store sale
selectors. `pickPrice()` skips anything inside `<del>`, `<s>`, `[data-a-strike]`, or a class
matching `strikeThrough`/`lineThrough`/`oldPrice`/`wasPrice`/`preReduction`/`a-text-price` —
`[class*=…]` so build-hashed names still match.

When a row yields two or more distinct prices and the chosen one is **not** the lowest,
`pickPrice` logs `[scrape] multiple prices, chose higher` with every candidate. Silent
mis-selection is what kept this invisible.

### The savings badge is not the price

AliExpress answered `Anker PowerCore 10000` with a leaf node reading **`وفّر 123.77ر.س.`** —
"save 123.77" — and `findPriceByShape()` quoted it. The href said
`pdp_npi=…!SAR!281.29!157.52!…`, and 281.29 − 157.52 = 123.77 exactly. Three guards, in order:

1. **`pdp_npi` beats text parsing.** `structuredPriceFromHref()` reads
   `<n>@dis!<currency>!<original>!<discounted>`. The marker field is `6@dis`, not a bare
   `dis` — matching the whole field finds nothing.
2. **`SAVINGS_TEXT` / `SAVINGS_SELECTOR` disqualify the element**, in **both** `pickPrice` and
   `findPriceByShape`. The parent is consulted only when its text is ≤60 chars.
3. **An arithmetic warning** if the chosen price is the *smaller addend* of a triple on the
   row. A warning, not a rejection — three unrelated numbers can add up by coincidence.

**The price-sanity floor would not have caught this and must not be lowered to try.**
123.77 / 281.29 = **0.44**. Any floor low enough to reject that sits above a genuine 60%-off
sale.

### Ask the matcher why, don't guess

`explainMatch()` returns the **named rule** that rejected a candidate — `capacity: query wants
256gb, listing has 16gb/512gb` — and `try:store` prints it per row. Nine guards stack up and
any one turns a real product into an empty cell, all looking identical.

Reading it correctly matters: for `Attack Shark X3` against Jarir, every row came back
`Razer …` / `HyperX …`. That is not a matching bug — Jarir does not stock the brand.

**Every accepted price says where it came from.** `ScrapedOffer.provenance` carries `rawText`,
`parsedValue`, `selectorUsed`, `sourcePage`, `priceType`, `strikethroughRejected`,
`referencePrice`, `sanityRatio`. Diagnostics only — never rendered, and optional so an offer
cached before it existed stays usable. An empty `strikethroughRejected` on a row that visibly
has a discount is the tell that the price selectors have gone stale.

### The score tier is not the bug — it is the only thing holding the line

The obvious reading of "we showed a pricier row than we had to" is that `selectBest` ranks by
score first. **Measured, that does not happen**: across 20 (product × capture) pairs with more
than one accepted row, the row selected was the cheapest in **every** case.

The hypothesis inverts on Amazon's Galaxy S25 page. Eight rows are accepted: three genuine
S25s at 1.00, and five Galaxy A57/A37 rows at 0.667 priced *cheaper* than the 2397 that wins.
**The tier floor is the only reason a shopper is not looking at a Galaxy A37.** So "two rows
that pass every hard rule and differ only in coverage are the same product, compare them on
price" is false on real pages. Never narrow the tier on that reasoning.

### The three candidate caps

Jarir asked for `num_results_per_page=12` and noon hard-coded 16; both are gone. `HyperX Cloud
III Wireless Headset` returned 12 rows on Jarir, all other HyperX models, and the cell read as
"Jarir does not carry it" — at 50 rows Jarir returns 13, and row 13 is the product.

noon's cap was ours too: this file used to claim noon could never offer more than ~15
candidates because names came from `ld+json`. **That cause was wrong and cost two
investigations** — names have come from the DOM `title` attribute for some time, and the sole
limiter was a hard-coded `found.length >= 16`. A live 1.25 MB page has **50 `plp-product-box`
blocks, 50 extracted, 15 `ld+json` entries**.

**Removing the cap is only safe with the screen-size rule.** Uncapping took accepted rows from
1 to 5 and all five were the wrong size — the cap had been *hiding* wrong rows, not preventing
them.

**Amazon's `items.slice(0, 12)` is the third instance and it stays.** On a 48-row capture the
cap hides exactly one accepted row, and that row is a *wrong* match at 1.00. It is
compensating for a real hole: `modelSuffixes` needs a word boundary before the digits, so it
fires on `7R` and never on `a7R`. Fix the hole first.

### Outbound queries are English

Every store is asked on its English locale, so the search term goes out in English.
`toLatinQuery()` covers the raw `?q=` fallback token by token and **never drops a token** — an
unknown word passes through as written.

It runs at **URL construction only**, after the cache key is derived, so **no cached entry is
orphaned by this**. Arabic catalogue fields, Arabic site search and every Arabic path in the
matcher are untouched.

Arabic *letter names* (اكس = X, اس = S) are deliberately not mapped: «اس» is S or Es depending
on the product, and a wrong expansion is worse than a passed-through token.

**Two regressions this design should have predicted:**

- **A sub-brand is not a brand.** Linking `BRAND_PARENTS` into the global `tokenVariants` map
  made `playstation` **free** in `coverage()` (score 0.75 → 1.00) and leaked `sony` into the
  console line group. The parent mapping is now applied **inside the brand rule only**
  (`brandOf`), and `BRAND_PARENTS` keys are excluded from the coverage free pass.
- **`toLatinQuery` normalised Latin words**, deleting the `+` from `S25+` — a guaranteed empty
  cell on **16 products**. A Latin word now goes out verbatim; only Arabic is rewritten.

## Streaming (`/api/prices?stream=1`)

Stores answer at wildly different speeds — Jarir ~340ms, a blocked store only after its full
timeout. Returning one object made every card move at the pace of the slowest.

The endpoint emits **NDJSON**: `start`, one `result` per store as it answers, then `done`.
First price at ~413ms, all four by ~1.9s. NDJSON rather than SSE because the payload is
one-way and the client is `fetch`.

The non-streaming shape is unchanged and still the default; `fetchPricesFromStores` gained an
`onResult` callback rather than a new return type.

While streaming, the cheapest badge is provisional and the UI says so («بانتظار بقية
المتاجر…»). Silently re-ranking under the shopper would be worse.

### Prices fill in automatically

Each product card fetches when it scrolls near the viewport (`IntersectionObserver`, 300px
margin) through a shared client queue (`lib/priceQueue.ts`):

- **One at a time, paced at 5.2s**, matching the per-IP limit on `/api/prices`.
- **Only charged responses cost a delay.** A revisited page whose prices are cached fills
  instantly. Without that, 20 cached products would 429 nineteen times.
- **Only the first `EAGER_PRICE_RESULTS` rows auto-fetch** (default 1). Viewport-triggering
  alone bounds nothing on a short page — all four cards of a 4-result page are visible at
  once, and each call fans out to four stores.

`autoFetch` comes from the server and is false when no store is enabled.

### The queue is generational, not FIFO

`priceQueue.ts` used to be one module-scope `chain = chain.then(task)`. In the App Router the
module survives client navigation, so **the chain outlived the page that filled it**: a new
search waited out every abandoned item at 5.2s each.

- Each page claims a **generation** (`beginPriceGeneration`, once per `PriceSection` mount).
- Dequeue is **newest generation first, oldest item first within it**.
- Unmount calls `cancelPriceGenerationsBefore`, which **removes** older items rather than
  deprioritising them — their call would still charge the caller limit and still ask four
  stores about a page that no longer exists.
- Caps: 8 items per generation, 45s max age. Both drop rather than run.

Measured: a new search starts in **~60 ms** where three abandoned items cost **3 × 5,200 ms**.

Two things that look like bugs and are not. The **first** queued item runs immediately — it
starts before there is anything to prioritise against. And an already-running item cannot be
un-started, so after a navigation the order is `old-1, new-1, new-2, old-2`.

### Cache age is part of the price

`toOffer` read `hit.entry.fetchedAt` and threw it away, so «تحديث الأسعار» had to be clicked
*twice* — once to fetch (returning the same cached price) and once to refresh. The age looked
like a reward for interacting. It is on the `StoreOffer` now, from the same lookup, and the
button always forces.

Relative times render only after mount. `mounted` is threaded `PriceSection →
PriceComparison → StoreCard` rather than re-derived, because server and browser compute «منذ
21 ساعة» against different clocks.

`OfferNotes` in `StoreCard.tsx` is shared with `LiveStoreCard`. The live grid used to render
neither half of the discount pair: `LiveResult.offer` declared only
`{name, price, inStock, exactVariant}`, so `wasPrice` survived the scraper and the API and
died at the client type boundary. **One offer rendering two shapes reads as unreliable even
when the number is right.**

### A discount code is public, so it is a `NEXT_PUBLIC_` variable

`DiscountCodeNotice.tsx` renders a copyable promo code above the price, from
`NEXT_PUBLIC_NOON_DISCOUNT_CODE`. Unset renders **`null`** — no container, no margin.

**The prefix is load-bearing.** The live grid is a client component, so a server-only variable
would show the code on the cached grid and omit it on the live one. The access must be a
**literal** `process.env.NEXT_PUBLIC_…`: Next inlines those at build time, and a computed
`process.env[name]` is `undefined` in the browser.

Three things it does not do, each deliberate: **no percentage or expiry** («كود خصم» is a
claim the shopper can check; «خصم 20%» would be one we cannot support); **no colour of its
own** (green stays reserved for the cheapest offer); **no confirmation it did not earn** —
`clipboard.writeText` rejects on an insecure origin, and the catch stays silent rather than
showing «تم النسخ» over a copy that never happened.

**The label truncates; the code never does.** One `truncate` on the whole line clipped the
code itself to «…OSE». The label is `min-w-0 truncate` and the code is `shrink-0`. Measured:
CLS 0 at 390px, unchanged desktop, button rectangle 294×30 before and after the click.

## The corpus is the proof, not the anecdote

Two corpora, and **the real one is the headline**.

`corpus:matcher` generates both sides from the catalogue, so it can only test vocabulary the
catalogue already contains — and it missed **every** defect listed in this file.
`corpus:real` reads the same matcher against real captured store titles, with their commas,
third-party sellers and bundles.

```
generated   1295 cases,   6 wrong   (sibling conflations)
real       48776 cases, 314 accepted, 101 of 357 classified wrong
            1187 real store titles across 40 captured pages
            amazon 52/106 · noon 28/115 · extra 14/75 · jarir 7/61
```

```bash
npm run --silent corpus:matcher > before.tsv    # then change the matcher
npm run corpus:matcher -- --diff before.tsv after.tsv
npm run corpus:real -- --gate            # the standing bar. Runs in CI.
npm run corpus:real -- --write-baseline  # after reading what changed
```

The diff is classified: **HARMFUL** (moved away from the expected verdict), **HELPFUL**
(moved onto it), **CHURN** (same verdict, different rule). Exits non-zero on any HARMFUL.

**HARMFUL must be 0.** Every guard in this file was added after a wrong price shipped, and
every one produces an empty cell when it over-fires — the corpus is what tells those apart
before a shopper does.

**A case is not only a row that names the product.** The filter was "carries the product's
`baseModel` or its brand word", and a listing stating **only a rival brand** carries neither —
so the entire unknown-brand class was outside the corpus by construction. All three live TV
rows that prompted the brand work were invisible to the gate while being wrong prices at
`high` confidence. A row is now also a case when it shares **three or more** of the product's
non-brand, multi-character name tokens (`N>=2` costs 35k extra pairs to buy 4 rows; `N>=4`
misses two of the three).

**A gate that cannot see a defect class is worse than no gate**, because it gets quoted as
evidence that the class does not exist. When a defect arrives by screenshot rather than by a
red run, **fix the measurement before the matcher**.

### Never compare two rates across different capture sets

The wrong-rate **rose** from 24.7% to 30.4% while the matcher got strictly better: the 24.7%
was 11 categories, the 30.4% is 15, and four categories had zero classified rows and therefore
an *unknown* rate, not a good one. It happened again when the case filter widened and three TV
captures landed: `77 → 105` wrong with no matcher change at all. Compare a before and an after
on the *same* set — which is what `corpus:real --diff` is for.

The gate prints **per-store** rates. "No store may worsen" is a per-store promise, and a total
can hide a trade between two of them.

### How the gate avoids the rate trap

- **It diffs case by case against a committed baseline**, never a stored rate.
- **Both sides are judged against *today's* truth.** Reading `expect` out of the baseline made
  *classifying a row* fail the gate — which penalises the one activity the mechanism exists to
  encourage.
- **It watches the accepted count too.** The case-by-case diff structurally cannot see
  over-acceptance: newly accepted rows are *new keys*. Measured — dropping `SEARCH_MIN_SCORE`
  to 0.30 produced 412 newly accepted rows and `HARMFUL=0`, and the gate said OK. So the
  baseline stores the accepted total and compares it whenever the capture set is identical.

**`tmp/` is gitignored, so the extracted titles are committed and the raw pages are not**
(`real-corpus-titles.tsv`, 180 KB, against 22 MB of HTML). Before that, this corpus could only
be a gate on the machine that took the probes: run anywhere else it found zero captures and
**passed green having measured nothing**. If the gate ever goes quiet, check that file first.
It has a **fourth column** for the brand — without it CI would score the pre-change matcher
against a post-change baseline.

Grow it by copying a probe into `tmp/captures/<store>-<slug>.html`; classify with `corpus:real
-- --accepted`, merge with `--append-truth <file>` (additive and idempotent). **Never seed that
file from the matcher's own verdict.**

### Coverage may fall, when every lost cell is hand-classified wrong

"A rule that lowers the corpus count while dropping a real cell is a regression" read literally
forbids the best change this project can make. A guard that removes fifteen **wrong** prices
and no correct ones lowers coverage by fifteen cells, and that is precisely the trade the
priority order asks for.

> Coverage may fall when **every** lost cell is hand-classified wrong, and the drop must be
> reported with that classification attached.

Three things it does not license. The classification must be a **human's**, in
`real-corpus-truth.tsv` or `cell-truth.tsv` — never the matcher's own verdict, which
calibrates the measurement on the defect. It must be **every** lost cell, not most. And
"reported with the evidence" means the **cell list, not the count**.

### The real cells are a corpus of real query/title pairs

Every cached entry stores `ScrapedOffer.name` — the store's own title — so the (product ×
store) cells holding a price are readable with one `MGET` and no store requests. At the time
of writing that is 128 cells, of which 35 were hand-classified as holding the **wrong**
product. Measure both numbers on every change; the wrong-match rate went 25.6% → 4.2% across
this work while the good cells held at 92 of 93.

**Negative results are not in the cache** (`NEGATIVE_TTL_MS` is 30 minutes), so empty cells
cannot be classified from it. A census of the full grid is ~93% "never fetched", which is
on-demand fetching working as designed, not a coverage problem.

### Rank a rule by products affected, not by cells

A raw count is dominated by page size: one 50-row capture multiplies cells without touching
how many products are blocked. Tablets' `qualifier` is 344 cells and 13 products; laptops'
`base-model` is fewer cells and **60 products**, which is the largest real cell in the table.
`audit:coverage` ranks by products. A category with **zero classified rows** has an unknown
wrong-rate, not a zero one.

### Never conclude anything from truncated output

Three wrong diagnoses came from reading the first five rows — `Intel Core i5-14600K` looked
like an inconsistency until the full amazon title turned out to say "Processor". Every tool
prints `showing N of M`; `corpus:real -- --accepted` prints whole titles. If a report says a
rule never fires, check the tool measures what the app runs — counting through `explainMatch`
instead of `scoreMatch` reported `no-identity` and `low-score` as zero-fire, which looks
exactly like the real defect.

### A rule with zero fires is suspect until explained

`audit:vocab` counts every rule's rejections across the generated corpus and every captured
row. Zero is not proof of a bug — it is a question that always deserves an answer, and **three
real defects have had exactly this signature**.

- **unreachable** — `tokenizeForMatch` splits the entry, so the rule can never see it. `5g`/
  `4g` in `NOISE_TOKENS` and `i3`/`i5`/`i7`/`i9` in `COMPONENT_MARKERS` are still in this state,
  each handled by a workaround elsewhere. Recorded in `vocab-exemptions.tsv` under
  `roundtrip:`; a **new** one fails the run.
- **dead** — survives tokenisation but appears in no real text we hold. Mostly alternate
  spellings kept deliberately.

### Every diagnostic must hand the matcher what production does

`metrics:matcher` and `audit:vocab` both called `scoreMatch` without the brand field, so both
reported *no change whatsoever* on a commit the real corpus scored at 31 fewer wrong rows, and
`brand-field` read as a zero-fire rule. **Four tools in this project have misreported by
handing the matcher less than production does.**

Two structural lessons:

- **Anything that calls `explainSelection` was right for free** — it takes the whole
  `RawCandidate` and does its own per-store gating, so five tools needed no change. **Pass the
  row, not its fields.**

  The compiler used to be unable to help, and that was verified rather than asserted:
  `scoreMatch(queryText, candidateName, requireCapacity, baseModel, statedBrand)` ended in a
  run of optional parameters, so both of these compiled clean under `--strict`:

  ```ts
  scoreMatch("q", "n", true, "basemodel");             // no brand — compiled
  scoreMatch("q", "n", true, "Samsung", "basemodel");  // swapped  — compiled
  ```

  The trailing parameters are now one named `MatchOptions` object, so both are compile errors.
  Vigilance was the mitigation twice and failed twice. The two strings stay positional: they
  are required, and a title passed as a query fails loudly and immediately.

  A row parameter is still better: **when a new signal enters the matcher, the question "which
  call sites need updating" should have the answer "none".**
- **The cache-reading tools could not be fixed in the tools.** They re-score a cached offer's
  `name`, and the cache did not store the brand. `ScrapedOffer.brand` is the fix. **A
  diagnostic reading a stored record can only be as faithful as the record** — when a new
  signal enters the matcher, ask what *persists* it, not just what passes it.

## Before you add a product or a word

```bash
npm run check:product            # the gate — also runs before test:scrape
npm run check:product -- iphone  # one product, or any id substring
npm run audit:vocab              # dead rules, tokenisation, bilingual table
npm run corpus:real -- --gate    # the standing bar: wrong count may not rise
npm run report:suspicion         # where the next defect probably is
npm run metrics:matcher          # the four numbers that must not move
```

### The four shapes

Nearly every defect in this file is one of four things. A new symptom is almost never a new
*kind* of problem, so the cheapest first move is to ask which of these it is:

1. **The catalogue and the store write the same fact differently.** `43"` vs `50 Inch`, `S25+`
   vs `S25`, `46mm` vs `46 Smartwatch`. `normalize()` erases the mark, both sides key different
   slots, and *absence is silence*. **Caught by:** the `notation` check in `check:product`.
   **Tell:** no price on any store, and the two strings look identical when printed.
2. **A word that names the product is read as something else.** `case` on a watch, `plus` in
   «ون بلس», `G` in `Logitech G`. The listing is a *perfect* match and one guard rejects it.
   **Caught by:** `corpus:real`, never the generated corpus. **Tell:** `try:store` names one
   rule and the rejected title is obviously the right product.
3. **A vocabulary entry destroyed by tokenisation.** `5g`, `i5` — entries that have never
   matched once. **Caught by:** `audit:vocab` round-trip. **Tell:** a rule with zero fires.
4. **`identityPrefix` cut the title at the first comma.** Everything after it is invisible to
   the exclusion rules — which is what the prefix is *for*, and also why a TV's model code and
   Jarir's entire spec list fall outside the identity. **Tell:** the same query behaves
   differently on Jarir than on amazon/noon.

A fifth is not a matcher shape at all and is the biggest single cause — see below.

### `check:product` — seven checks

| failure | what it means |
| --- | --- |
| **self-match** | the product does not match its own name. Dead data — an empty cell on every store. In practice always a `baseModel` the name never states. |
| **arabic-parity** | `nameAr` does not resolve to the product. **Latent exposure, not an active defect** — see below. |
| **sibling** | it matches, or is matched by, another product of the same brand and family. A wrong price. Checked **both directions** against every peer — the generated corpus only compares within a category, and the worst real conflations cross categories. |
| **base-model** | the required token is a `CATEGORY_NOUNS` entry, so every competitor satisfies it, or it appears in neither the name, `nameAr` nor the keywords. |
| **under-specific** | the name matches itself but no listing that names the device it fits. |
| **price** (warn) | `basePrice` is >3× or <⅓ its `category/type` median. Never displayed, but `explainPriceSanity` and `CATEGORY_PRICE_FLOOR` divide by it — a 10× typo shows up as a working guard going quiet. |
| **notation** (warn) | the name carries a mark `normalize()` erases with nothing to spell it out. |

**The baseline is not an exemption list.** `check-product-baseline.tsv` holds 605 known
failures, so the gate answers *did this commit make it worse*. Every line is a product that
will show a wrong or missing price somewhere. Shrink it; never grow it to turn a run green. A
baselined entry that starts passing fails the run too (`FIXED`), so the file cannot rot.

### A name that matches itself and nothing a store sells

`apple-smart-folio-ipad` passes `self-match` at **1.00** and cannot match a single thing Apple
sells: the real product is `Smart Folio for iPad Pro 13-inch (M4)`, and `Pro` is a
`MODEL_QUALIFIERS` entry the query never asked for. Every guard is correct and the product has
no price anywhere.

**Self-match is structurally blind to this and always will be.** It asks whether a name
matches itself, and the vaguer a name is the more certainly it passes — the defect is a
relation between the name and the *world*. The catalogue already carries a second string:
`fits` names the device, which is the word a store puts in the title.

**Read the rule name, not the count.** `qualifier`/`generation`/`model-number` mean genuine
under-specificity. `brand` means the fits entry is another manufacturer's device, which is the
third-party-case shape under **Knowingly unfixed**.

22 products fail today, all accessories, and they sit in the baseline. Note the tension this
exposes rather than resolves: **"accessory names should not embed the device model"** is a
deliberate convention, and it is exactly what makes these unmatchable. The check's job is to
stop the class being invisible.

### amazon.sa answers the English URL in English

This file used to say in several places that amazon.sa answers an English URL with an
**Arabic** title. It is no longer true, and the stale note misdirected work once. Measured
across five amazon captures: **237 rows, 0 with an Arabic title.**

- **The 512 `arabic-parity` baseline entries are latent exposure, not 512 empty cells.** No
  enabled store currently answers in Arabic. They become live the moment one does — which is
  why they stay in the baseline and the gate keeps counting them.
- **The bilingual rule for vocabulary stands unchanged.** Every defect it was written for was
  real when found, and the site's own search, the catalogue and every `nameAr` are Arabic
  regardless of what a store returns.
- **Do not spend a live probe re-confirming this.** It is re-checkable offline.

### An empty cell is usually the store's answer, not the matcher's fault

`npm run audit:probes` classifies every capture taken with that product's own query. Measured
over 37 probes, **15 produced no accepted row**:

| | n | ours? |
| --- | --- | --- |
| store does not stock it — page of on-brand near-neighbours | 10 | no |
| store's search returned unrelated stock | 3 | mostly "not stocked" too |
| store's search ranked accessories over the device | 2 | yes, but not via the query |

**Shortening the outbound query was tested and made it worse, 3 times out of 3.** `WD Blue
SN580 NVMe SSD 1TB` → 49 rows of *blue-coloured* products; the shorter `WD SN580` → 45 rows of
**water dispensers**. `Dell UltraSharp U2723QE 27" 4K` → 5 monitors; `Dell U2723QE` → 1 HP
desktop. The long query is better at every store tested, and an off-topic page is mostly what
these engines return when they have **no match at all**.

The genuinely unreachable case is the accessory flood, and no query text fixes it: amazon
answers `Apple AirPods Pro 2 (USB-C)` with 46 rows of which **not one is an AirPods Pro**.
**The lever is `store-skus.ts`, not the matcher and not the query.**

`audit:probes` also prints **store-search coverage** — of the products actually probed, how
many the store surfaced. The denominator is *probes, not the catalogue*, and that is the honest
bound. Currently 22 of 37 (amazon 6/7, extra 5/7, noon 7/12, jarir 4/11). Several categories
have one probe; a rate over a sample of one means nothing.

**A narrow query is not a failure.** Four live probes in one window: `Hisense TV` returned 50
rows, `Hisense 65 ULED U8N 4K` returned 2, `Hisense 43" 4K A6N` returned 3 of which the matcher
accepted 0. All four were 200 OK in 558–941 ms.

### Pinning is the structural fix, and the truth file makes it safe

`npm run pin:skus` reports which SKUs can be pinned from evidence **already on disk**. It
replays `explainSelection` at the production row cap, so a pin is the row the pipeline would
actually have chosen.

Measured over 37 captures: **69 pinnable, covering 61 distinct products.** Only 128 of 2,724
grid cells are reachable from disk at all — captures are the bound, and pinning the whole
catalogue is a 2,724-request spend and a ban-risk decision rather than a code change.

**The load-bearing part is that `confidence: high` is not correctness.** The first run offered
to pin amazon's `Sony Alpha A7 III` as `philips-243v7-24` — at `high`, because the confidence
rule asks whether the listing *stated* a brand, family and code, not whether it is the product.
Cross-checking against `real-corpus-truth.tsv` moved 27 cells out of "pinnable". **Never pin
the matcher's own verdict.** A row nobody has classified is reported as `unverified`.

### Why the wrong rows are wrong — the four buckets

Two of three WRONG rows in one audit had **no rejecting rule to blame**: every token was
present, the brand agreed, and the listing was simply a *more specific* SKU. So the 93
hand-classified wrong rows were bucketed:

| bucket | rows | products | what it is |
| --- | --- | --- | --- |
| **other** | **45** | **19** | mostly the `baseModel` token satisfied by a *compatibility* mention |
| accessory-or-bundle | 28 | 15 | a case, strap, stand or bundle that survived the accessory rules |
| under-specified catalogue name | 16 | 10 | the listing is a more specific SKU of the same product |
| rival-brand | 4 | 4 | the closed-world brand hole, measured twice and closed |

**The largest bucket is a different defect and worth naming.** The dominant shape is a
`baseModel` satisfied by a listing that merely says what it is *compatible with*:
`galaxy-buds-fe` accepts **thirteen Galaxy S25 FE phones**. `looksLikeCompatibilityItem` exists
for exactly this and is not reaching them.

The capture-independent bound on under-specification is **28 of 681** products whose
discriminating tokens are entirely contained in a same-brand sibling's name — but most are
already covered (`Pro Max`, `FE`, `Plus` are `MODEL_QUALIFIERS` entries). The uncovered residue
is where the extra word is something no rule knows: `Touch ID`, `Combo Desktop`, `V2`, a
trailing `Q`.

Fixing the catalogue is cheap for the sixteen and does nothing for the forty-five. **Pick the
bigger one first.**

### `for` splits a title, and the query says which half matters

`Sony Disc Drive for PlayStation 5` and `Sony DualSense Wireless Controller For PlayStation 5`
are the same shape, and one is an accessory. Position, window size and marker lists were all
tried; every one rejects the DualSense, which is a real cached cell. What separates them is the
*query*: are the identifying words before the `for` (this is the product) or after it (this is
something for it).

The edition words moved with it. `digital`/`disc` reject only in the **absent** direction — a
store names the edition even where only one exists. There is no disc PS5 Pro, yet Jarir writes
`PlayStation 5 Pro (DIG)`, and reading that as an unrequested qualifier rejected the genuine
console at 3,799 SAR.

### `keyboard` must never enter `ACCESSORY_TERMS` — measured

It looks like the fix for a third-party keyboard case answering Apple's Magic Keyboard, and it
destroys the category. `runSearch` routes an accessory-intent query to **accessories only**, so
any query containing the word stops returning devices the moment one accessory matches:

| query | today | with `keyboard` in the set |
| --- | --- | --- |
| «keyboard» | 28 device keyboards | **2 accessories, 0 keyboards** |
| «كيبورد» | 28 | **3 accessories, 0** |
| «apple magic keyboard» | 2 devices | **1 accessory, 0** |

The plainest query a shopper can type would return no keyboards at all. The cost is the primary
navigation path for a 28-product category; the benefit was two matcher rows.

**The type group in `PRODUCT_LINE_GROUPS` is the right lever and costs nothing here**, because
it is read only by the matcher and never by site search. General shape: **a word that separates
two *listings* belongs in the matcher's vocabulary; only a word describing what a *shopper is
asking for* belongs in `ACCESSORY_TERMS`.** Measure the routing before adding to that set —
`runSearch(q, {}).matches` is one call.

## Measured twice, same answer — the closed list

Two levers have been measured from two independent kinds of evidence and returned the same
verdict both times. Re-open one only with **new evidence** — a capture set that did not exist
when it was measured, or a defect it would have caught. **Not with a new argument; both already
survived a good argument.**

| lever | result, both times | why it stays closed |
| --- | --- | --- |
| **strict closed-world brand** — *"the listing leads with a word the catalogue has never used, and the query's own brand is known and absent"* | **15 wrong removed, 2 correct lost** (`Colorful Dual GeForce RTX 4070`, a genuine board partner; a `Video Doorbell + Echo Show 8` bundle whose field is `Ring`) | coverage may fall only when *every* lost cell is classified wrong. Two correct cells makes it an ordinary trade-off |
| **screen size fused into the model code** — read `QA55…`, `55E7Q` as an `inch` slot | reaches **the same single row** the one-character `numberSlots` fix reaches, and **adds a false reading** — it takes the `60` out of `Q60D` as a size | strictly dominated. Buys nothing the cheap fix does not, and invents a size where the title states a model |

`ring: "amazon"` in `BRAND_PARENTS` would recover one of the two losses. That is a real one-line
fix and it still leaves `Colorful`, which cannot be added to `BRAND_TOKENS` — `Colorful Quantum
Crystal` appears inside TCL's own titles, the Cooler Master shape exactly.

The fused-size lever is the sharper lesson, because it *looks* like the more thorough fix. It is
the same shape as `BRAND_EXCLUSIVE_TOKENS` reading `QLED` as evidence of Samsung: a pattern
inferred from where digits sit, applied to a field that already states the answer somewhere
else. **A guessed pattern is worse than a missing one** — the missing one is an empty cell and
the guess is a wrong number.

Note what is *not* on this list. The **leading-size slot** and the **panel line** both shipped,
measured once and found clean. A lever being adjacent to a closed one says nothing about it.

### Ecosystem inference — rejected, do not propose it again

The idea that a platform word names its maker (`webOS` → LG, `Tizen` → Samsung, `VIDAA` →
Hisense) is wrong twice over.

**It does not exist and never did.** Those words appear in exactly one file,
`src/lib/data/tv.ts`, inside `extra:`/`connectivity:` **spec** fields — and specs are kept out
of `blob`. Nothing in `src/lib/scrape/` has ever read them. A brief assuming otherwise sent one
investigation looking for a rule that was never written.

**And the captures say it would be wrong.** `Classpro 70 inch 4K UHD webOS Smart LED TV` is a
Classpro set licensing LG's operating system. Licensed platforms are the norm in the budget TV
market — which is what makes the signal attractive and what makes it useless.

### Code-shape-as-brand-evidence is dead — the TV column says why

Reading a rival's model-code shape as evidence of the maker was named as the only remaining
lever on the unbranded Hisense row. **Reading the brand field removed the need, and re-measuring
removes the case for it.** TVs went from 39 accepted / 30 wrong (76.9%) to 26 / 17 (65.4%).

Read the eight surviving amazon rows and the lever disappears: **three state `Samsung` correctly
and are the wrong Samsung** (a 75-inch Q60D answering a 55-inch query — a `modelCodes` and
screen-size failure inside one brand); **three state a rival brand outright in words** (`Visio`,
`TIT`, `Flexy`) — a code shape is a *guess at* what a field already states; **one states nothing
and its code is its own**; **one is a TV answering a `Chromecast` query**.

So the remaining TV defect is **not a brand problem**. The work that reaches it is same-brand
model-code and screen-size discrimination. **Do not revive code-shape inference on the strength
of a category-level rate — read the rows.**

## Knowingly unfixed

- **The remaining corpus sibling pairs** — all the "absence" half of the line-word class: the
  query names something (`ANC`, `True`, `HS80`) and the listing simply does not. Rejecting on
  absence is what manufactures empty cells, so they stay. `anc` and `true` were tried as model
  qualifiers and reverted: they reject `Sony WF-1000XM5` and `AirPods Pro 2` against their own
  listings, because "True Wireless" and "ANC" are category vocabulary for earbuds.
- **`8BitDo Ultimate` ← `Ultimate 2 Wireless`, `Corsair HS80 MAX` ← `Virtuoso Max`.** Both are a
  listing stating a designator the query does not. `baseModel` cannot separate them: `hs80`
  tokenises to `hs`+`80` and has no Arabic one-token form, so requiring it trades a wrong price
  for an empty cell on «كورسير اتش اس 80». A catalogue-derived "this word names a *different*
  product of the same brand" rule would reach both and is the obvious next move; it needs
  measuring against real cells first.
- **`Xiaomi Watch S4 46mm` ← amazon's `Watch Series 11 GPS 46mm`.** Exposed when the watch-case
  material rule landed: `s4` tokenises to `s`+`4`, `watch` is not in `CATEGORY_NOUNS`, so the
  row's only missing token is the `4` and `no-identity` needs *all* of them missing. Four wrong
  rows against twenty removed elsewhere. **Accidental cover is not cover.**
- **`Nikon Zf` is required as one token.** `baseModel` was the category noun `body`, which let a
  `Z6 III` answer at 11,499 SAR. Nikon's own `Z f`, spaced, would not satisfy it — no store
  title in hand spells it that way.
- **`Hisense 43" A6N` ← `43A61N`** — one real cell, an over-rejection. noon fuses the screen size
  onto the model, giving `a:61` against `a:6`. Accepting it back means admitting size-fused codes
  generally, which reopens several wrong prices. **This is a `numberSlots` case, not a
  `modelCodes` one**, and the distinction cost a round trip: `modelCodes` was taught to strip a
  leading screen size precisely to close this, and the row still rejects on `generation`. Pinned
  by a test so the next reader does not repeat the attempt.
- **The multi-model-code signal was evaluated and not shipped.** "A listing naming three or more
  model codes is an accessory" fires on **6 genuine device listings and 0 accessories** — modern
  TV titles routinely name model + processor + generation. The Dyson parts kit it was meant to
  catch is caught by `attachments` in `ACCESSORY_TERMS`.
- **A third-party case naming the host device is not a brand conflict.** noon's `Gear4 Apple
  iPhone 17 Silicone Magsafe Case` says "Apple" because a case has to name the phone it fits.
  Price sanity is the guard there (21.78 / 249 = 0.087), not brand.

## Launch-traffic settings, and when to revert them

Loosened on purpose for a low-traffic launch where concurrent-user ban risk is near zero. Every
one is env-configurable; the table is the trigger to tighten.

| setting | launch default | revert to | when |
| --- | --- | --- | --- |
| `FETCH_MAX_HOSTS` | 4 | 2 | sustained concurrent searches |
| `STORE_TIMEOUT_MS` | 6000 | 8000 | `timeout` appears in `[scrape.span]` for stores that used to succeed |
| `CACHE_READ_BUDGET_MS` | 1000 | 400 | after moving Redis into the deployment's region |

**`SCRAPE_MIN_INTERVAL_MS` cannot loosen anything.** It is a floor (`Math.max(configured,
floor)`), and all four stores are configured above any value you would set it to. The knob that
changes pacing is `SCRAPE_INTERVAL_AMAZON_MS` and friends. **The per-store defaults are
evidence, not guesses** — amazon served bot-check shells after ~10 quick requests and aliexpress
blocked us twice during testing, so lowering those two is the most likely way to get blocked.

**The cache read budget is a symptom.** The configured Upstash instance is not co-located with
the app: a full-page `MGET` is ~290ms in steady state, and the first calls in a fresh process
run 863ms → 446ms before settling, which is why `instrumentation.ts` warms the connection three
times at boot. Moving Redis into the deployment's region makes the read ~10ms and this section
moot.

## Constraints to preserve

- **Scraping is not a code decision.** Each store's ToS restricts it; it needs legal review
  before shipping (see `README.md`). The pipeline ships disabled — do not flip a `SCRAPE_*` flag
  on someone's behalf, and do not add a default that turns one on.
- **The user-agent identifies the bot; it is not for evading blocks. If a store blocks you, that
  is an answer.** `UA_POOL` exists so a default install doesn't look like a malformed client, not
  to get around a 403. The UA is chosen **once per process, not once per request** — re-rolling
  made one IP announce three different browsers and OSes in sequence, which is the loudest bot
  signal a fixed IP can emit. Pinning it is strictly *less* evasive: one deployment presents one
  identity, which is what a store's rate limiter needs to throttle us fairly instead of treating
  us as a swarm. The right response to a block is to ask less often (see the AliExpress lane and
  the shared cross-instance rate limiter), never to look like someone else — no header or TLS
  fingerprint spoofing to defeat a store's anti-bot layer.
- **`externalId` only ever comes from a real URL** (`/dp/<ASIN>`, a Jarir slug) or a
  hand-verified entry. A fabricated SKU sends shoppers to a hard 404; `undefined` correctly
  degrades to a store search.
- Product images are locally generated SVG data URIs and store "logos" are brand-coloured initial
  chips — real assets need rights from each store. **A store's own photo is renderable but ships
  off**: see *Store photos are a flag*.
- Outbound links carry `rel="nofollow sponsored noopener"` and the footer shows the Arabic
  affiliate disclosure, required by Amazon Associates.
- Results pages set `robots: { index: false }` — **except the fifteen category landings**.
- An affiliate tag still holding `ADD_YOUR_…` is treated as absent; `cleanUnresolved()` strips the
  empty `tag=`. Each store's fallback search URL lives in **three** places that must stay in sync:
  `FALLBACK_SEARCH` in `affiliate.ts`, `.env.local`, `.env.example`.

## The indexable surface

Everything Google reads is built from `SITE_URL` in `src/lib/seo.tsx`. **Set
`NEXT_PUBLIC_SITE_URL` before launch.** Unset it falls back to `http://localhost:3000`, and the
failure mode is not an error — the site happily serves `<link rel="canonical"
href="http://localhost:3000">` to a crawler.

`metadataBase` is the line the rest depends on: without it Next emits `og:image` and `canonical`
as **relative** paths, which every crawler resolves against its own origin.

**Canonical is set per page, never in the root layout.** Metadata is shallow-merged down the
tree, so an `alternates.canonical` on the layout is inherited by every page that forgets to
override it — and the pages most likely to forget are the result URLs.

### The exception, and the path check that is the whole guard

Results are noindex because the route can mint a URL for every string a shopper types. That
reason does not reach the **fifteen** URLs the home page's category tiles link to. So
`categoryLanding()` allows indexing only when **all** hold:

1. a known `category`, **and**
2. the path segment is **that category's own Arabic label**, and
3. no `brands` / `min` / `max`, and
4. page 1.

**Condition 2 is the guard, and the first cut shipped without it.** `?category=` is
crawler-supplied and the path segment is free text, so `/results/<anything>?category=smartphones`
passed every other test, rendered the same fifteen listings, and **canonicalised to itself** —
the unbounded indexable set the constraint exists to prevent, reintroduced by the very exception
meant to be narrower than it. The property being protected is *enumerability*, so every condition
is an equality against the enumerated set.

`categoryLanding` returns the `Category`, not a boolean, so the caller builds the canonical from
`categoryUrl()` too. **A canonical re-derived from the incoming request can only ever point at
itself.**

**Three files must name the same URL** — `sitemap.ts`, the home page's tiles, and this canonical
— or the sitemap advertises pages whose own markup says `noindex`. All three call `categoryUrl()`.
`test:seo` asserts every sitemap URL is one `categoryLanding` accepts, and is
**positive-controlled**: deleting condition 2 turns exactly the four trap assertions red.

### `Disallow` and `noindex` are alternatives, never a pair

The first cut of `robots.ts` disallowed `/*?brands=`, `/*?page=` etc. Wrong twice over.

**It does not match:** `?` is a **literal** in robots.txt, not a wildcard, so `/*?page=` matches
`…?page=2` and never `…?category=x&page=2` — the only form a paginated URL takes here.

**And had it matched it would have been worse.** Those pages carry `robots: { index: false }`, and
**a crawler forbidden to fetch a page can never read the `noindex` on it** — the URL stays
indexable from an inbound link, with no snippet and no way to remove it. `robots.ts` disallows
`/api/` and `/go/` only. `/search` is crawlable on purpose: it is a 308, and blocking a redirect
strands whatever still links to the old path.

### `lib/seo.ts` holds no JSX, and that is a constraint

`JsonLd` lives in `components/JsonLd.tsx`. The suites in `scripts/` run under plain node, which
strips types but **cannot parse JSX**, so one component in `lib/seo` made the whole module —
`categoryLanding` included — impossible to import from a test. Teaching `ts-hooks.mjs` about
`.tsx` would not help: the parse is what fails, not the resolution. **Logic in `lib/`, JSX in
`components/`.**

### Structured data is generated from the page's own strings

`listingLd()` builds `Product`/`AggregateOffer` from `bestOffer` — the same number «السعر الأرخص»
is computed from — and **omits `offers` entirely for a product with no fetched price**. A price in
markup that is not on the page is a policy violation and is the invented-price failure this
project deleted a whole code path to avoid.

Same rule on `/about`: the four Q&A sections and the `FAQPage` markup render from one `FAQ` array.

**The OG card is Latin by construction.** `opengraph-image.tsx` renders a card containing **no
Arabic string at all** — a mock price comparison, Latin numerals — because `next/og` ships Latin
faces only and «قارِن» would render as tofu. The `og:title` beside it is still Arabic. Swap for an
Arabic card when a licensed face is bundled; only `fonts` on the `ImageResponse` changes.

### A page past the last one threw, and `error.tsx` hid it

`logSearch(result.items[0].product.id)` ran after a `total === 0` guard, which cannot see the case
where the query matched but *this page* is empty. `?page=999` gives `total: 9, items: []`, so the
render threw — surfacing as a **200** only because `error.tsx` painted a generic error page for a
URL with an ordinary answer.

`EmptyState` is the wrong destination too: «لا توجد نتائج مطابقة» is a lie when the catalogue holds
`total` matches one page back. The out-of-range branch says so and links to page 1.

## Store photos are a flag, and the flag is about rights

Every fetcher populates `ScrapedOffer.imageUrl` and **`toOffer` was dropping it** — byte for byte
the `fetchedAt` defect: the request was paid for, the field was cached, and the one line carrying
it into `StoreOffer` was missing.

`NEXT_PUBLIC_STORE_IMAGES=1` renders it. **Off by default, and that is the rights constraint, not
a performance one** — store photography is licensed to the store, the same class of question as
`SCRAPE_*`, settled the same way: not in code.

What it does **not** cost is a third-party request. `next/image` fetches the original server-side
and serves an optimised copy from this origin, so a shopper's IP never reaches a store's CDN. The
trade is that `next.config.ts` must list every CDN hostname. Positive- and negative-controlled: a
listed host serves `200 image/jpeg`, `evil.example.com` gets `400`.

`ProductThumb` picks the photo from **any** store that has one, not a preferred one. Ordering by
store would mean an Amazon-only product renders a photo while an identical Jarir-only product
renders a tile, for no reason a reader could infer.

### "Some products get a picture, some don't" was two separate defects

| store | before | after | host |
| --- | --- | --- | --- |
| amazon | 572/572 | 572/572 | `m.media-amazon.com` |
| extra | 393/393 | 393/393 | `media.extra.com` |
| jarir | 244/244 | 244/244 | **`ak-asset.jarir.com`** |
| noon | **0/679** | 679/679 | `f.nooncdn.com` |

**noon returned no image at all.** Its real path is `extractFromHtml`, and that extractor never
read one.

**The hostname list was written from memory and was wrong for Jarir.** It said `cdn.jarir.com`.
`next/image` does not throw on an unlisted host — it renders a URL the optimiser answers `400`, so
the card shows the broken-image glyph, which is **worse than the tile it replaced** and logs
nothing. Hence `src/lib/storeImageHosts.ts`: one list, imported by `next.config.ts` *and* by
`ProductThumb`, which rejects a non-renderable URL before rendering it.

AliExpress is **deliberately not in the list** — there are no AliExpress captures, so its host is
unmeasured, and a guess is the defect above.

**Read noon's image by the `/p/` path, never by class or SKU.** Measured: `/p/` 679/679, the hashed
class 661/679, the SKU inside the URL 457/679. The SKU looks like the natural key and would have
dropped a third of the rows silently. The `/p/` prefix also excludes the **placeholder** — the
first `<img>` in every image section is `media-placeholder.svg`, so "first image in the block"
returns a grey SVG for every row and looks like it is working.

**A cached price predates the fix.** `imageUrl` is stored on the cache entry, so noon cells already
in Redis carry no photo until they turn over. `npm run cache:clear` forces it. An unchanged card
after enabling the flag is usually this, not a bug.

### A pinned SKU had no photograph

`parseProductPage` and `buildOfferFromProductJson` both assembled a `ScrapedOffer` with **no
`imageUrl` field at all**. One SKU is pinned today, which is the only reason nobody saw it — and
*Pinning is the structural fix* lists **69** more as pinnable.

Read from **`og:image`**, not a per-store selector, because there are no product-page captures on
disk: a hand-written selector per store is the same unmeasured guess that put `cdn.jarir.com` in
the host list. It ships without a live probe because it is **strictly non-regressive**: no tag
yields `undefined`, and a URL on an unmeasured host is rejected by `isRenderableStoreImage`. All
four attribute spellings are pinned — a regex assuming `property` precedes `content` is a rule that
silently never fires.

### A search shows a photo without a single extra request

A fresh search is by definition products nobody has fetched, so the server — which renders from the
price cache and **never** the network — has no photo. The picture would appear on your *second*
search, which is the «تحديث الأسعار» defect wearing a different coat.

**The photo was already on the wire.** `/api/prices` streams a complete `StoreFetchResult`, and
`imageUrl` died in `LiveResult.offer`, the same client type boundary where `wasPrice` died. **Never
"solve" this by fetching an image on the render path** — a results page is 20 products, and 80
outbound requests per page view is the abuse the rate limiter exists for.

`ProductCardBody` is the lift: the thumbnail is in the card header and live prices in the footer,
so the nearest common parent owns the photo; the middle passes through as `children` and stays
server-rendered, so the scrape config never enters the browser bundle.

**Amazon first, and it is an ordering, not a filter** (`PHOTO_STORE_ORDER`). Amazon shoots on white
with consistent framing, so a grid sourced Amazon-first reads as one set rather than four studios.
Filtering to Amazon alone would delete the other three and re-create the missing-picture complaint.
**`SCRAPE_AMAZON=1` is required for Amazon to ever be the source.**

`pickStorePhoto` lives in `storeImageHosts.ts` and is called by both the cached card and the live
grid, so a live price replacing a cached one cannot change which photo the product has.

**The generated tile is the placeholder, via `blurDataURL`.** `next/image` paints nothing until the
remote bytes arrive, so the box went tile → *blank* → photo. The tile is already generated for the
fallback, so handing it over costs no element and no request, and covers the one failure the host
allowlist cannot: an allowed host that 404s. The `<Image>` is keyed on the URL so a photo arriving
after first paint remounts and replays `settle` — without the key React swaps `src` in place and the
picture changes in a single frame seconds after the card settled.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
