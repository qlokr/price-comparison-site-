/**
 * Works out *why* a host is unreachable, layer by layer.
 *
 *   npm run diagnose:host -- www.noon.com
 *
 * "Timed out" is the least useful error a fetch can give: DNS, TCP, TLS and
 * HTTP all surface identically. This walks them in order so the answer is a
 * specific layer rather than a guess.
 *
 * It exists because noon.com opens in a browser but times out from Node, and
 * the difference between "no IPv4 route", "the CDN drops non-browser clients"
 * and "DNS is broken" leads to three completely different fixes — or to the
 * conclusion that there is no fix and the store simply cannot be a source.
 */
import { lookup, resolve4, resolve6 } from "node:dns/promises";
import { connect as netConnect } from "node:net";
import { connect as tlsConnect } from "node:tls";

const host = (process.argv[2] ?? "www.noon.com").replace(/^https?:\/\//, "").replace(/\/.*$/, "");
const TIMEOUT = 8000;

console.log(`\nhost: ${host}\n`);

// --- 1. DNS ----------------------------------------------------------------
let v4: string[] = [];
let v6: string[] = [];

try {
  v4 = await resolve4(host);
  console.log(`  DNS A     ✓ ${v4.join(", ")}`);
} catch (error) {
  console.log(`  DNS A     ✗ ${(error as NodeJS.ErrnoException).code ?? error}`);
}

try {
  v6 = await resolve6(host);
  console.log(`  DNS AAAA  ✓ ${v6.slice(0, 2).join(", ")}  (showing ${Math.min(2, v6.length)} of ${v6.length})`);
} catch (error) {
  console.log(`  DNS AAAA  ✗ ${(error as NodeJS.ErrnoException).code ?? error}`);
}

try {
  const resolved = await lookup(host);
  console.log(`  default   → ${resolved.address} (IPv${resolved.family})`);
  if (resolved.family === 6 && v4.length > 0) {
    console.log(
      "            ⚠ Node picked IPv6 while an IPv4 address exists. If IPv6 is\n" +
        "              broken on this network that alone explains the timeout.",
    );
  }
} catch (error) {
  console.log(`  default   ✗ ${(error as NodeJS.ErrnoException).code ?? error}`);
}

// --- 2. TCP ----------------------------------------------------------------
function tcp(address: string, family: 4 | 6): Promise<string> {
  return new Promise((resolve) => {
    const socket = netConnect({ host: address, port: 443, family });
    const done = (result: string) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(TIMEOUT, () => done("timeout"));
    socket.once("connect", () => done("ok"));
    socket.once("error", (error) => done((error as NodeJS.ErrnoException).code ?? "error"));
  });
}

if (v4[0]) console.log(`  TCP v4    ${(await tcp(v4[0], 4)) === "ok" ? "✓ connected" : "✗ " + (await tcp(v4[0], 4))}`);
if (v6[0]) console.log(`  TCP v6    ${(await tcp(v6[0], 6)) === "ok" ? "✓ connected" : "✗ " + (await tcp(v6[0], 6))}`);

// --- 3. TLS ----------------------------------------------------------------
const tlsResult = await new Promise<string>((resolve) => {
  const socket = tlsConnect({ host, port: 443, servername: host }, () => {
    socket.destroy();
    resolve("ok");
  });
  socket.setTimeout(TIMEOUT, () => {
    socket.destroy();
    resolve("timeout");
  });
  socket.once("error", (error) => resolve((error as NodeJS.ErrnoException).code ?? "error"));
});
console.log(`  TLS       ${tlsResult === "ok" ? "✓ handshake ok" : "✗ " + tlsResult}`);

// --- 4. HTTP ---------------------------------------------------------------
// Full browser-shaped headers: some CDNs drop clients that look automated,
// which presents as a hang rather than a 403.
async function http(label: string, headers: Record<string, string>): Promise<void> {
  try {
    const response = await fetch(`https://${host}/robots.txt`, {
      headers,
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const body = await response.text();
    console.log(`  ${label}  ✓ ${response.status} · ${body.length} bytes`);
  } catch (error) {
    console.log(`  ${label}  ✗ ${error instanceof Error ? error.message : error}`);
  }
}

await http("HTTP plain", { "user-agent": "PriceCompareSA/0.1" });
await http("HTTP browser", {
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
  "accept-encoding": "gzip, deflate, br",
  "sec-ch-ua": '"Chromium";v="126", "Not:A-Brand";v="24"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"Windows"',
  "sec-fetch-dest": "document",
  "sec-fetch-mode": "navigate",
  "sec-fetch-site": "none",
  "upgrade-insecure-requests": "1",
});

console.log(`
Reading the result:
  DNS ✗              → name resolution is broken; nothing else can work.
  DNS ok, TCP ✗      → no route. If only IPv6 resolves and v6 fails, that is it.
  TCP ok, TLS ✗      → something is intercepting TLS (proxy, filter, firewall).
  TLS ok, HTTP ✗     → the site is dropping non-browser clients. If "browser"
                       succeeds where "plain" fails, headers are the difference.
  everything ok      → the host is fine and the problem is elsewhere.
`);
