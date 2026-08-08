import { PRODUCTS } from "../products";
import {
  BRAND_TOKENS,
  CAPACITY_UNITS,
  CATEGORY_NOUNS,
  NOISE_TOKENS,
  SLOT_UNITS,
  modelCodes,
  standaloneLetters,
  capacityTokenIndexes,
  componentTokenIndexes,
  tokenizeForMatch,
} from "../scrape/tokenVariants";

/**
 * Is this generated string a **product name**, or the shopper's query restated?
 *
 * Nothing here touches the matcher. It runs one step earlier, on the model's
 * output, and it exists because the two defects it catches are invisible to
 * every guard in `priceFetcher.ts`:
 *
 *   `AOC 27" IPS QHD 165Hz 1ms Gaming Monitor`
 *   `Samsung 55" QLED 4K 60Hz Smart TV`
 *
 * Those are not products. They are the query translated into English with a
 * brand bolted on, and they carry **no model token at all** — so there is
 * nothing for `model-number`, `generation`, `modelCodes` or `no-identity` to
 * reject on, and every unbranded bargain row on the page scores 1.00 against
 * them. Measured on the 15-name diagnostic: 6 of 15 generated names were this
 * shape and **every wrong cell came from those 6**; the 9 that named a model
 * produced 20 correct cells and 0 wrong ones.
 *
 * Both rules only ever *drop* a generated name. The AI path is therefore
 * strictly stricter than the ordinary one, never looser — a name that survives
 * is priced by exactly the pipeline a catalogue product is.
 */

/** `43"` → `43 inch`, so the size gets a unit the way `spellOutInches` gives it one. */
function spellOutInches(text: string): string {
  return text.replace(/(\d)\s*["”″]/g, "$1 inch ");
}

/**
 * Every token the catalogue uses inside a spec field.
 *
 * Derived, not listed — the same construction `BRAND_EXCLUSIVE_TOKENS` uses to
 * drop panel words, and for the same reason: a word that describes a screen, a
 * chip or a refresh rate is a spec, whoever sells it. Adding a product adds its
 * vocabulary, and there is no second table to drift.
 *
 * It earns its keep on the two words a hand-list would have missed. `Rapid IPS`
 * and `OLED evo` read as model names to a human; both are already spec text in
 * `src/lib/data/`, so `MSI 27" Rapid IPS QHD 180Hz` and `LG 55" OLED evo 4K`
 * are rejected without anybody having to notice them first.
 *
 * **`extra` is excluded, and it is the one field that had to be.** The other
 * eight hold spec *values* and contribute 29–194 tokens each; `extra` is free
 * marketing text and contributes 1,012, among them `iphone`, `air` and `ult` —
 * product lines that leak in through compatibility notes («متوافق مع iPhone»).
 * Including it rejected 57 real catalogue names, `Apple iPhone Air` and
 * `Sony ULT WEAR` among them. Measured per field; the count is the tell.
 */
const SPEC_FIELDS_EXCLUDED = new Set(["extra"]);

const SPEC_VOCAB: Set<string> = new Set([
  ...PRODUCTS.flatMap((product) =>
    Object.entries(product.specs ?? {}).flatMap(([field, value]) =>
      typeof value === "string" && !SPEC_FIELDS_EXCLUDED.has(field) ? tokenizeForMatch(value) : [],
    ),
  ),
  /**
   * The spec **field names**, which are not in any spec **value**.
   *
   * `specs.ram` is `"16GB DDR5"` — the word `ram` appears nowhere in it, nor in
   * any catalogue product name, so `ram` survived every disqualifier and became
   * the line word of `ASUS Gaming Laptop RTX 4060 16GB **RAM**`. That is the
   * GPU-only laptop name this gate is supposed to reject, passing on the label
   * of the spec beside it.
   */
  ...PRODUCTS.flatMap((product) => Object.keys(product.specs ?? {})),
]);

/**
 * Units worth comparing, and what each canonicalises to.
 *
 * `SLOT_UNITS` and `CAPACITY_UNITS` are sets of *variants*, so a canonical form
 * has to come from somewhere; this is that map and nothing else reads it. The
 * Arabic forms ship in the same object as the English ones, per CLAUDE.md — a
 * refresh rate a shopper writes «144 هرتز» must key exactly where `144Hz` does,
 * or the whole rule is silent in the language the site is written in.
 *
 * `hz`, `mhz` and `ghz` stay three separate keys on purpose: a CPU clock and a
 * panel refresh rate are different axes and folding them invents a conflict.
 *
 * `ms` is here for `namesModel` rather than for any comparison. Without it the
 * `1` of `1ms` is an unqualified number, and every `27" IPS QHD 165Hz **1ms**`
 * spec sheet passes the gate on a response time.
 */
const UNIT_ALIASES: Record<string, string> = {
  ...CAPACITY_UNITS,
  hz: "hz",
  هرتز: "hz",
  mhz: "mhz",
  ghz: "ghz",
  ms: "ms",
  inch: "inch",
  بوصه: "inch",
  انش: "inch",
  k: "k",
  mm: "mm",
  mah: "mah",
  w: "w",
};

/**
 * How many distinct brands name a product with this word.
 *
 * The `BRAND_EXCLUSIVE_TOKENS` dominance construction, used for the opposite
 * question: a word **many** makers put in their product names is describing the
 * product (`smart` 4, `tv` 5, `gaming` 14, `wireless` 20, `ultra` 18, `pro`
 * 35), and a word one maker uses is that maker's line (`katana`, `loq`,
 * `fenix`, `poco`, `quietcomfort`, `ult` — all 1).
 *
 * It exists because the matcher's own noun lists cannot answer this. `tv` is
 * not in `CATEGORY_NOUNS` and `smart` is not in `NOISE_TOKENS`, so
 * `Samsung 55" QLED 4K 60Hz Smart TV` had two tokens no list disqualified —
 * and adding them to the matcher's vocabulary to fix an AI-path defect is
 * exactly the change CLAUDE.md's `keyboard`-in-`ACCESSORY_TERMS` measurement
 * forbids.
 */
const NAME_TOKEN_BRANDS: Map<string, Set<string>> = (() => {
  const map = new Map<string, Set<string>>();
  for (const product of PRODUCTS) {
    for (const token of new Set(tokenizeForMatch(product.name))) {
      const brands = map.get(token) ?? new Set<string>();
      brands.add(product.brand);
      map.set(token, brands);
    }
  }
  return map;
})();

/**
 * Three, and the catalogue picked it rather than taste: `led` is used in names
 * by **exactly three** brands, and `Hisense 55" LED 4K 60Hz Smart TV` is one of
 * the six under-specified names this gate exists to reject. Four would let it
 * through. Two would make `galaxy` (2) generic, which is a line word.
 */
const GENERIC_BRAND_COUNT = 3;

/**
 * English function words, which no list above disqualifies.
 *
 * `Samsung **The** Frame 55" QLED TV` derived `the` as its required token and
 * emptied the product against Samsung's own listing. Found by measurement, not
 * by reading — `diag:guards` prints the derived token beside every cell the
 * derivation costs, and `the` was one of eight.
 */
const FUNCTION_WORDS = new Set(["the", "and", "with", "for", "من", "مع"]);

/** A token that cannot, on its own, name a product. */
function isSpecWord(token: string): boolean {
  return (
    token.length < 2 ||
    FUNCTION_WORDS.has(token) ||
    /^\d+$/.test(token) ||
    BRAND_TOKENS.has(token) ||
    CATEGORY_NOUNS.has(token) ||
    NOISE_TOKENS.has(token) ||
    SLOT_UNITS.has(token) ||
    token in UNIT_ALIASES ||
    SPEC_VOCAB.has(token) ||
    (NAME_TOKEN_BRANDS.get(token)?.size ?? 0) >= GENERIC_BRAND_COUNT
  );
}

/**
 * Does this name state a model? Four routes, and each one is the only route
 * that reaches some real catalogue product.
 *
 *  1. **A model code** — letters welded to digits, `modelCodes`' own shape.
 *     `Dell Mobile Pro Wireless Mouse MS5120W` reaches nothing else: every
 *     word in it is generic and its only number is followed by a unit letter.
 *  2. **A line word** — a token no list disqualifies. `Bose QuietComfort Ultra
 *     Wireless Noise Cancelling Headphones` states no number at all, so this is
 *     the only route to it.
 *  3. **A standalone letter** — `Microsoft Xbox Series X 1TB`. `series` is used
 *     by five brands, `xbox` is spec text, and `X` is one character, so the
 *     three Xbox consoles reach nothing else. `standaloneLetters` already
 *     answers this for the matcher, with the three exclusions it learned by
 *     regression.
 *  4. **An unqualified number** — a generation. `Xiaomi 15`, `Amazfit T-Rex 2`,
 *     `Fitbit Charge 6` and `Sony WH-1000XM5` all rest on this, and it is what
 *     keeps the 46 catalogue products whose name is a brand plus a number from
 *     being unreachable through this page.
 *
 * A number is unqualified when no unit follows it and it is not a capacity, so
 * `55 inch`, `4K`, `60Hz` and `16GB` read as the specs they are while the `2`
 * of `T-Rex 2` reads as the generation it is.
 *
 * **A component number counts only in the `components` category**, unlike in
 * `numberSlots` where it is always skipped. Skipping it everywhere made all 13
 * `NVIDIA GeForce RTX 4070 12GB Graphics Card` entries unreachable; counting it
 * everywhere let a laptop named only by its GPU through. The category is the
 * discriminator and the parse already supplies it. Measured: the 13 cards all
 * still pass, and the catalogue false-negative count does not move.
 */
export function namesModel(name: string, category?: string): boolean {
  if (modelToken(name) !== undefined) return true;
  if (modelCodes(name).length > 0) return true;
  if (standaloneLetters(name).size > 0) return true;

  const tokens = tokenizeForMatch(spellOutInches(name));
  const capacities = capacityTokenIndexes(tokens);
  // A component number is the model **only in the components category**. There
  // `NVIDIA GeForce RTX 4070 12GB Graphics Card` has nothing else — `geforce`
  // and `rtx` are spec text, the capacity is a capacity, `graphics`/`card` are
  // generic — so skipping it made all 13 catalogue cards unreachable. Anywhere
  // else the GPU is a spec, and `ASUS Gaming Laptop RTX 4060 16GB RAM` is a
  // spec sheet wearing a component number.
  const components = category === "components" ? new Set<number>() : componentTokenIndexes(tokens);
  for (const [i, token] of tokens.entries()) {
    if (capacities.has(i) || components.has(i) || !/^\d+$/.test(token)) continue;
    if (!((tokens[i + 1] ?? "") in UNIT_ALIASES)) return true;
  }
  return false;
}

/**
 * The line word to require in a store's title — an ephemeral `baseModel`.
 *
 * **Deriving a required token was tried before and correctly rejected**, on the
 * grounds that `AOC 27" IPS QHD 165Hz 1ms` derives `ms` and the televisions
 * derive `qled`/`led`/`oled`. That verdict was about the *input*, not the
 * derivation: those names have no model in them, so nothing could be derived
 * from them. `namesModel` now rejects them before they are priced, so this
 * only ever runs on a name that states a model.
 *
 * Only route 2 of `namesModel` — the line word — can serve. The other three
 * cannot be a required token at all:
 *
 *  • a model code tokenises apart (`MS5120W` → `ms` + `5120` + `w`), so there
 *    is no single token to require;
 *  • a standalone letter is one character and matches almost every title;
 *  • a bare number is what `model-number` and `numberSlots` already compare,
 *    and requiring one turns their "absence is silence" into a rejection.
 *
 * So this returns `undefined` far more often than it returns a token, and that
 * is correct: no requirement is the behaviour the AI path already has, and the
 * 46 catalogue products whose name is a brand plus a number carry no
 * `baseModel` for the same reason.
 */
export function modelToken(name: string): string | undefined {
  const tokens = tokenizeForMatch(spellOutInches(name));
  const capacities = capacityTokenIndexes(tokens);
  for (const [i, token] of tokens.entries()) {
    if (capacities.has(i) || /^\d+$/.test(token)) continue;
    if (!isSpecWord(token)) return token;
  }
  return undefined;
}

/** `{unit → the numbers stated in it}`, from a number followed by its unit. */
function statedSpecs(text: string): Map<string, Set<string>> {
  const tokens = tokenizeForMatch(spellOutInches(text));
  const specs = new Map<string, Set<string>>();
  for (const [i, token] of tokens.entries()) {
    if (!/^\d+$/.test(token)) continue;
    const unit = UNIT_ALIASES[tokens[i + 1] ?? ""];
    if (!unit) continue;
    (specs.get(unit) ?? specs.set(unit, new Set()).get(unit)!).add(String(Number(token)));
  }
  return specs;
}

/**
 * The stated spec the generated name contradicts, or `undefined`.
 *
 * A 144Hz query must not be answered with a 180Hz name. Only units **both**
 * sides state are compared, and any agreement passes — absence is silence, the
 * same calibration `model-number` needed, and the reason a name is free to add
 * a storage capacity to a query that asked only about RAM.
 */
export function specConflict(query: string, name: string): string | undefined {
  const wanted = statedSpecs(query);
  const stated = statedSpecs(name);
  for (const [unit, values] of wanted) {
    const theirs = stated.get(unit);
    if (!theirs) continue;
    if ([...values].some((v) => theirs.has(v))) continue;
    return `${unit}: query wants ${[...values].join("/")}, name says ${[...theirs].join("/")}`;
  }
  return undefined;
}
