{
  const $ = (s) => document.querySelector(s);
  const CATS = window.CATS;
  const GL = window.GLOSSARY;
  const CAT = Object.fromEntries(CATS.map((c) => [c.id, c]));
  const PAGE = 40;

  // ---------- úložiště (jen v prohlížeči čtenáře) ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem("kompas:" + k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem("kompas:" + k, JSON.stringify(v)); } catch {} },
  };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const norm = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "#");
  const slug = (s) => norm(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  const S = {
    items: [],
    byId: new Map(),
    data: null,
    view: "prehled",
    q: "",
    lang: store.get("lang", "all"),
    sort: store.get("sort", "new"),
    layout: store.get("layout", "list"),
    shown: PAGE,
    interests: store.get("interests", null),
    saved: store.get("saved", []),
    read: new Set(store.get("read", [])),
    learned: new Set(store.get("learned", [])),
    lastVisit: store.get("lastVisit", null),
  };
  store.set("lastVisit", new Date().toISOString());

  // ---------- slovníček: připravit vyhledávání pojmů ----------
  const rx = (list, flags) => {
    if (!list.length) return null;
    const parts = list.map((a) => {
      const star = a.endsWith("*");
      const s = (star ? a.slice(0, -1) : a).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return s + (star ? "[\\p{L}\\p{N}-]*" : "");
    });
    return new RegExp("(?<![\\p{L}\\p{N}])(?:" + parts.join("|") + ")(?![\\p{L}\\p{N}])", flags);
  };
  for (const g of GL) {
    g.id = g.id || slug(g.t);
    g.ci = rx(g.a.filter((a) => !a.startsWith("=")), "iu");
    g.cs = rx(g.a.filter((a) => a.startsWith("=")).map((a) => a.slice(1)), "u");
  }
  const GID = Object.fromEntries(GL.map((g) => [g.id, g]));
  const termsFor = (it) => {
    if (it._t) return it._t;
    const text = [it.title, it.summary, it.title_cs, it.summary_cs].join(" ");
    const hits = GL.filter((g) => (!g.only || g.c === it.category) && ((g.ci && g.ci.test(text)) || (g.cs && g.cs.test(text))));
    hits.sort((a, b) => (a.c === it.category ? 0 : 1) - (b.c === it.category ? 0 : 1));
    return (it._t = hits.slice(0, 3));
  };

  // ---------- pomocníci ----------
  const ago = (iso) => {
    const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 6e4));
    if (m < 1) return "právě teď";
    if (m < 60) return `před ${m} min`;
    const h = Math.round(m / 60);
    if (h < 24) return `před ${h} h`;
    const d = Math.round(h / 24);
    return d === 1 ? "včera" : `před ${d} dny`;
  };
  const dayLabel = (iso) => {
    const d = new Date(iso);
    const t = new Date();
    const y = new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1);
    if (dayKey(d) === dayKey(t)) return "Dnes";
    if (dayKey(d) === dayKey(y)) return "Včera";
    return d.toLocaleDateString("cs-CZ", { weekday: "long", day: "numeric", month: "long" });
  };
  const plural = (n, one, few, many) => `${n} ${n === 1 ? one : n > 1 && n < 5 ? few : many}`;
  const titleOf = (it) => it.title_cs || it.title;
  const sumOf = (it) => it.summary_cs || it.summary || "";
  const isNew = (it) => S.lastVisit && it.published > S.lastVisit;
  const catOf = (it) => CAT[it.category] || { name: it.category, color: "#888" };
  const langTag = (it) => (it.lang !== "cs" && !it.title_cs ? `<abbr title="Článek je v originálním jazyce">${esc(String(it.lang).toUpperCase())}</abbr>` : "");
  const sourcesLabel = (it) => esc(it.source) + (it.also?.length ? ` <span class="plus">+${it.also.length}</span>` : "");
  const isSaved = (id) => S.saved.some((s) => s.id === id);
  // Důležitost: kolik zdrojů o tom píše, kolik se z toho naučíš, jak je to čerstvé.
  const score = (it) => {
    const h = (Date.now() - new Date(it.published)) / 36e5;
    return (it.also?.length || 0) * 3 + termsFor(it).length + (it.why_cs ? 1 : 0) + (it.img ? 0.5 : 0) + Math.max(0, 2 - h / 12);
  };
  const thumb = (it, cls = "thumb") =>
    it.img ? `<img class="${cls}" src="${esc(safeUrl(it.img))}" alt="" loading="lazy" referrerpolicy="no-referrer" decoding="async">` : "";

  // ---------- navigace ----------
  const VIEWS = [
    { id: "prehled", name: "Přehled" },
    { id: "pro-tebe", name: "Moje zprávy" },
    ...CATS.map((c) => ({ id: c.id, name: c.name, color: c.color })),
    { sep: true },
    { id: "ulozene", name: "Uložené" },
    { id: "slovnicek", name: "Slovníček" },
  ];
  const renderNav = () => {
    $("#nav").innerHTML = VIEWS.map((v) =>
      v.sep ? '<span class="sep"></span>'
        : `<a href="#${v.id}"${S.view === v.id ? ' aria-current="page"' : ""}>${v.color ? `<span class="dot" style="--c:${v.color}"></span>` : ""}${esc(v.name)}</a>`
    ).join("");
    $("#nav [aria-current]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  // ---------- filtrování ----------
  const mine = () => new Set(S.interests || CATS.map((c) => c.id));
  const filtered = () => {
    let xs = S.items;
    const v = S.view;
    if (v === "pro-tebe" || v === "prehled") { const set = mine(); xs = xs.filter((i) => set.has(i.category)); }
    else if (v === "ulozene") xs = S.saved;
    else if (CAT[v]) xs = xs.filter((i) => i.category === v);
    if (S.lang === "cs") xs = xs.filter((i) => i.lang === "cs" || i.title_cs);
    if (S.q) {
      const q = norm(S.q);
      xs = xs.filter((i) => norm([i.title, i.title_cs, i.summary, i.summary_cs, i.source, termsFor(i).map((g) => g.t).join(" ")].join(" ")).includes(q));
    }
    if (S.sort === "top" && v !== "ulozene") xs = [...xs].sort((a, b) => score(b) - score(a));
    return xs;
  };

  // ---------- kousky výpisu ----------
  const kick = (it, extra = "") => {
    const c = catOf(it);
    return `<p class="kick"><span class="dot" style="--c:${c.color}"></span><span class="cat">${esc(c.name)}</span><span>${sourcesLabel(it)}</span><time datetime="${esc(it.published)}">${ago(it.published)}</time>${langTag(it)}${isNew(it) ? '<span class="new">Nové</span>' : ""}${extra}</p>`;
  };
  const chips = (it) => {
    const terms = termsFor(it);
    return terms.length ? `<span class="learn">Nauč se:</span>${terms.map((g) => `<button class="chip${S.learned.has(g.id) ? " done" : ""}" data-term="${g.id}">${esc(g.t)}</button>`).join("")}` : "";
  };
  const alsoLine = (it) =>
    it.also?.length ? `<p class="also">Píšou o tom také: ${it.also.map((a) => `<a href="${esc(safeUrl(a.url))}" target="_blank" rel="noopener">${esc(a.source)}</a>`).join(", ")}</p>` : "";

  // Podrobná karta: titulek vede rovnou na článek.
  const card = (it, lead) => `<article class="item${lead ? " lead" : ""}${it.img ? " has-img" : ""}${S.read.has(it.id) ? " read" : ""}" data-id="${esc(it.id)}">
      ${thumb(it)}
      <div class="body">
        ${kick(it, it.level === "zacatecnik" ? '<span class="easy">Pro začátečníky</span>' : "")}
        <h2><a href="${esc(safeUrl(it.url))}" target="_blank" rel="noopener" data-open>${esc(titleOf(it))}</a></h2>
        ${sumOf(it) ? `<p class="sum">${esc(sumOf(it))}</p>` : ""}
        ${it.why_cs ? `<p class="why"><b>Proč na tom záleží</b>${esc(it.why_cs)}</p>` : ""}
        ${alsoLine(it)}
        <div class="row">${chips(it)}<button class="save${isSaved(it.id) ? " on" : ""}" data-save aria-pressed="${isSaved(it.id)}">${isSaved(it.id) ? "Uloženo" : "Uložit"}</button></div>
      </div>
    </article>`;

  // Kompaktní řádek: kliknutím se zpráva otevře v čtečce uvnitř aplikace.
  const line = (it) => `<button class="line${S.read.has(it.id) ? " read" : ""}" data-story="${esc(it.id)}">
      <span class="dot" style="--c:${catOf(it).color}"></span>
      <span class="lt">${esc(titleOf(it))}${isNew(it) ? ' <span class="new">Nové</span>' : ""}</span>
      <span class="lm">${sourcesLabel(it)} · ${ago(it.published)}${langTag(it) ? " · " + langTag(it) : ""}</span>
    </button>`;

  // ---------- Přehled dne ----------
  const greet = () => { const h = new Date().getHours(); return h < 10 ? "Dobré ráno" : h < 18 ? "Dobrý den" : "Dobrý večer"; };
  const renderBrief = () => {
    const set = mine();
    const pool = S.items.filter((i) => set.has(i.category) && (S.lang !== "cs" || i.lang === "cs" || i.title_cs));
    const recent = pool.filter((i) => Date.now() - new Date(i.published) < 36 * 36e5);
    const ranked = [...(recent.length >= 5 ? recent : pool)].sort((a, b) => score(b) - score(a));
    const top = [];
    const perCat = {};
    for (const it of ranked) {
      if (top.length >= 5) break;
      if ((perCat[it.category] || 0) >= 2) continue;
      perCat[it.category] = (perCat[it.category] || 0) + 1;
      top.push(it);
    }
    const used = new Set(top.map((i) => i.id));
    const fresh = pool.filter(isNew).length;
    const minutes = Math.max(3, Math.round((top.length * 60 + set.size * 4 * 12) / 60));
    const lead = top[0];
    const boxes = CATS.filter((c) => set.has(c.id)).map((c) => {
      const all = pool.filter((i) => i.category === c.id);
      const pick = all.filter((i) => !used.has(i.id)).sort((a, b) => score(b) - score(a)).slice(0, 4);
      if (!pick.length) return "";
      const g = GL.filter((x) => x.c === c.id);
      const k = g.filter((x) => S.learned.has(x.id)).length;
      return `<section class="tbox" style="--c:${c.color}">
          <header><h3><span class="dot"></span>${esc(c.name)}</h3><a href="#${c.id}">${plural(all.length, "zpráva", "zprávy", "zpráv")} →</a></header>
          ${pick.map(line).join("")}
          <p class="tfoot">Ve slovníčku rozumíš ${k} z ${g.length} pojmů tohoto tématu</p>
        </section>`;
    }).join("");

    $("#viewTitle").textContent = greet();
    $("#meta").innerHTML = `${esc(new Date().toLocaleDateString("cs-CZ", { weekday: "long", day: "numeric", month: "long" }))} · ${fresh ? `<b>${plural(fresh, "nová zpráva", "nové zprávy", "nových zpráv")}</b> od minulé návštěvy · ` : ""}přehled na ${minutes} minut čtení`;
    $("#list").innerHTML = !lead ? `<p class="empty">Zprávy se zatím nenačetly.</p>` : `
      <h2 class="sec">Hlavní zprávy</h2>
      <div class="tops">
        <article class="top lead-top${lead.img ? " has-img" : ""}" data-story="${esc(lead.id)}" tabindex="0" role="button">
          ${thumb(lead, "hero")}
          <div>
            ${kick(lead)}
            <h3>${esc(titleOf(lead))}</h3>
            ${sumOf(lead) ? `<p class="sum">${esc(sumOf(lead))}</p>` : ""}
            ${lead.why_cs ? `<p class="why"><b>Proč na tom záleží</b>${esc(lead.why_cs)}</p>` : ""}
            <span class="more-link">Číst víc</span>
          </div>
        </article>
        ${top.slice(1).map((it) => `<article class="top" data-story="${esc(it.id)}" tabindex="0" role="button">
            ${kick(it)}<h3>${esc(titleOf(it))}</h3>${sumOf(it) ? `<p class="sum clamp">${esc(sumOf(it))}</p>` : ""}
          </article>`).join("")}
      </div>
      <h2 class="sec">Podle témat</h2>
      <div class="topics">${boxes}</div>`;
    $("#more").hidden = true;
  };

  // ---------- výpis zpráv ----------
  const renderFeed = () => {
    const v = S.view;
    let xs = filtered();
    const compact = S.layout === "lines";
    if (!compact && S.sort === "new" && !S.q && v !== "ulozene" && xs.length > 1) {
      // Hlavní zpráva nahoře: z nejčerstvějších ta, ze které se čtenář nejvíc dozví.
      const lead = xs.slice(0, 8).reduce((a, b) => (score(b) > score(a) ? b : a));
      xs = [lead, ...xs.filter((i) => i !== lead)];
    }
    const page = xs.slice(0, S.shown);
    let html = "";
    let last = "";
    page.forEach((it, i) => {
      const dl = dayLabel(it.published);
      if (S.sort === "new" && v !== "ulozene" && dl !== last && (i > 0 || compact)) html += `<h3 class="day">${esc(dl)}</h3>`;
      last = dl;
      html += compact ? line(it) : card(it, i === 0 && !S.q && v !== "ulozene");
    });
    if (!xs.length) {
      html = `<p class="empty">${v === "ulozene" ? "Zatím nemáš nic uloženého. U každé zprávy najdeš tlačítko „Uložit“ – hodí se na pozdější čtení." : S.items.length ? "Nic tu nenacházím. Zkus jiné hledání nebo přidej témata přes „Moje témata“." : "Zprávy se zatím nenačetly."}</p>`;
    }
    $("#list").innerHTML = `<div class="${compact ? "lines" : "cards-list"}">${html}</div>`;
    $("#more").hidden = xs.length <= S.shown;
    if (S.data) {
      const ok = S.data.sources.filter((s) => s.ok).length;
      $("#meta").innerHTML = `${plural(xs.length, "zpráva", "zprávy", "zpráv")} · ${plural(ok, "zdroj", "zdroje", "zdrojů")} · aktualizováno ${esc(ago(S.data.generated))}`;
    }
  };

  const renderGlossary = () => {
    const q = norm(S.q);
    $("#list").innerHTML = `<div class="gl">${CATS.map((c) => {
      const gs = GL.filter((g) => g.c === c.id && (!q || norm(g.t + " " + g.d).includes(q)));
      if (!gs.length) return "";
      const k = GL.filter((g) => g.c === c.id && S.learned.has(g.id)).length;
      return `<h2><span class="dot" style="--c:${c.color}"></span>${esc(c.name)}<small>${k} z ${GL.filter((g) => g.c === c.id).length}</small></h2><div class="cards">${gs.map((g) => `<button class="term${S.learned.has(g.id) ? " done" : ""}" data-term="${g.id}"><b>${esc(g.t)}</b><span>${esc(g.d)}</span></button>`).join("")}</div>`;
    }).join("") || '<p class="empty">Takový pojem ve slovníčku zatím není.</p>'}</div>`;
    $("#more").hidden = true;
    $("#meta").textContent = `${GL.length} pojmů z ${CATS.length} témat · rozumíš ${[...S.learned].filter((id) => GID[id]).length} z nich`;
  };

  const renderList = () => {
    const v = S.view;
    document.body.dataset.view = v;
    const feed = v !== "prehled" && v !== "slovnicek";
    $("#tools").hidden = v === "prehled";
    $("#feedOpts").hidden = !feed;
    $("#q").placeholder = v === "slovnicek" ? "Hledat pojem" : "Hledat ve zprávách";
    if (v === "prehled") return renderBrief();
    $("#viewTitle").textContent = VIEWS.find((x) => x.id === v)?.name || "";
    if (v === "slovnicek") return renderGlossary();
    renderFeed();
  };

  // ---------- pojem dne ----------
  const dayNum = Math.floor(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()) / 864e5);
  const renderTermOfDay = () => {
    const pool = S.interests ? GL.filter((g) => S.interests.includes(g.c)) : GL;
    const list = pool.length ? pool : GL;
    const g = list[dayNum % list.length];
    const inNews = S.items.filter((i) => termsFor(i).includes(g)).length;
    $("#termOfDay").innerHTML = `<h3>${esc(g.t)}</h3><p>${esc(g.d)}</p><p class="ex">${esc(g.e)}</p>
      <button class="link" data-term="${g.id}">${inNews ? `Objevuje se v ${plural(inNews, "dnešní zprávě", "dnešních zprávách", "dnešních zprávách")}` : "Otevřít vysvětlení"}</button>`;
  };

  // ---------- kvíz dne ----------
  const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const shuffle = (a, r) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const makeQuiz = () => {
    const r = rng(dayNum * 7919);
    const pool = S.interests ? GL.filter((g) => S.interests.includes(g.c)) : GL;
    const picks = shuffle(pool.length >= 3 ? pool : GL, r).slice(0, 3);
    return picks.map((g) => {
      const same = GL.filter((x) => x !== g && x.c === g.c);
      const others = shuffle(same.length >= 2 ? same : GL.filter((x) => x !== g), r).slice(0, 2);
      return { id: g.id, opts: shuffle([g, ...others], r).map((x) => x.id) };
    });
  };
  let quiz = store.get("quiz", null);
  if (!quiz || quiz.day !== dayKey() || !quiz.qs?.every((q) => GID[q.id])) quiz = { day: dayKey(), qs: null, i: 0, ok: 0, picked: null };
  const streak = store.get("streak", { last: "", n: 0 });

  const renderQuiz = () => {
    if (!quiz.qs) quiz.qs = makeQuiz();
    const box = $("#quiz");
    if (quiz.i >= quiz.qs.length) {
      box.innerHTML = `<p class="q"><b>Hotovo: ${quiz.ok} ze ${quiz.qs.length} správně.</b></p><p>${quiz.ok === 3 ? "Skvělé, všechno správně!" : "Vysvětlení najdeš ve Slovníčku."} Zítra tu čekají nové otázky.</p><p class="ex">Série: ${plural(streak.n, "den", "dny", "dní")} v řadě</p>`;
      return;
    }
    const q = quiz.qs[quiz.i];
    const g = GID[q.id];
    const done = quiz.picked != null;
    box.innerHTML = `<p class="q"><small>Otázka ${quiz.i + 1} ze ${quiz.qs.length} · O jakém pojmu je řeč?</small>${esc(g.d)}</p>
      <div class="opts">${q.opts.map((id) => `<button class="opt${done && id === q.id ? " ok" : ""}${done && id === quiz.picked && id !== q.id ? " bad" : ""}" data-opt="${id}"${done ? " disabled" : ""}>${esc(GID[id].t)}</button>`).join("")}</div>
      ${done ? `<p class="fb">${quiz.picked === q.id ? "<b>Správně!</b> " : `<b>Tentokrát ne.</b> Správně je ${esc(g.t)}. `}${esc(g.e)}</p><button class="link" data-next>${quiz.i < quiz.qs.length - 1 ? "Další otázka" : "Zobrazit výsledek"}</button>` : ""}`;
  };
  const answer = (id) => {
    const q = quiz.qs[quiz.i];
    quiz.picked = id;
    if (id === q.id) { quiz.ok++; learn(q.id); }
    store.set("quiz", quiz);
    renderQuiz();
    renderStats();
  };
  const nextQ = () => {
    quiz.i++;
    quiz.picked = null;
    if (quiz.i >= quiz.qs.length && streak.last !== quiz.day) {
      const y = new Date(); y.setDate(y.getDate() - 1);
      streak.n = streak.last === dayKey(y) ? streak.n + 1 : 1;
      streak.last = quiz.day;
      store.set("streak", streak);
    }
    store.set("quiz", quiz);
    renderQuiz();
    renderStats();
  };

  // ---------- pokrok ----------
  const renderStats = () => {
    const n = [...S.learned].filter((id) => GID[id]).length;
    const rd = store.get("readDay", { day: "", n: 0 });
    const rt = rd.day === dayKey() ? rd.n : 0;
    const pct = Math.round((n / GL.length) * 100);
    $("#stats").innerHTML = `<div class="big"><div><b>${n}</b>pojmů zvládnutých</div><div><b>${rt}</b>přečteno dnes</div><div><b>${streak.n}</b>dní v řadě</div></div>
      <div class="meter" aria-label="Zvládnuto ${pct} % slovníčku"><i style="width:${pct}%"></i></div>
      <p class="ex">Rozumíš ${pct} % slovníčku. Pojem se započítá, když si přečteš jeho vysvětlení nebo ho trefíš v kvízu.</p>
      <div class="bars">${CATS.map((c) => { const all = GL.filter((g) => g.c === c.id); const k = all.filter((g) => S.learned.has(g.id)).length; return `<div><span>${esc(c.name)}</span><span class="meter"><i style="width:${(k / all.length) * 100}%;background:${c.color}"></i></span><span>${k}/${all.length}</span></div>`; }).join("")}</div>`;
  };

  // ---------- postranní panel: čtečka zprávy a vysvětlení pojmu ----------
  let lastFocus = null;
  const openSheet = (html) => {
    $("#sheetBody").innerHTML = html;
    lastFocus = document.activeElement;
    $("#sheet").hidden = false;
    $("#sheet .sheet").scrollTop = 0;
    $("#sheet .x").focus();
  };
  const openStory = (id) => {
    const it = S.byId.get(id) || S.saved.find((s) => s.id === id);
    if (!it) return;
    openSheet(`${thumb(it, "hero")}
      ${kick(it, it.level === "zacatecnik" ? '<span class="easy">Pro začátečníky</span>' : "")}
      <h2 id="sheetTitle" class="story">${esc(titleOf(it))}</h2>
      ${it.title_cs && it.title_cs !== it.title ? `<p class="orig">Původní titulek: ${esc(it.title)}</p>` : ""}
      ${sumOf(it) ? `<p class="sum">${esc(sumOf(it))}</p>` : ""}
      ${it.why_cs ? `<p class="why"><b>Proč na tom záleží</b>${esc(it.why_cs)}</p>` : ""}
      ${termsFor(it).length ? `<h3>Pojmy v této zprávě</h3>${termsFor(it).map((g) => `<button class="explain" data-term="${g.id}"><b>${esc(g.t)}</b><span>${esc(g.d)}</span></button>`).join("")}` : ""}
      ${it.also?.length ? `<h3>Píšou o tom také</h3><ul>${it.also.map((a) => `<li><a href="${esc(safeUrl(a.url))}" target="_blank" rel="noopener">${esc(a.source)}</a></li>`).join("")}</ul>` : ""}
      <div class="actions"><button class="ghost${isSaved(it.id) ? " on" : ""}" data-save-id="${esc(it.id)}">${isSaved(it.id) ? "Uloženo" : "Uložit na později"}</button>
        <a class="primary" href="${esc(safeUrl(it.url))}" target="_blank" rel="noopener" data-open data-id="${esc(it.id)}">Číst celý článek na ${esc(it.source)}</a></div>`);
  };
  const openTerm = (id) => {
    const g = GID[id];
    if (!g) return;
    const c = CAT[g.c];
    const news = S.items.filter((i) => termsFor(i).includes(g)).slice(0, 5);
    learn(id);
    renderStats();
    openSheet(`<p class="kick"><span class="dot" style="--c:${c.color}"></span><span class="cat">${esc(c.name)}</span><span>Slovníček</span></p>
      <h2 id="sheetTitle">${esc(g.t)}</h2><p>${esc(g.d)}</p><p class="ex">${esc(g.e)}</p>
      ${news.length ? `<h3>Ve zprávách právě teď</h3><ul>${news.map((i) => `<li><button class="lnk" data-story="${esc(i.id)}">${esc(titleOf(i))}</button></li>`).join("")}</ul>` : ""}
      <div class="actions"><button class="primary" data-close>Rozumím</button></div>`);
  };
  const closeSheets = () => {
    $("#sheet").hidden = true;
    if (!$("#onboard").hidden && S.interests) $("#onboard").hidden = true;
    refreshMarks();
    lastFocus?.focus?.();
  };
  const learn = (id) => { S.learned.add(id); store.set("learned", [...S.learned]); };
  // Po zavření panelu obnovit značky „naučeno“ a „uloženo“ bez skoku ve stránce.
  const refreshMarks = () => {
    const y = scrollY;
    renderList();
    scrollTo(0, y);
  };

  // ---------- výběr témat ----------
  const openOnboard = () => {
    const sel = mine();
    $("#obCats").innerHTML = CATS.map((c) => `<label><input type="checkbox" id="ob-${c.id}" value="${c.id}"${sel.has(c.id) ? " checked" : ""}><span><b>${esc(c.name)}</b><small>${esc(c.hint)}</small></span></label>`).join("");
    $("#onboard").hidden = false;
    $("#obSave").focus();
  };
  const saveOnboard = () => {
    const v = [...document.querySelectorAll("#obCats input:checked")].map((i) => i.value);
    S.interests = v.length ? v : CATS.map((c) => c.id);
    store.set("interests", S.interests);
    $("#onboard").hidden = true;
    if (location.hash !== "#prehled") location.hash = "#prehled";
    renderAll();
  };

  // ---------- akce ----------
  const markRead = (id) => {
    if (!id || S.read.has(id)) return;
    S.read.add(id);
    store.set("read", [...S.read].slice(-800));
    const rd = store.get("readDay", { day: "", n: 0 });
    store.set("readDay", rd.day === dayKey() ? { day: rd.day, n: rd.n + 1 } : { day: dayKey(), n: 1 });
    document.querySelectorAll(`[data-id="${CSS.escape(id)}"].item, [data-story="${CSS.escape(id)}"].line`).forEach((e) => e.classList.add("read"));
    renderStats();
  };
  const toggleSave = (id) => {
    const i = S.saved.findIndex((s) => s.id === id);
    if (i >= 0) S.saved.splice(i, 1);
    else {
      const it = S.byId.get(id);
      if (it) { const { _t, ...clean } = it; S.saved.unshift(clean); }
    }
    store.set("saved", S.saved.slice(0, 200));
  };

  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-term],[data-story],[data-save],[data-save-id],[data-open],[data-opt],[data-next],[data-close],[data-layout]");
    if (!t) { if (e.target.classList.contains("overlay")) closeSheets(); return; }
    if (t.dataset.term) openTerm(t.dataset.term);
    else if (t.dataset.story) openStory(t.dataset.story);
    else if (t.hasAttribute("data-save")) { toggleSave(t.closest(".item").dataset.id); refreshMarks(); }
    else if (t.dataset.saveId) { toggleSave(t.dataset.saveId); const on = isSaved(t.dataset.saveId); t.classList.toggle("on", on); t.textContent = on ? "Uloženo" : "Uložit na později"; }
    else if (t.hasAttribute("data-open")) markRead(t.dataset.id || t.closest(".item")?.dataset.id);
    else if (t.dataset.opt) answer(t.dataset.opt);
    else if (t.hasAttribute("data-next")) nextQ();
    else if (t.dataset.layout) { S.layout = t.dataset.layout; store.set("layout", S.layout); syncOpts(); renderList(); }
    else if (t.hasAttribute("data-close")) closeSheets();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeSheets();
    if ((e.key === "Enter" || e.key === " ") && e.target.matches?.("article[data-story]")) { e.preventDefault(); openStory(e.target.dataset.story); }
  });
  // Obrázek, který se nenačte, tiše zmizí.
  document.addEventListener("error", (e) => { if (e.target.tagName === "IMG") { e.target.closest(".has-img")?.classList.remove("has-img"); e.target.remove(); } }, true);

  $("#prefsBtn").addEventListener("click", openOnboard);
  $("#obSave").addEventListener("click", saveOnboard);
  $("#obAll").addEventListener("click", () => document.querySelectorAll("#obCats input").forEach((i) => (i.checked = true)));
  $("#more").addEventListener("click", () => { S.shown += PAGE; renderList(); });
  let qt;
  $("#q").addEventListener("input", (e) => { clearTimeout(qt); qt = setTimeout(() => { S.q = e.target.value.trim(); S.shown = PAGE; renderList(); }, 150); });
  const syncOpts = () => {
    $("#lang").value = S.lang;
    $("#sort").value = S.sort;
    document.querySelectorAll("[data-layout]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.layout === S.layout)));
  };
  $("#lang").addEventListener("change", (e) => { S.lang = e.target.value; store.set("lang", S.lang); S.shown = PAGE; renderList(); });
  $("#sort").addEventListener("change", (e) => { S.sort = e.target.value; store.set("sort", S.sort); S.shown = PAGE; renderList(); });

  const route = () => {
    let h = location.hash.slice(1);
    if (h === "vse") h = "pro-tebe";
    S.view = VIEWS.some((v) => v.id === h) ? h : "prehled";
    S.shown = PAGE;
    S.q = "";
    $("#q").value = "";
    renderNav();
    renderList();
    window.scrollTo({ top: 0 });
  };
  addEventListener("hashchange", route);

  const renderAll = () => { renderNav(); renderList(); renderTermOfDay(); renderQuiz(); renderStats(); };

  // Export do Markdownu: předat všechny zprávy aktuálního pohledu, ne jen první stránku.
  addEventListener("claude:export", (e) => {
    e.detail?.setRows?.("#list", filtered().map((i) => ({
      Téma: catOf(i).name, Zdroj: i.source, Titulek: titleOf(i), Shrnutí: sumOf(i), "Proč na tom záleží": i.why_cs || "",
      "Další zdroje": (i.also || []).map((a) => a.source).join(", "), Odkaz: i.url, Publikováno: i.published,
    })));
  });

  // ---------- načtení dat ----------
  const load = async () => {
    try {
      const res = await fetch("news.json", { cache: "no-store" });
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      S.data = data;
      S.items = (data.items || []).filter((i) => i && i.title && i.id);
      S.byId = new Map(S.items.map((i) => [i.id, i]));
      const note = data.sample ? "Ukázka: tyto zprávy jsou vzorová data pro náhled." : data.note;
      $("#banner").hidden = !note;
      $("#banner").textContent = note || "";
      const ok = (data.sources || []).filter((s) => s.ok);
      $("#sources").innerHTML = `<b>${plural(ok.length, "zdroj", "zdroje", "zdrojů")}:</b> ` + ok.map((s) => `<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener">${esc(s.name)}</a>`).join(" · ");
    } catch {
      $("#meta").textContent = "Zprávy se nepodařilo načíst. Zkus stránku obnovit.";
    }
    if ($("#sheet").hidden) refreshMarks();
    renderTermOfDay();
    renderStats();
  };

  syncOpts();
  route();
  renderTermOfDay();
  renderQuiz();
  renderStats();
  if (!S.interests) openOnboard();
  load();
  setInterval(() => { if (document.visibilityState === "visible" && $("#sheet").hidden) load(); }, 10 * 60 * 1000);
}
