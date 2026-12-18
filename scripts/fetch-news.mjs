// Stáhne zprávy ze všech RSS/Atom zdrojů v sources.json a uloží je do site/news.json.
// Spuštění: npm run fetch
// Pokud je nastavený ANTHROPIC_API_KEY, nové články navíc přeloží a vysvětlí AI (scripts/enrich.mjs).

import fs from "node:fs/promises";
import crypto from "node:crypto";
import { XMLParser } from "fast-xml-parser";

const ROOT = new URL("../", import.meta.url);
const OUT = new URL("site/news.json", ROOT);
const MAX_AGE_H = 72; // jak staré zprávy držet
const PER_SOURCE = 15; // max. článků z jednoho zdroje při jednom stažení
const MAX_TOTAL = 500;

const sources = JSON.parse(await fs.readFile(new URL("sources.json", ROOT), "utf8"));
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", textNodeName: "#text" });

const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const txt = (v) => {
  if (v == null) return "";
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v)) return txt(v[0]);
  return txt(v["#text"] ?? "");
};
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };
const clean = (s) =>
  String(s)
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m)
    .replace(/\s+/g, " ")
    .trim();
const trim = (s, n = 300) => (s.length <= n ? s : s.slice(0, s.lastIndexOf(" ", n)).replace(/[,;:.\s]+$/, "") + "…");

const linkOf = (it) => {
  for (const l of arr(it.link)) {
    if (typeof l === "string") return l.trim();
    if (l?.["@href"] && (!l["@rel"] || l["@rel"] === "alternate")) return l["@href"];
  }
  const g = txt(it.guid);
  return /^https?:/.test(g) ? g : "";
};
const normUrl = (u) => {
  try {
    const x = new URL(u);
    [...x.searchParams.keys()].filter((k) => /^utm_|^ref$|^cmpid$/i.test(k)).forEach((k) => x.searchParams.delete(k));
    x.hash = "";
    return x.toString();
  } catch {
    return "";
  }
};
const idOf = (u) => crypto.createHash("sha1").update(u).digest("hex").slice(0, 12);
const normTitle = (t) => t.toLowerCase().normalize("NFD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

async function load(src) {
  const res = await fetch(src.url, {
    headers: { "user-agent": "KompasNews/1.0 (RSS reader)", accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*" },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const doc = parser.parse(await res.text());
  const raw = arr(doc.rss?.channel?.item ?? doc.feed?.entry ?? doc["rdf:RDF"]?.item);
  if (!raw.length) throw new Error("žádné položky");
  const now = Date.now();
  return raw
    .map((it) => {
      const url = normUrl(linkOf(it));
      const title = clean(txt(it.title));
      const desc = clean(txt(it.description ?? it.summary ?? it["content:encoded"] ?? it.content ?? ""))
        .replace(/\s*Článek .* se nejdříve objevil na .*$/, "") // patička WordPressu (CzechCrunch)
        .replace(/^Article URL:.*$/, ""); // Hacker News nemá výtah, jen odkazy
      const d = new Date(txt(it.pubDate ?? it.published ?? it.updated ?? it["dc:date"]));
      const published = isNaN(d) || d > now + 36e5 ? new Date(now).toISOString() : d.toISOString();
      return { id: idOf(url), title, summary: desc && desc !== title ? trim(desc) : "", url, source: src.name, category: src.category, lang: src.lang, published };
    })
    .filter((x) => x.url && x.title)
    .sort((a, b) => b.published.localeCompare(a.published))
    .slice(0, PER_SOURCE);
}

let prev = { items: [] };
try {
  prev = JSON.parse(await fs.readFile(OUT, "utf8"));
  if (prev.sample) prev = { items: [] }; // ukázková data nepřenášet
} catch {}

const results = await Promise.allSettled(sources.map(load));
const status = sources.map((s, i) => ({ name: s.name, category: s.category, url: new URL(s.url).origin, ok: results[i].status === "fulfilled" }));
results.forEach((r, i) => console.log(`${r.status === "fulfilled" ? "✓" : "✗"} ${sources[i].name}${r.status === "fulfilled" ? ` (${r.value.length})` : ` – ${r.reason?.message}`}`));

const fresh = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
const old = new Map(prev.items.map((x) => [x.id, x]));
const cutoff = new Date(Date.now() - MAX_AGE_H * 36e5).toISOString();
const seenId = new Set();
const seenTitle = new Set();
const items = [];
// Nové verze mají přednost, ale zachováme jim AI obohacení z minula.
for (const x of [...fresh, ...prev.items]) {
  const t = normTitle(x.title);
  if (seenId.has(x.id) || seenTitle.has(t) || x.published < cutoff) continue;
  seenId.add(x.id);
  seenTitle.add(t);
  const o = old.get(x.id);
  items.push(o ? { ...x, title_cs: o.title_cs, summary_cs: o.summary_cs, why_cs: o.why_cs, level: o.level } : x);
}
items.sort((a, b) => b.published.localeCompare(a.published));
items.length = Math.min(items.length, MAX_TOTAL);

if (process.env.ANTHROPIC_API_KEY) {
  const { enrich } = await import("./enrich.mjs");
  await enrich(items);
} else {
  console.log("ANTHROPIC_API_KEY není nastavený – přeskakuji AI překlad a vysvětlení.");
}

for (const x of items) for (const k of Object.keys(x)) if (x[k] == null) delete x[k];
await fs.writeFile(OUT, JSON.stringify({ generated: new Date().toISOString(), sources: status, items }, null, 0));
console.log(`Uloženo ${items.length} zpráv z ${status.filter((s) => s.ok).length}/${status.length} zdrojů.`);
