/**
 * The AI path's two generation gates, pinned.
 *
 *   npm run test:aisearch      # pure functions, no network, no Gemini call
 *
 * Every ACCEPT case below is a name the previous diagnostic generated and
 * hand-classified as well-formed; every REJECT case is one it generated and
 * hand-classified as under-specified. They are the measurement, not examples.
 */
import { namesModel, specConflict, modelToken } from "../src/lib/ai/validate.ts";
import { dedupeRows, mergedAway } from "../src/lib/ai/dedupe.ts";
import { PRODUCTS } from "../src/lib/products.ts";

let failed = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failed += 1;
    console.log(`FAIL  ${label}\n      expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

// ---------------------------------------------------------------- namesModel
// The 6 under-specified names from the 15-name diagnostic. Each is a brand
// bolted onto the query's own spec words, and each produced wrong cells.
for (const name of [
  'AOC 27" IPS QHD 165Hz 1ms Gaming Monitor',
  'MSI 27" Rapid IPS QHD 180Hz 1ms Gaming Monitor',
  'Gigabyte 27" IPS QHD 170Hz 1ms Gaming Monitor',
  'Samsung 55" QLED 4K 60Hz Smart TV',
  'Hisense 55" LED 4K 60Hz Smart TV',
  'LG 55" OLED evo 4K 144Hz Smart TV',
  // The live symptom: three brands, one spec sheet.
  'AOC 24" VA FHD 180Hz Gaming Monitor',
  'ASUS 24" IPS FHD 180Hz Gaming Monitor',
  'Gigabyte 24" IPS FHD 180Hz Gaming Monitor',
]) {
  check(`namesModel rejects "${name}"`, namesModel(name), false);
}

// The 9 well-formed names, which must survive untouched.
for (const name of [
  "Sony WH-1000XM5 Wireless Noise Cancelling Headphones",
  "Sony WH-1000XM4 Wireless Noise Cancelling Headphones",
  "Bose QuietComfort Ultra Wireless Noise Cancelling Headphones",
  "Fitbit Charge 6 Fitness Tracker",
  "Garmin Fenix 7 Solar Multisport GPS Watch",
  "Amazfit T-Rex 2 Rugged Outdoor Smartwatch",
  "MSI Katana 15 Gaming Laptop RTX 4060 16GB RAM",
  "Lenovo LOQ Gaming Laptop RTX 4060 16GB RAM",
  "ASUS TUF Gaming A15 Laptop RTX 4060 16GB RAM",
]) {
  check(`namesModel accepts "${name}"`, namesModel(name), true);
}

// A brand plus a bare generation is a real product name — 46 catalogue entries
// are this shape and correctly carry no baseModel. Rejecting them would empty
// the categories the feature is most useful for.
for (const name of ["Xiaomi 15", "Honor 200", "Apple iPhone 16 Pro 256GB", "Samsung Galaxy S25 128GB"]) {
  check(`namesModel accepts "${name}"`, namesModel(name), true);
}

// A model code carries the name even when the catalogue has claimed every
// other word as spec text.
for (const name of ['Samsung 65" Neo QLED 4K QN90D', 'BenQ GW2790 27" IPS 100Hz', 'Hisense 65 ULED U8N 4K']) {
  check(`namesModel accepts "${name}"`, namesModel(name), true);
}

/**
 * The false-negative rate, measured against 733 real product names.
 *
 * A gate that rejects spec sheets by rejecting products is no gate, so the
 * catalogue is the control group. **22 of 733 (3.0%)** fail today and every one
 * is a name whose model word the catalogue itself uses as spec text —
 * `SanDisk **Extreme** Portable SSD`, `Beats **Studio** Pro`, `Sonos **Arc**
 * Ultra`, `Xiaomi **Redmi** Pad SE`. Several are products `check:product`
 * already carries in its `under-specific` baseline for the same reason.
 *
 * A ratchet, not a target: it may fall, and a commit that raises it is
 * rejecting more real products than the last one did.
 */
const catalogueMisses = PRODUCTS.filter((p) => !namesModel(p.name, p.category));
check(
  `namesModel false negatives over ${PRODUCTS.length} catalogue names ` +
    `(${catalogueMisses.slice(0, 4).map((p) => p.name).join(" · ")})`,
  catalogueMisses.length <= 22,
  true,
);

// -------------------------------------------------------------- modelToken
// The derived required token — the AI path's `baseModel`. Only the line word
// can serve; the other three `namesModel` routes cannot be a single token.
for (const [name, token] of [
  ["MSI Katana 15 Gaming Laptop RTX 4060 16GB RAM", "katana"],
  ["ASUS TUF Gaming A15 Laptop RTX 4060 16GB RAM", "tuf"],
  ["Lenovo LOQ Gaming Laptop RTX 4060 16GB RAM", "loq"],
  ["Bose QuietComfort Ultra Wireless Noise Cancelling Headphones", "quietcomfort"],
  ["Garmin Fenix 7 Solar Multisport GPS Watch", "fenix"],
  ["Sony WH-1000XM5 Wireless Noise Cancelling Headphones", "xm"],
] as [string, string][]) {
  check(`modelToken("${name}")`, modelToken(name), token);
}
// No line word means no requirement — the behaviour the route already had.
for (const name of ["Xiaomi 15", "NVIDIA GeForce RTX 4070 12GB Graphics Card", "Honor 200"]) {
  check(`modelToken("${name}") is undefined`, modelToken(name), undefined);
}
// The catalogue's own strongest required token, derived rather than declared.
check("modelToken finds iphone", modelToken("Apple iPhone 16 Pro 256GB"), "iphone");
/**
 * First survivor wins, and it is not always the best one.
 *
 * `Fitbit Charge 6 Fitness Tracker` yields `fitness`, not `charge` — `charge`
 * is used in names by three brands and is therefore generic by the count rule,
 * so the scan moves on. `fitness` is a weaker requirement than `charge` would
 * be, and it is still a word from the product's own name rather than a spec.
 * Pinned as the known shape rather than fixed: `diag:guards` measures the whole
 * derivation at 7 lost cells in 45,446 against 83 wrong ones closed, so a
 * ranking pass would be tuning against noise.
 */
check("first survivor wins, even when it is weak", modelToken("Fitbit Charge 6 Fitness Tracker"), "fitness");
// `Samsung The Frame` derived `the` and emptied itself against Samsung's own
// listing — the one defect `diag:guards` found in the derivation itself.
check('modelToken never returns "the"', modelToken('Samsung The Frame 55" QLED TV'), undefined);

// ------------------------------------------------- the components category
// All 17 graphics cards rest on their own model number, which is a component
// token everywhere else. The category is the discriminator.
const cards = PRODUCTS.filter((p) => /GeForce RTX/.test(p.name));
check(
  `all ${cards.length} RTX cards pass in components`,
  cards.filter((p) => namesModel(p.name, p.category)).length,
  cards.length,
);
check(
  "a laptop named only by its GPU does not",
  namesModel("ASUS Gaming Laptop RTX 4060 16GB RAM", "laptops"),
  false,
);
check(
  "the same shape in the components category does",
  namesModel("NVIDIA GeForce RTX 4060 8GB Graphics Card", "components"),
  true,
);

// -------------------------------------------------------------- specConflict
check(
  "144Hz query rejects a 180Hz name",
  Boolean(specConflict("monitor 144hz fhd", 'AOC 24" VA FHD 180Hz Gaming Monitor')),
  true,
);
check(
  "Arabic هرتز keys where Hz does — the site's own language",
  Boolean(specConflict("شاشة العاب 27 بوصة 144 هرتز", 'MSI 27" Rapid IPS QHD 180Hz')),
  true,
);
check(
  "an agreeing refresh rate passes",
  specConflict("شاشة العاب 27 بوصة 144 هرتز", 'MSI G274F 27" IPS 144Hz'),
  undefined,
);
check(
  "«55 بوصة» and `55\"` are the same size",
  specConflict("تلفزيون 55 بوصة 4K ذكي", 'Samsung 55" QLED 4K Q60D'),
  undefined,
);
check("a wrong screen size is a conflict", Boolean(specConflict("تلفزيون 55 بوصة", 'LG 65" OLED C4')), true);
check(
  "«16 جيجا» agrees with 16GB",
  specConflict("لابتوب العاب بكرت شاشة RTX 4060 ورام 16 جيجا", "MSI Katana 15 Gaming Laptop RTX 4060 16GB RAM"),
  undefined,
);
// Absence is silence, in both directions.
check("a unit only the name states is silent", specConflict("سماعة بلوتوث", "Sony WH-1000XM5 30 Hours"), undefined);
check("a unit only the query states is silent", specConflict("شاشة 144 هرتز", "MSI Katana 15"), undefined);
// A name is free to add a capacity the query never asked about — gb carries
// both RAM and storage, so any agreement passes.
check(
  "an extra capacity is not a conflict",
  specConflict("لابتوب 16 جيجا رام", "MSI Katana 15 16GB RAM 512GB SSD"),
  undefined,
);
// A CPU clock is not a refresh rate.
check("GHz and Hz are different axes", specConflict("لابتوب 3 جيجاهرتز", 'MSI 27" 144Hz'), undefined);

// -------------------------------------------------------------- dedupeRows
// The live symptom: three names, one set of store rows.
{
  const row = (storeId: string, name: string, price: number) => ({ storeId, offer: { name, price } });
  const one = [row("noon", "EaseElectra 27 inch", 389), row("amazon", "27 inch Gaming monitor", 359.98)];
  const [a, b, c] = dedupeRows([[...one], [...one], [...one]]);
  check("first name keeps both rows", a?.filter((r) => r.offer).length, 2);
  check("second name keeps none", b?.filter((r) => r.offer).length, 0);
  check("third name keeps none", c?.filter((r) => r.offer).length, 0);
  check("the second card is merged away", mergedAway(one, b), true);
  check("the first card is not", mergedAway(one, a), false);
}
// A shared row on ONE store must not cost a product its other prices.
{
  const shared = { storeId: "jarir", offer: { name: "Sony WH-1000XM5 Black", price: 899 } };
  const [a, b] = dedupeRows([
    [shared, { storeId: "noon", offer: { name: "WH-1000XM5", price: 910 } }],
    [shared, { storeId: "noon", offer: { name: "WH-1000XM4", price: 700 } }],
  ]);
  check("the shared store cell is blanked on the later name", b?.[0].offer, null);
  check("its own distinct row survives", b?.[1].offer?.name, "WH-1000XM4");
  check("the card is not merged away", mergedAway([shared], b), false);
  check("the earlier name is untouched", a?.[0].offer?.price, 899);
}
// Same title, two prices, one store: two sellers, two rows.
{
  const [, b] = dedupeRows([
    [{ storeId: "noon", offer: { name: "Bose QC Ultra", price: 1099 } }],
    [{ storeId: "noon", offer: { name: "Bose QC Ultra", price: 1149 } }],
  ]);
  check("a different price is a different row", b?.[0].offer?.price, 1149);
}
// A name with no prices at all was never merged — it simply has none.
check("no prices is not a merge", mergedAway([{ storeId: "noon", offer: null }], [{ storeId: "noon", offer: null }]), false);

console.log(failed === 0 ? "test:aisearch OK" : `test:aisearch FAILED ${failed}`);
process.exit(failed === 0 ? 0 : 1);
