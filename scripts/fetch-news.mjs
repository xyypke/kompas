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
// Obrázek k článku: media:content / media:thumbnail / enclosure / první <img> v obsahu.
const imgOf = (it) => {
  const c = [];
  const media = [...arr(it["media:content"]), ...arr(it["media:group"]).flatMap((g) => arr(g?.["media:content"]))];
  for (const m of media) if (m?.["@url"] && (!m["@medium"] || m["@medium"] === "image") && !/\.(mp4|mp3|m3u8)(\?|$)/i.test(m["@url"])) c.push(m["@url"]);
  for (const m of arr(it["media:thumbnail"])) if (m?.["@url"]) c.push(m["@url"]);
  for (const e of arr(it.enclosure)) if (e?.["@url"] && /^image\//.test(e["@type"] || "image/")) c.push(e["@url"]);
  const html = [it["content:encoded"], it.description, it.content, it.summary].map(txt).join(" ");
  const m = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (m) c.push(m[1]);
  return c.map((u) => u.replace(/&amp;/g, "&").trim()).find((u) => /^https:\/\//.test(u) && !/(pixel|tracking|feedburner|1x1|spacer)/i.test(u)) || "";
};

// Slučování stejných událostí z různých zdrojů podle společných slov v titulku.
const STOP = new Set(("the a an and or of to in on for with at by from as is are was be its it this that after over into new says say said will how why what who more than amid about up out not has have had you your our their his her could would can may just year years week weeks day days today ceo since biggest first jan feb mar apr may jun jul aug sep sept oct nov dec "
  + "se na je to že ve do za pro po od jak co už při které který která jsou bude jeho její také nebo ale "
  + "der die das und mit von für ist im den zu auf ein eine nicht sich wie").split(" "));
const toks = (t) => new Set(t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]+/g, " ").split(" ")
  .filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/(ies|es|s)$/, "")));
const similar = (a, b) => {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  const j = n / (a.size + b.size - n || 1);
  return (n >= 5 && j >= 0.2) || (n >= 4 && j >= 0.3) || (n >= 3 && j >= 0.35) || (n >= 2 && j >= 0.5);
};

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
      return { id: idOf(url), title, summary: desc && desc !== title ? trim(desc) : "", url, img: imgOf(it) || undefined, source: src.name, category: src.category, lang: src.lang, published };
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
const unique = [];
// Nové verze mají přednost, ale zachováme jim AI obohacení a seznam dalších zdrojů z minula.
for (const x of [...fresh, ...prev.items]) {
  const t = normTitle(x.title);
  if (seenId.has(x.id) || seenTitle.has(t) || x.published < cutoff) continue;
  seenId.add(x.id);
  seenTitle.add(t);
  const o = old.get(x.id);
  unique.push(o ? { ...x, title_cs: o.title_cs, summary_cs: o.summary_cs, why_cs: o.why_cs, level: o.level, also: o.also, img: x.img || o.img } : x);
}

// Hlavní článek skupiny: přednost má už přeložený, pak český, pak ten s výtahem, pak nejnovější.
const rank = (x) => (x.why_cs ? 0 : 4) + (x.lang === "cs" ? 0 : 2) + (x.summary ? 0 : 1);
unique.sort((a, b) => rank(a) - rank(b) || b.published.localeCompare(a.published));
const items = [];
const tk = new Map();
for (const x of unique) {
  const t = toks(x.title);
  const main = items.find((p) => similar(t, tk.get(p)));
  if (!main) {
    items.push(x);
    tk.set(x, t);
    continue;
  }
  const also = new Map((main.also || []).map((a) => [a.url, a]));
  for (const a of [{ source: x.source, url: x.url }, ...(x.also || [])]) if (a.url !== main.url) also.set(a.url, a);
  main.also = [...also.values()].slice(0, 8);
  if (x.published > main.published) main.published = x.published;
  if (!main.img && x.img) main.img = x.img;
}
console.log(`Sloučeno ${unique.length - items.length} duplicitních zpráv o stejné události.`);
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
