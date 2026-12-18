{
  const $ = (s) => document.querySelector(s);
  const CATS = window.CATS;
  const GL = window.GLOSSARY;
  const CAT = Object.fromEntries(CATS.map((c) => [c.id, c]));
  const PAGE = 30;

  // ---------- úložiště (jen v prohlížeči čtenáře) ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem("kompas:" + k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem("kompas:" + k, JSON.stringify(v)); } catch {} },
  };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const norm = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : "#");
  const slug = (s) => norm(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  const S = {
    items: [],
    data: null,
    view: "pro-tebe",
    q: "",
    lang: store.get("lang", "all"),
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

  // ---------- čas ----------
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
  const minutes = (it) => Math.max(1, Math.round(((it.summary_cs || it.summary || "").split(/\s+/).length * 6) / 200)) ;

  // ---------- navigace ----------
  const VIEWS = [
    { id: "pro-tebe", name: "Pro tebe" },
    { id: "vse", name: "Vše" },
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
  const filtered = () => {
    let xs = S.items;
    const v = S.view;
    if (v === "pro-tebe") {
      const set = new Set(S.interests || CATS.map((c) => c.id));
      xs = xs.filter((i) => set.has(i.category));
    } else if (v === "ulozene") xs = S.saved;
    else if (CAT[v]) xs = xs.filter((i) => i.category === v);
    if (S.lang === "cs") xs = xs.filter((i) => i.lang === "cs" || i.title_cs);
    if (S.q) {
      const q = norm(S.q);
      xs = xs.filter((i) => norm([i.title, i.title_cs, i.summary, i.summary_cs, i.source, termsFor(i).map((g) => g.t).join(" ")].join(" ")).includes(q));
    }
    return xs;
  };

  // ---------- karta zprávy ----------
  const card = (it, lead) => {
    const c = CAT[it.category] || { name: it.category, color: "#888" };
    const title = it.title_cs || it.title;
    const sum = it.summary_cs || it.summary;
    const terms = termsFor(it);
    const saved = S.saved.some((s) => s.id === it.id);
    const isNew = S.lastVisit && it.published > S.lastVisit;
    const en = it.lang !== "cs" && !it.title_cs;
    return `<article class="item${lead ? " lead" : ""}${S.read.has(it.id) ? " read" : ""}" data-id="${esc(it.id)}">
      <p class="kick"><span class="dot" style="--c:${c.color}"></span><span class="cat">${esc(c.name)}</span><span>${esc(it.source)}</span><time datetime="${esc(it.published)}">${ago(it.published)}</time>${en ? `<abbr title="Článek je v originálním jazyce">${esc(String(it.lang).toUpperCase())}</abbr>` : ""}${isNew ? '<span class="new">Nové</span>' : ""}${it.level === "zacatecnik" ? '<span class="easy">Pro začátečníky</span>' : ""}</p>
      <h2><a href="${esc(safeUrl(it.url))}" target="_blank" rel="noopener" data-open>${esc(title)}</a></h2>
      ${sum ? `<p class="sum">${esc(sum)}</p>` : ""}
      ${it.why_cs ? `<p class="why"><b>Proč na tom záleží</b>${esc(it.why_cs)}</p>` : ""}
      <div class="row">${terms.length ? `<span class="learn">Nauč se:</span>${terms.map((g) => `<button class="chip${S.learned.has(g.id) ? " done" : ""}" data-term="${g.id}">${esc(g.t)}</button>`).join("")}` : ""}
        <button class="save${saved ? " on" : ""}" data-save aria-pressed="${saved}">${saved ? "Uloženo" : "Uložit"}</button></div>
    </article>`;
  };

  // ---------- hlavní výpis ----------
  const renderList = () => {
    const v = S.view;
    const name = VIEWS.find((x) => x.id === v)?.name || "Pro tebe";
    $("#viewTitle").textContent = name;
    document.querySelector(".tools").hidden = v === "slovnicek";
    if (v === "slovnicek") return renderGlossary();
    let xs = filtered();
    // Hlavní zpráva: z nejčerstvějších vybrat tu, ze které se čtenář nejvíc naučí.
    if (!S.q && v !== "ulozene" && xs.length > 1) {
      const top = xs.slice(0, 8);
      const score = (i) => termsFor(i).length + (i.why_cs ? 1 : 0);
      const lead = top.reduce((a, b) => (score(b) > score(a) ? b : a));
      xs = [lead, ...xs.filter((i) => i !== lead)];
    }
    const page = xs.slice(0, S.shown);
    let html = "";
    let last = "";
    page.forEach((it, i) => {
      const dl = dayLabel(it.published);
      if (v !== "ulozene" && dl !== last && i > 0) html += `<h3 class="day">${esc(dl)}</h3>`;
      last = dl;
      html += card(it, i === 0 && !S.q && v !== "ulozene");
    });
    if (!xs.length) {
      html = `<p class="empty">${v === "ulozene" ? "Zatím nemáš nic uloženého. U každé zprávy najdeš tlačítko „Uložit“ – hodí se na pozdější čtení." : S.items.length ? "Nic tu nenacházím. Zkus jiné hledání nebo přidej témata přes „Moje témata“." : "Zprávy se zatím nenačetly."}</p>`;
    }
    $("#list").innerHTML = html;
    $("#more").hidden = xs.length <= S.shown;
    renderMeta(xs.length);
  };

  const renderMeta = (n) => {
    if (!S.data) return;
    const ok = S.data.sources.filter((s) => s.ok).length;
    const fresh = S.lastVisit ? S.items.filter((i) => i.published > S.lastVisit).length : 0;
    $("#meta").innerHTML = `${fresh ? `<b>${fresh} nových</b> od minulé návštěvy · ` : ""}${n} zpráv · ${ok} zdrojů · aktualizováno ${esc(ago(S.data.generated))}`;
  };

  const renderGlossary = () => {
    const q = norm(S.q);
    $("#list").innerHTML = `<div class="gl">${CATS.map((c) => {
      const gs = GL.filter((g) => g.c === c.id);
      return `<h2><span class="dot" style="--c:${c.color}"></span>${esc(c.name)}</h2><div class="cards">${gs.map((g) => `<button class="term${S.learned.has(g.id) ? " done" : ""}" data-term="${g.id}"><b>${esc(g.t)}</b><span>${esc(g.d)}</span></button>`).join("")}</div>`;
    }).join("")}</div>`;
    $("#more").hidden = true;
    $("#meta").textContent = `${GL.length} pojmů · rozumíš ${[...S.learned].filter((id) => GID[id]).length} z nich`;
  };

  // ---------- pojem dne ----------
  const dayNum = Math.floor(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()) / 864e5);
  const renderTermOfDay = () => {
    const pool = S.interests ? GL.filter((g) => S.interests.includes(g.c)) : GL;
    const g = (pool.length ? pool : GL)[dayNum % (pool.length || GL.length)];
    const inNews = S.items.filter((i) => termsFor(i).includes(g)).length;
    $("#termOfDay").innerHTML = `<h3>${esc(g.t)}</h3><p>${esc(g.d)}</p><p class="ex">${esc(g.e)}</p>
      <button class="link" data-term="${g.id}">${inNews ? `Najdeš ve ${inNews} dnešních zprávách` : "Otevřít vysvětlení"}</button>`;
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
  if (!quiz || quiz.day !== dayKey()) quiz = { day: dayKey(), qs: null, i: 0, ok: 0, picked: null };
  const streak = store.get("streak", { last: "", n: 0 });

  const renderQuiz = () => {
    if (!quiz.qs) quiz.qs = makeQuiz();
    const box = $("#quiz");
    if (quiz.i >= quiz.qs.length) {
      box.innerHTML = `<p class="q"><b>Hotovo: ${quiz.ok} ze ${quiz.qs.length} správně.</b></p><p>${quiz.ok === 3 ? "Skvělé, všechno správně!" : "Vysvětlení najdeš ve Slovníčku."} Zítra tu čekají nové otázky.</p><p class="ex">Série: ${streak.n} ${streak.n === 1 ? "den" : streak.n < 5 ? "dny" : "dní"} v řadě</p>`;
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
    const readToday = store.get("readDay", { day: "", n: 0 });
    const rt = readToday.day === dayKey() ? readToday.n : 0;
    const pct = Math.round((n / GL.length) * 100);
    $("#stats").innerHTML = `<div class="big"><div><b>${n}</b>pojmů zvládnutých</div><div><b>${rt}</b>přečteno dnes</div><div><b>${streak.n}</b>dní v řadě</div></div>
      <div class="meter" aria-label="Zvládnuto ${pct} % slovníčku"><i style="width:${pct}%"></i></div>
      <p class="ex">Rozumíš ${pct} % slovníčku. Pojmy se počítají, když si přečteš vysvětlení nebo trefíš kvíz.</p>
      <div class="bars">${CATS.map((c) => { const all = GL.filter((g) => g.c === c.id); const k = all.filter((g) => S.learned.has(g.id)).length; return `<div><span>${esc(c.name)}</span><span class="meter"><i style="width:${(k / all.length) * 100}%;background:${c.color}"></i></span><span>${k}/${all.length}</span></div>`; }).join("")}</div>`;
  };

  // ---------- detail pojmu ----------
  let lastFocus = null;
  const openTerm = (id) => {
    const g = GID[id];
    if (!g) return;
    const c = CAT[g.c];
    const news = S.items.filter((i) => termsFor(i).includes(g)).slice(0, 5);
    $("#sheetBody").innerHTML = `<p class="kick"><span class="dot" style="--c:${c.color}"></span><span class="cat">${esc(c.name)}</span></p>
      <h2 id="sheetTitle">${esc(g.t)}</h2><p>${esc(g.d)}</p><p class="ex">${esc(g.e)}</p>
      ${news.length ? `<h3>Ve zprávách právě teď</h3><ul>${news.map((i) => `<li><a href="${esc(safeUrl(i.url))}" target="_blank" rel="noopener" data-open data-id="${esc(i.id)}">${esc(i.title_cs || i.title)}</a></li>`).join("")}</ul>` : ""}
      <div class="actions"><button class="primary" data-learn="${g.id}">Rozumím</button></div>`;
    lastFocus = document.activeElement;
    $("#sheet").hidden = false;
    $("#sheet .x").focus();
  };
  const closeSheets = () => {
    $("#sheet").hidden = true;
    if (!$("#onboard").hidden && S.interests) $("#onboard").hidden = true;
    lastFocus?.focus?.();
  };
  const learn = (id) => {
    S.learned.add(id);
    store.set("learned", [...S.learned]);
  };

  // ---------- výběr témat ----------
  const openOnboard = () => {
    const sel = new Set(S.interests || CATS.map((c) => c.id));
    $("#obCats").innerHTML = CATS.map((c) => `<label><input type="checkbox" id="ob-${c.id}" value="${c.id}"${sel.has(c.id) ? " checked" : ""}><span><b>${esc(c.name)}</b><small>${esc(c.hint)}</small></span></label>`).join("");
    $("#onboard").hidden = false;
    $("#obSave").focus();
  };
  const saveOnboard = () => {
    const v = [...document.querySelectorAll("#obCats input:checked")].map((i) => i.value);
    S.interests = v.length ? v : CATS.map((c) => c.id);
    store.set("interests", S.interests);
    $("#onboard").hidden = true;
    quiz = { day: dayKey(), qs: null, i: 0, ok: 0, picked: null };
    if (store.get("quiz", null)?.day === dayKey()) quiz = store.get("quiz");
    location.hash = "#pro-tebe";
    renderAll();
  };

  // ---------- akce ----------
  const markRead = (id) => {
    if (!id || S.read.has(id)) return;
    S.read.add(id);
    store.set("read", [...S.read].slice(-800));
    const rd = store.get("readDay", { day: "", n: 0 });
    store.set("readDay", rd.day === dayKey() ? { day: rd.day, n: rd.n + 1 } : { day: dayKey(), n: 1 });
    document.querySelector(`.item[data-id="${CSS.escape(id)}"]`)?.classList.add("read");
    renderStats();
  };
  const toggleSave = (id) => {
    const i = S.saved.findIndex((s) => s.id === id);
    if (i >= 0) S.saved.splice(i, 1);
    else {
      const it = S.items.find((x) => x.id === id);
      if (it) { const { _t, ...clean } = it; S.saved.unshift(clean); }
    }
    store.set("saved", S.saved.slice(0, 200));
    renderList();
  };

  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-term],[data-save],[data-open],[data-opt],[data-next],[data-learn],[data-close]");
    if (!t) { if (e.target.classList.contains("overlay")) closeSheets(); return; }
    if (t.dataset.term) { openTerm(t.dataset.term); learnView(t.dataset.term); }
    else if (t.hasAttribute("data-save")) toggleSave(t.closest(".item").dataset.id);
    else if (t.hasAttribute("data-open")) markRead(t.dataset.id || t.closest(".item")?.dataset.id);
    else if (t.dataset.opt) answer(t.dataset.opt);
    else if (t.hasAttribute("data-next")) nextQ();
    else if (t.dataset.learn) { learn(t.dataset.learn); closeSheets(); renderAll(); }
    else if (t.hasAttribute("data-close")) closeSheets();
  });
  // Otevřené vysvětlení se počítá jako zvládnutý pojem.
  const learnView = (id) => { learn(id); renderStats(); };

  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheets(); });
  $("#prefsBtn").addEventListener("click", openOnboard);
  $("#obSave").addEventListener("click", saveOnboard);
  $("#obAll").addEventListener("click", () => document.querySelectorAll("#obCats input").forEach((i) => (i.checked = true)));
  $("#more").addEventListener("click", () => { S.shown += PAGE; renderList(); });
  let qt;
  $("#q").addEventListener("input", (e) => { clearTimeout(qt); qt = setTimeout(() => { S.q = e.target.value.trim(); S.shown = PAGE; renderList(); }, 150); });
  $("#lang").value = S.lang;
  $("#lang").addEventListener("change", (e) => { S.lang = e.target.value; store.set("lang", S.lang); S.shown = PAGE; renderList(); });

  const route = () => {
    const h = location.hash.slice(1);
    S.view = VIEWS.some((v) => v.id === h) ? h : "pro-tebe";
    S.shown = PAGE;
    renderNav();
    renderList();
    window.scrollTo({ top: 0 });
  };
  addEventListener("hashchange", route);

  const renderAll = () => { renderNav(); renderList(); renderTermOfDay(); renderQuiz(); renderStats(); };

  // Export do Markdownu: předat všechny zprávy aktuálního pohledu, ne jen první stránku.
  addEventListener("claude:export", (e) => {
    e.detail?.setRows?.("#list", filtered().map((i) => ({
      Téma: CAT[i.category]?.name || i.category, Zdroj: i.source, Titulek: i.title_cs || i.title,
      Shrnutí: i.summary_cs || i.summary || "", "Proč na tom záleží": i.why_cs || "", Odkaz: i.url, Publikováno: i.published,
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
      const note = data.sample ? "Ukázka: tyto zprávy jsou vzorová data pro náhled. Po spuštění na GitHubu se sem každou hodinu načtou skutečné zprávy ze zdrojů dole." : data.note;
      $("#banner").hidden = !note;
      $("#banner").textContent = note || "";
      $("#sources").innerHTML = "<b>Zdroje:</b> " + (data.sources || []).map((s) => `<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener" class="${s.ok ? "" : "off"}"${s.ok ? "" : ' title="Při posledním stažení nedostupné"'}>${esc(s.name)}</a>`).join(" · ");
    } catch {
      $("#meta").textContent = "Zprávy se nepodařilo načíst. Zkus stránku obnovit.";
    }
    renderList();
    renderTermOfDay();
    renderStats();
  };

  route();
  renderTermOfDay();
  renderQuiz();
  renderStats();
  if (!S.interests) openOnboard();
  load();
  setInterval(() => { if (document.visibilityState === "visible" && $("#sheet").hidden) load(); }, 10 * 60 * 1000);
}
