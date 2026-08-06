import { loadEnvLocal } from "./env-local.ts";
import type { StoreId } from "../src/lib/types.ts";
import { readFileSync } from "node:fs";
import { PRODUCTS } from "../src/lib/products.ts";
import { readManyPrices } from "../src/lib/scrape/priceCache.ts";
import { capacityPasses, scoreMatch } from "../src/lib/scrape/priceFetcher.ts";

// Plain `node` does not read `.env.local`; the price cache key is prefixed by
// PRICE_CACHE_KEY_PREFIX, so without this the cache reads as empty. See env-local.ts.
loadEnvLocal();
const truth=new Map();
for(const line of readFileSync("scripts/cell-truth.tsv","utf8").split(/\r?\n/)){
  if(!line.trim()||line.startsWith("#"))continue;
  const [id,store,v]=line.split("\t"); truth.set(`${id}|${store}`,v);
}
const STORES: StoreId[]=["amazon","jarir","noon"];
const pairs=PRODUCTS.flatMap(p=>STORES.map(s=>({storeId:s,query:p.name})));
const hits=await readManyPrices(pairs);
const byName=new Map(PRODUCTS.map(p=>[p.name,p]));
const tally: Record<string, number>={};
const rows=[];
for(const [i,hit] of hits.entries()){
  if(!hit||!hit.entry.offer)continue;
  const {storeId,query}=pairs[i]!; const p=byName.get(query); const o=hit.entry.offer;
  if(!p)continue;
  const relax=capacityPasses(p.category).includes(false);
  const r=scoreMatch(query, o.name, { requireCapacity: relax?o.exactVariant!==false:true, baseModel: p.baseModel });
  const verdict=truth.get(`${p.id}|${storeId}`)??"right";
  const level=r.reject?"rejected":r.confidence;
  const k=level+"|"+verdict; tally[k]=(tally[k]??0)+1;
  rows.push({pid:p.id,storeId,verdict,level,unstated:(r.unstated||[]).join("+"),price:o.price,name:o.name.slice(0,60)});
}
console.log("confidence × truth");
for(const lv of ["high","medium","low","rejected"]){
  const w=tally[lv+"|wrong"]??0,ri=tally[lv+"|right"]??0,va=tally[lv+"|variant"]??0;
  console.log(`  ${lv.padEnd(9)} right=${String(ri).padStart(3)} wrong=${String(w).padStart(3)} variant=${String(va).padStart(2)}  total=${ri+w+va}`);
}
const shownBefore=rows.filter(r=>r.level!=="rejected");
const withheld=rows.filter(r=>r.level==="low");
console.log(`\nshown before Phase 2: ${shownBefore.length}`);
console.log(`becomes withheld (low): ${withheld.length}, of which wrong: ${withheld.filter(r=>r.verdict==="wrong").length}`);
const medium=rows.filter(r=>r.level==="medium");
console.log(`labelled «تطابق محتمل» (medium): ${medium.length}, of which wrong: ${medium.filter(r=>r.verdict==="wrong").length}`);
const high=rows.filter(r=>r.level==="high");
console.log(`badge-eligible (high): ${high.length}, of which wrong: ${high.filter(r=>r.verdict==="wrong").length}`);
// Per store, because "the wrong-match rate did not move" is a claim about each
// store's own pages: one store regressing while another improves nets to zero.
console.log("\nwrong rate per store (all classified cells)");
for(const s of STORES){
  const mine=rows.filter(r=>r.storeId===s);
  const wrong=mine.filter(r=>r.verdict==="wrong").length;
  const pct=mine.length?((wrong/mine.length)*100).toFixed(1):"0.0";
  console.log(`  ${s.padEnd(7)} cells=${String(mine.length).padStart(3)}  wrong=${String(wrong).padStart(2)}  ${pct}%`);
}
console.log("\n-- LOW cells (would be withheld) --");
for(const r of withheld) console.log(`  ${r.verdict.padEnd(7)} ${r.pid.padEnd(28)} ${r.storeId.padEnd(6)} unstated=${r.unstated.padEnd(12)} ${r.name}`);
console.log("\n-- MEDIUM cells --");
for(const r of medium.slice(0,25)) console.log(`  ${r.verdict.padEnd(7)} ${r.pid.padEnd(28)} ${r.storeId.padEnd(6)} unstated=${r.unstated.padEnd(12)} ${r.name}`);
console.log(`  showing ${Math.min(25,medium.length)} of ${medium.length}`);
