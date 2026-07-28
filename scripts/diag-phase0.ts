/** Throwaway: Phase 0 diagnosis of three wrong rows. Delete after reporting. */
import { PRODUCTS } from "../src/lib/products.ts";
import { scoreMatch, explainMatch } from "../src/lib/scrape/priceFetcher.ts";
import {
  tokenizeForMatch, identityPrefix, tokenVariants, MODEL_QUALIFIERS, PRODUCT_LINES,
  productLines, BRAND_TOKENS, modelSuffixes, modelCodes, standaloneLetters, numberSlots,
  extractCapacities, extractComponents, cpuFamily, NOISE_TOKENS, CONDITION_TERMS,
  EDITION_QUALIFIERS, looksLikeCompatibilityItem,
} from "../src/lib/scrape/tokenVariants.ts";
import { ACCESSORY_TERMS } from "../src/lib/search.ts";

const CASES: Array<{ id: string; listing: string; store: string; price: number; want: string }> = [
  { id: "hyperx-cloud-iii-wireless", store: "jarir", price: 219, want: "REJECT",
    listing: "HyperX Cloud Jet Gaming Headset, Bluetooth/Wireless, USB (Charging), Unidirectional Microphone, Black" },
  { id: "hyperx-cloud-iii-wireless", store: "noon", price: 399, want: "REJECT",
    listing: "HYPERX Cloud Flight 2 – Wireless Gaming Headset, Customizable RGB Lighting with Removable Earcup Plates, up to 100 Hours of Battery Life, 2.4GHz & Bluetooth, Multi-Platform Compatibility - Black" },
  { id: "hyperx-cloud-iii-wireless", store: "amazon", price: 440, want: "ACCEPT",
    listing: "Cloud III Wireless – Gaming headset for PC, PS5, PS4, up to 120-hour Battery, 2.4GHz Wireless, 53mm angled drivers, Memory foam, Durable Frame, 10mm microphone – Black" },
  { id: "hyperx-alloy-rise-75", store: "jarir", price: 399, want: "?",
    listing: "HyperX Alloy Rise 75% Mechanical Switches Gaming Keyboard, Wired, for Laptop/Desktop Computer/Gaming Desktop Computer/CPU Windows OS, Black" },
  { id: "hyperx-alloy-rise-75", store: "noon", price: 899, want: "REJECT",
    listing: "HyperX Alloy Rise 75 Wireless 75% Hot Swappable Mechanical Gaming Keyboard, PC, Up to 80 Hours Backlight On, Dual 2.4GHz Wireless and Bluetooth - Black I 91Y91AA#A2N" },
  { id: "hyperx-alloy-rise-75", store: "amazon", price: 1288.62, want: "ACCEPT",
    listing: "Alloy Rise 75 – Hot-Swappable 75% Mechanical Gaming Keyboard, PC, Ambient Light Sensor, Gasket Mounted, Linear Switches" },
];

const byId = new Map(PRODUCTS.map((p) => [p.id, p]));
const isAccessoryWord = (t: string) =>
  ACCESSORY_TERMS.has(t) || (t.endsWith("s") && ACCESSORY_TERMS.has(t.slice(0, -1)));

for (const c of CASES) {
  const p = byId.get(c.id)!;
  const q = p.name;
  const qTok = tokenizeForMatch(q);
  const lTok = tokenizeForMatch(c.listing);
  const idTok = tokenizeForMatch(identityPrefix(c.listing));

  const exact = scoreMatch(q, c.listing, true, p.baseModel);
  const relaxed = scoreMatch(q, c.listing, false, p.baseModel);

  console.log(`\n${"=".repeat(78)}`);
  console.log(`${c.store} ${c.price} — want ${c.want}`);
  console.log(`  query   : ${q}   [baseModel=${p.baseModel ?? "(none)"}] basePrice=${p.basePrice}`);
  console.log(`  listing : ${c.listing}`);
  console.log(`  identity: ${identityPrefix(c.listing)}`);
  console.log(`  EXACT   : ${exact.reject ?? `ACCEPT score=${exact.score.toFixed(2)}`}  missing=[${exact.missing}]`);
  console.log(`  RELAXED : ${relaxed.reject ?? `ACCEPT score=${relaxed.score.toFixed(2)}`}`);
  console.log(`  accept path: ${!exact.reject ? "exact" : !relaxed.reject ? "relaxed (variant-labelled)" : "none"}`);

  console.log(`  -- why each conflict rule stayed silent --`);
  const say = (rule: string, msg: string) => console.log(`     ${rule.padEnd(16)} ${msg}`);

  say("base-model", `"${p.baseModel}" in listing tokens? ${lTok.includes(p.baseModel ?? "")}`);
  say("capacity", `q=[${[...extractCapacities(qTok)]}] l=[${[...extractCapacities(lTok)]}]`);
  say("component", `q=[${[...extractComponents(qTok)]}] l=[${[...extractComponents(lTok)]}]`);
  say("cpu-family", `q=${cpuFamily(qTok)} l=${cpuFamily(lTok)}`);
  say("model-suffix", `q=[${[...modelSuffixes(q)]}] l=[${[...modelSuffixes(c.listing)]}]`);
  say("accessory-word", `q wants accessory? ${qTok.some(isAccessoryWord)}; listing identity accessory word = ${idTok.find(isAccessoryWord) ?? "(none)"}`);
  say("compatibility", `${looksLikeCompatibilityItem(c.listing, qTok)}`);
  const qQual = qTok.flatMap(tokenVariants).filter((v) => MODEL_QUALIFIERS.has(v));
  const lQual = idTok.filter((t) => MODEL_QUALIFIERS.has(t) && !EDITION_QUALIFIERS.has(t));
  say("qualifier", `q qualifiers=[${qQual}] listing-identity qualifiers=[${lQual}]`);
  say("model-letter", `q=[${[...standaloneLetters(q)]}] l=[${[...standaloneLetters(identityPrefix(c.listing))]}]`);
  say("model-code", `q=${JSON.stringify(modelCodes(q))} l=${JSON.stringify(modelCodes(identityPrefix(c.listing)))}`);
  say("condition", `${lTok.find((t) => CONDITION_TERMS.has(t)) ?? "(none)"}`);
  say("model-number", `q numbers=[${qTok.filter((t) => /^\d+$/.test(t))}] identity numbers=[${idTok.filter((t) => /^\d+$/.test(t))}]`);
  say("generation", `q slots=${JSON.stringify([...numberSlots(qTok)].map(([k, v]) => [k, [...v]]))} l slots=${JSON.stringify([...numberSlots(idTok)].map(([k, v]) => [k, [...v]]))}`);
  const qL = productLines(qTok, q), lL = productLines(idTok, identityPrefix(c.listing));
  say("product-line", `q=${JSON.stringify([...qL])} l=${JSON.stringify([...lL])}  ${qL.size === 0 ? "<- query names NO line: rule unreachable" : ""}`);
  say("brand", `q brands=[${qTok.flatMap(tokenVariants).filter((v) => BRAND_TOKENS.has(v))}] l identity brands=[${idTok.filter((t) => BRAND_TOKENS.has(t))}]`);
}

console.log(`\n${"=".repeat(78)}\nVOCABULARY LOOKUPS — is the distinguishing word known anywhere?\n`);
const lists: Array<[string, (t: string) => boolean]> = [
  ["MODEL_QUALIFIERS", (t) => MODEL_QUALIFIERS.has(t)],
  ["PRODUCT_LINES(any group)", (t) => PRODUCT_LINES.some((g) => g.has(t))],
  ["BRAND_TOKENS", (t) => BRAND_TOKENS.has(t)],
  ["ACCESSORY_TERMS", (t) => ACCESSORY_TERMS.has(t)],
  ["NOISE_TOKENS", (t) => NOISE_TOKENS.has(t)],
  ["CONDITION_TERMS", (t) => CONDITION_TERMS.has(t)],
  ["EDITION_QUALIFIERS", (t) => EDITION_QUALIFIERS.has(t)],
  ["tokenVariants(has alias)", (t) => tokenVariants(t).length > 1],
];
for (const word of ["jet", "flight", "wireless", "iii", "stinger", "alpha", "rise", "alloy", "cloud", "wired"]) {
  const hits = lists.filter(([, f]) => f(word)).map(([n]) => n);
  console.log(`  ${word.padEnd(10)} ${hits.length ? hits.join(", ") : "ABSENT FROM EVERY LIST"}   variants=[${tokenVariants(word)}]`);
}

console.log(`\n${"=".repeat(78)}\nCATALOGUE FAMILY — what a derived discriminator set would see\n`);
for (const [brand, cat] of [["HyperX", "gaming"], ["HyperX", "keyboards"], ["HyperX", "peripherals"]] as const) {
  const fam = PRODUCTS.filter((p) => p.brand === brand && p.category === cat);
  console.log(`  ${brand}/${cat}: ${fam.length} products`);
  for (const p of fam) console.log(`      ${p.name}   type=${p.type}  conn=${p.specs?.connectivity ?? "-"}`);
}
