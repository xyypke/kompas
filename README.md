# Kompas: zprávy, které tě i něco naučí

Kompas každou hodinu sám stáhne zprávy z 37 českých i zahraničních zdrojů (BBC, Financial Times, MarketWatch, CoinDesk, TechCrunch, Wired, The Verge, Nature, New Scientist, Spiegel, heise, Sifted, CzechCrunch, Živě.cz a další) a roztřídí je do 7 témat: **akcie a trhy, krypto, technologie, umělá inteligence, ekonomika, věda a vesmír, startupy**. Ke každé zprávě najde odborné pojmy a vysvětlí je jednoduchou češtinou.

## Co umí

- **Přehled dne**: úvodní stránka s pozdravem, 5 hlavními zprávami a nejdůležitějšími novinkami z každého tématu. Za pár minut víš, co se děje.
- **Slučování stejných zpráv**: když o jedné události píše víc webů, zobrazí se jen jednou se značkou „+3“ a odkazy „Píšou o tom také“. Zprávy, o kterých píše víc zdrojů, se považují za důležitější.
- **Moje témata**: při první návštěvě si čtenář vybere, co ho zajímá. Přehled i „Moje zprávy“ pak ukazují jen tato témata.
- **Dva způsoby čtení**: *Podrobně* (shrnutí, „Proč na tom záleží“, obrázek) nebo *Titulky* (rychlý seznam). Řazení podle času nebo důležitosti.
- **Čtečka uvnitř aplikace**: kliknutím na zprávu se otevře panel se shrnutím, vysvětlením všech pojmů ze zprávy, dalšími zdroji a odkazem na celý článek.
- **„Nauč se“ u každé zprávy**: pojmy z článku (např. *Halving*, *ETF*, *Inflace*) s krátkým vysvětlením a příkladem z praxe.
- **Pojem dne, kvíz dne a pokrok**: každý den jeden pojem a tři kvízové otázky. Aplikace počítá sérii dní v řadě a zvládnuté pojmy v každém tématu.
- **Slovníček**: 57 pojmů ze všech témat na jednom místě, s hledáním.
- **Hledání, filtr „Jen česky“, uložené články a štítek „Nové“** u zpráv, které přibyly od minulé návštěvy.
- **Překlad do češtiny (AI)**: s klíčem k Claude API se každý zahraniční článek (anglický, německý…) přeloží do přirozené češtiny, dostane shrnutí jednoduchou řečí, větu „Proč na tom záleží“ a štítek „Pro začátečníky“. Zavedené anglické výrazy (unicorn, bull market, venture capital…) zůstávají v angličtině. Nejdřív se překládají zprávy, o kterých píše nejvíc zdrojů.

Nastavení (vybraná témata, pokrok, uložené články) se ukládá jen v prohlížeči čtenáře. Aplikace nemá účty ani databázi, nic nesbírá a je zdarma.

## Jak to spustit (jednou, asi 10 minut)

Celé to běží zdarma na GitHubu. Server nepotřebuješ.

1. Založ si účet na [github.com](https://github.com) a vytvoř nový **veřejný** repozitář, třeba `kompas`.
2. Nahraj do něj obsah této složky (tlačítko *Add file → Upload files*, přetáhni všechny soubory a složky včetně `.github`).
3. V repozitáři otevři **Settings → Pages** a jako *Source* vyber **GitHub Actions**.
4. Otevři záložku **Actions**, vlevo vyber **Aktualizace zpráv** a klikni na **Run workflow**.
5. Za 1–2 minuty bude web na adrese `https://<tvoje-jméno>.github.io/kompas/`. Od té chvíle se zprávy samy obnovují každou hodinu.

### Volitelně: české překlady a vysvětlení od AI

1. Přihlas se na [platform.claude.com](https://platform.claude.com) a vytvoř API klíč.
2. V repozitáři otevři **Settings → Secrets and variables → Actions → New repository secret**, jako název zadej `ANTHROPIC_API_KEY` a vlož klíč.
3. Při příštím běhu (nebo po *Run workflow*) se nové články začnou překládat a vysvětlovat.

Každý článek se zpracuje jen jednou a při jednom běhu se zpracuje nejvýš 60 článků. Výchozí model je Claude Opus 5.5. Pokud chceš platit méně, přidej v **Settings → Secrets and variables → Actions → Variables** proměnnou `AI_MODEL` s hodnotou `claude-haiku-5-5` a v souboru `.github/workflows/update.yml` k `ANTHROPIC_API_KEY` připiš řádek `AI_MODEL: ${{ vars.AI_MODEL }}`.

## Jak to upravit

| Co chceš změnit | Kde |
|---|---|
| Přidat nebo odebrat zdroj zpráv | `sources.json` (název, téma, jazyk, adresa RSS) |
| Přidat pojem do slovníčku | `site/glossary.js` |
| Barvy, písmo, vzhled | `site/style.css` |
| Jak často se zprávy stahují | `.github/workflows/update.yml`, řádek `cron` |

## Spuštění na vlastním počítači

```bash
npm install
npm run fetch    # stáhne zprávy do site/news.json
npm start        # web poběží na http://localhost:4173
```

## Jak to funguje uvnitř

```
sources.json ──► scripts/fetch-news.mjs ──► (scripts/enrich.mjs + Claude, volitelně) ──► site/news.json ──► web (site/)
                       ▲
          GitHub Actions každou hodinu
```

Web je statický (HTML, CSS, JavaScript). Data čte ze souboru `news.json`, který každou hodinu přepíše GitHub Actions. Zprávy starší než 72 hodin se automaticky mažou.
