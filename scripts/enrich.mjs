// Volitelné: AI přeloží nové články do češtiny, shrne je jednoduchou řečí
// a ke každému přidá „Proč na tom záleží". Běží jen když je nastavený ANTHROPIC_API_KEY.
// Zpracuje jen články, které ještě obohacené nejsou, takže každý článek stojí jen jednou.

import Anthropic from "@anthropic-ai/sdk";

const MODEL = process.env.AI_MODEL || "claude-opus-5-5";
const MAX_ITEMS = Number(process.env.AI_MAX_ITEMS || 60); // strop na jedno spuštění (hlídá náklady)
const BATCH = 12;
// Záložní model při odmítnutí podporují jen některé modely.
const FALLBACK = /^claude-(opus-5|fable-5|sonnet-5-5)/.test(MODEL);

const SYSTEM = `Jsi redaktor české zpravodajské aplikace Kompas, která má čtenáře bavit a zároveň je něco naučit.
Dostaneš seznam článků (titulek a krátký výtah, často anglicky, německy nebo v jiném jazyce). Pro každý článek vrať:
- title_cs: výstižný český titulek (přirozená čeština, žádný doslovný překlad), max. 110 znaků, bez clickbaitu.
- summary_cs: 1–2 věty jednoduchou češtinou: co se stalo. Odborné pojmy krátce vysvětli v závorce.
- why_cs: 1 věta, proč by to mělo zajímat běžného člověka (dopad na peníze, práci, každodenní život nebo budoucnost).
- context_cs: 1–2 věty „Souvislosti“: obecné pozadí, které laikovi pomůže zprávu pochopit (kdo to je, jak daná věc funguje, proč je to téma). Jen všeobecně známá fakta, žádná nová čísla, data ani tvrzení o této konkrétní události.
- level: "zacatecnik", pokud článek pochopí i úplný laik, jinak "pokrocily".
Odborný slang, který se v české byznysové, tech a krypto komunitě běžně používá v angličtině, NEPŘEKLÁDEJ a ponech v angličtině (skloňuj ho česky): např. startup, unicorn, venture capital, VC, deep tech, seed, exit, bull market, bear market, short, ETF, IPO, earnings, stablecoin, halving, wallet, seed fráze, DeFi, perpetual futures, leverage, LLM, open-weight model, AI agent, prompt, vibe coding, real-time, hash, cloud, open source. Doslovné překlady jako „jednorožec“, „býčí trh“ nebo „rizikový kapitál“ nepoužívej. Pokud by laik výraz nemusel znát, přidej za něj krátké vysvětlení v závorce.
Drž se jen informací z titulku a výtahu, nic si nedomýšlej. Čísla a jména přepiš přesně. Piš věcně, srozumitelně, s lehkostí.
Vrať záznam pro každé zadané id.`;

const SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          title_cs: { type: "string" },
          summary_cs: { type: "string" },
          why_cs: { type: "string" },
          context_cs: { type: "string" },
          level: { type: "string", enum: ["zacatecnik", "pokrocily"] },
        },
        required: ["id", "title_cs", "summary_cs", "why_cs", "context_cs", "level"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

function textOf(res, label) {
  if (res.stop_reason === "refusal") throw new Skip(`${label}: odmítnuto (${res.stop_details?.category ?? "bez kategorie"})`);
  if (res.stop_reason === "max_tokens") throw new Skip(`${label}: odpověď byla useknutá`);
  return res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
}
class Skip extends Error {}

const DIGEST_SYSTEM = `Jsi šéfredaktor české zpravodajské aplikace Kompas. Ze seznamu dnešních zpráv vyber 3 až 5 nejdůležitějších a napiš „Dnešek ve zkratce“.
Každý bod je 1 věta jednoduchou češtinou (max. 160 znaků), která řekne, co se stalo a proč na tom záleží. Pokryj různá témata, ne pět zpráv o tomtéž.
U každého bodu uveď id zprávy, ze které vychází. Drž se jen informací ze zadaných zpráv, nic si nedomýšlej.
Odborný slang (startup, unicorn, VC, ETF, IPO, stablecoin, LLM, AI agent…) nepřekládej. Piš věcně a s lehkostí.`;

const DIGEST_SCHEMA = {
  type: "object",
  properties: {
    points: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "string" }, text: { type: "string" } },
        required: ["id", "text"],
        additionalProperties: false,
      },
    },
  },
  required: ["points"],
  additionalProperties: false,
};

// „Dnešek ve zkratce“: 3–5 hlavních bodů dne, každý odkazuje na konkrétní zprávu.
export async function makeDigest(items) {
  const client = new Anthropic();
  const since = Date.now() - 24 * 36e5;
  const pool = items
    .filter((x) => new Date(x.published) > since)
    .sort((a, b) => (b.also?.length || 0) - (a.also?.length || 0) || b.published.localeCompare(a.published))
    .slice(0, 40)
    .map((x) => ({ id: x.id, category: x.category, sources: 1 + (x.also?.length || 0), title: x.title_cs || x.title, summary: x.summary_cs || x.summary }));
  if (pool.length < 5) return null;
  try {
    const res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      ...(FALLBACK ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
      output_config: { effort: "low", format: { type: "json_schema", schema: DIGEST_SCHEMA } },
      system: DIGEST_SYSTEM,
      messages: [{ role: "user", content: JSON.stringify(pool) }],
    });
    const ids = new Set(pool.map((x) => x.id));
    const points = JSON.parse(textOf(res, "shrnutí dne")).points.filter((p) => ids.has(p.id)).slice(0, 5);
    console.log(`AI: shrnutí dne má ${points.length} bodů.`);
    return points.length >= 3 ? { generated: new Date().toISOString(), points } : null;
  } catch (err) {
    if (err instanceof Skip || err instanceof Anthropic.APIError || err instanceof SyntaxError) {
      console.warn(`  shrnutí dne se nepovedlo: ${err.message}`);
      return null;
    }
    throw err;
  }
}

export async function enrich(items) {
  const client = new Anthropic();
  // Nejdřív zprávy, o kterých píše nejvíc zdrojů (jsou nejdůležitější), pak nejnovější.
  const todo = items
    .filter((x) => !x.why_cs)
    .sort((a, b) => (b.also?.length || 0) - (a.also?.length || 0) || b.published.localeCompare(a.published))
    .slice(0, MAX_ITEMS);
  console.log(`AI (${MODEL}): obohacuji ${todo.length} nových článků…`);
  const byId = new Map(items.map((x) => [x.id, x]));
  let done = 0;

  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH).map(({ id, title, summary, category, source }) => ({ id, category, source, title, summary }));
    try {
      const res = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        ...(FALLBACK ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
        output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
        system: SYSTEM,
        messages: [{ role: "user", content: JSON.stringify(batch) }],
      });
      if (res.stop_reason === "refusal") {
        console.warn(`  dávka ${i / BATCH + 1}: odmítnuto (${res.stop_details?.category ?? "bez kategorie"})`);
        continue;
      }
      if (res.stop_reason === "max_tokens") {
        console.warn(`  dávka ${i / BATCH + 1}: odpověď byla useknutá, přeskakuji`);
        continue;
      }
      const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
      for (const r of JSON.parse(text).items) {
        const x = byId.get(r.id);
        if (!x) continue;
        Object.assign(x, { title_cs: r.title_cs, summary_cs: r.summary_cs, why_cs: r.why_cs, context_cs: r.context_cs, level: r.level });
        done++;
      }
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError) {
        console.error("  Neplatný ANTHROPIC_API_KEY – AI krok přeskakuji.");
        return;
      } else if (err instanceof Anthropic.RateLimitError) {
        console.warn("  Překročen limit API – zbytek doplním příště.");
        return;
      } else if (err instanceof Anthropic.APIError) {
        console.warn(`  dávka ${i / BATCH + 1}: chyba API ${err.status}: ${err.message}`);
      } else if (err instanceof SyntaxError) {
        console.warn(`  dávka ${i / BATCH + 1}: nečitelná odpověď, přeskakuji`);
      } else {
        throw err;
      }
    }
  }
  console.log(`AI: hotovo, obohaceno ${done} článků.`);
}
