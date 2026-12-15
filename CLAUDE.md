# Dalimil.AI

Webová aplikace pro psaní obecních kronik s pomocí AI.

## Komunikace

Komunikuj se mnou vždy v češtině a tykej mi, jako kdybych byl tvůj kolega. Já jsem Martin.

## Přehled projektu

Dalimil.AI pomáhá českým obcím vytvářet a udržovat obecní kroniky pomocí umělé inteligence. Název odkazuje na Dalimilovu kroniku, první česky psanou kroniku ze 14. století.

- **Cíloví uživatelé**: Obecní kronikáři, starostové a pracovníci obecních úřadů (netechničtí uživatelé)
- **Cílový trh**: Česká republika
- **Doména**: dalimilai.cz
- **Jazyk**: České UI, generování obsahu v češtině

## Tech stack

- **Runtime**: Node.js 24, yarn 4, TypeScript 5 (strict mode)
- **Framework**: Next.js 16 (App Router, RSC, Server Actions, Turbopack)
- **UI**: Tailwind CSS 4, shadcn/ui, React Hook Form + Zod, Lucide React, Tiptap (editor kroniky)
- **Database**: PostgreSQL 17, Drizzle ORM + drizzle-kit
- **Auth**: Auth.js v5 (NextAuth beta), Credentials provider, JWT sessions, bcryptjs
- **AI**: Vercel AI SDK (`ai`), @ai-sdk/anthropic, @ai-sdk/openai, provider registry pattern
- **Testing**: Vitest, Testing Library, Playwright (E2E)
- **DX**: ESLint 9, Prettier, Husky, lint-staged, @t3-oss/env-nextjs

## Vývoj

```bash
# Install dependencies
yarn install

# Start dev server (Turbopack)
yarn dev

# Run tests
yarn test

# Lint
yarn lint

# Format
yarn format

# Database
yarn db:push      # Push schema to DB
yarn db:generate  # Generate migrations
yarn db:studio    # Open Drizzle Studio

# Type check
npx tsc --noEmit
```

Bez placeného API: `ANTHROPIC_API_KEY= OPENAI_API_KEY= SIMULATE_MODELS=1 yarn dev` – modely aplikace pak odpovídají ze souborů v `.dev-model/` a odpovědi píšou subagenti Claude Code na předplatném (`docs/dev/simulated-models.md`).

### Environment variables

Copy `.env.example` to `.env.local` and fill in values:

- `DATABASE_URL` — PostgreSQL connection string
- `AUTH_SECRET` — Random string (min 32 chars)
- `ANTHROPIC_API_KEY` — Required for AI (conversations always use Claude)
- `OPENAI_API_KEY` — Optional, when a municipality writes with a GPT model
- `PORT` — Dev server port (default: 3007)

## Struktura projektu — Clean Architecture

```
src/
├── app/                    # Prezentační vrstva (Next.js App Router)
│   ├── (auth)/             # Login, registrace
│   ├── (dashboard)/        # Autentizovaná část (kroniky, nová kronika /new, stránka obce /municipalities/[id], pozvánka /invite/[token], /connect, /account)
│   └── api/                # Route handlers (auth)
├── domain/                 # Doménová vrstva (čistý TS, NULA závislostí)
│   ├── entities/           # User, Municipality, ChronicleEntry, SourceEvent, AiGeneration
│   ├── repositories/       # Rozhraní repozitářů (porty)
│   ├── services/           # AiService interface
│   ├── value-objects/      # EntryStatus, DateRange
│   └── errors/             # DomainError, NotFoundError, etc.
├── application/            # Aplikační vrstva (use cases)
│   ├── use-cases/          # create-entry, generate-draft, approve-entry
│   └── validators/         # Zod schémata (auth, chronicle-entry, source-event)
├── infrastructure/         # Infrastrukturní vrstva (implementace)
│   ├── database/           # Drizzle schema, repository impls, client
│   ├── ai/                 # Provider registry, AiServiceImpl, prompts
│   └── auth/               # Auth.js config, type augmentation
├── components/             # UI komponenty
│   ├── ui/                 # shadcn/ui (button, card, input, label, form, separator, dropdown-menu)
│   ├── workspace/          # Pracovní plocha: postranní panel (kroniky a obce), chat (uprostřed), stránka kroniky nebo karta obce u nové kroniky (vpravo)
│   ├── municipality/       # Stránka obce: kroniky, vzor kroniky, podklady, lidé s přístupem, údaje o obci a psaní
│   └── layout/             # Header stránek mimo pracovní plochu
├── container/              # DI container (factory pattern)
├── hooks/                  # React hooks
└── lib/                    # Utils, env config
```

### Pravidla závislostí

```
app → application → domain ← infrastructure
```

- `domain/` nemá ŽÁDNÉ importy z jiných vrstev
- `application/` importuje pouze z `domain/`
- `infrastructure/` implementuje rozhraní z `domain/`
- `app/` skládá vše dohromady přes DI container

## Konvence

- Veškerý text pro uživatele je v češtině
- Kód, komentáře, commit messages a dokumentace jsou v angličtině
- Pojmenování větví: `feature/`, `fix/`, `chore/`
- Uživatel může patřit do více obcí (`municipality_members`); každý člen má k obci plný přístup (bez rolí). Přístup hlídá `requireMember` / `requireChronicleAccess` (`src/application/access/require-member.ts`), API pod `/api/municipalities/[id]/…` přes `sessionMember`. Kdo obec opustí jako poslední, smaže ji se vším (`leave-municipality.ts`, `MunicipalityRepository.delete` v jedné transakci)
- Modely mají role (`src/lib/constants.ts`): rozhovory běží na `CHAT_MODEL_ID` (Claude Haiku), pomocné úlohy na pozadí na `HELPER_MODEL_ID` (Haiku) a text kroniky píše model z nastavení obce (`resolveWritingModelId()` v `src/lib/ai-models.ts`, výchozí Claude Sonnet). Lokální modely aplikace nepodporuje; `ANTHROPIC_API_KEY` je pro AI nutný
- Rozhraní je jako ChatGPT: v postranním panelu jsou kroniky (místo „Nedávné“) a obce (místo „Projekty“); veškerá práce se děje v hlavním panelu, bez modálních dialogů (potvrzení se ptají přímo na místě)
- Nová kronika (`/new`, z obce `/new?municipality=…`): Dalimil se v chatu zeptá na rok a obec (poloha z prohlížeče nebo hledání v ARES; potvrzuje se tlačítkem, data se berou z ARES podle IČO, ne od modelu), dohledá web obce a kroniku založí; pak ji sám začne (spouštěč `chronicle-created`). Use case `src/application/use-cases/run-setup-chat.ts`, nástroje `src/application/chat/setup-chat-tools.ts`, UI `src/components/workspace/setup-workspace.tsx`. Rozpracovaná volba obce je v `chronicle_drafts`, rozhovor v `setup_messages`; po založení kroniky se přesune do jejích zpráv. Uživatel bez obce i bez kronik skončí z `/` na `/new`
- Stránka obce `/municipalities/[id]`: kroniky, vzor kroniky (jen ke čtení, mění se v rozhovoru), podklady ve dvou záložkách (soubory a odkazy, fakta), lidé s přístupem a pozvánky, údaje o obci (web, Munipolis, kódy ČSÚ, model pro psaní, stanice ČHMÚ) a v nich jako stav veřejná data pro psaní roku (které zdroje platí a co chybí, např. „chybí IČO obce“) a web obce (co se přečetlo a kdy, tlačítko „Načíst znovu“; výpisky se neukazují) – `src/components/municipality/municipality-sources.tsx`. Pozvánka je odkaz `/invite/[token]` (`accept-invite.ts`); nepřihlášený jde přes přihlášení zpět na pozvánku, nebo se s ní zaregistruje (`/register?invite=…`)
- Soubory (PDF, Office, obrázky vč. HEIC, …) se přikládají přímo v chatu (tlačítko se sponkou nebo přetažení); zpracují se na pozadí (`process-upload`), obrázky a skenovaná PDF čte model. Až jsou hotové, chat sám pošle skrytou zprávu a Dalimil soubory shrne; obsah čte nástrojem `readUpload`. Skryté spouštěcí zprávy (`data-trigger`) a přílohy (`data-attachments`) popisuje `src/lib/chat-parts.ts`
- Podklady jsou výpisky kronikáře k roku kroniky, ne kopie zdrojů: pomocný model dostane rok (`buildDocumentProcessingPrompt`, `processDocument(…, { year })` – soubor z chatu nese rok kroniky, stejně tak odkaz, dokument z webu i obsah starší kroniky) a zapíše jen to, co se v obci toho roku stalo, co se rozhodlo a čísla roku; předpis je jedna položka, seznamy, kontakty, otevírací doby a jiné roky nic. Položky čtené pro rok nesou `metadata.year`. Podklady jsou jen to, co dal uživatel (`MATERIAL_ORIGINS` v `src/application/chronicle/materials.ts`: soubory, odkazy, fakta a odpovědi uživatele, fakta z internetu), a do podkladů roku z nich patří jen položky toho roku (`isMaterialOfYear`, `loadYearMaterials`): s datem v roce, čtené pro rok, nebo vlastní fakta uživatele. Výpisky webu obce (`crawl`, `loadYearWebsite`) jsou cache pro pisatele: mezi podklady nejsou, neukazují se a Dalimil o nich jako o podkladech nemluví. Dokumenty z webu si obec pamatuje po adrese a roku s otiskem obsahu (zdroj `website_documents` v `municipality_sources`, `src/application/use-cases/website-documents-memory.ts`): přečtený nečte znovu, nejvýš jednou denně ho stáhne a změněný přečte znovu; ten, jehož první čtení selhalo, zkusí znovu nejdřív druhý den (typ, který neumí přečíst, už ne). Veřejná data (události roku v Česku a ve světě z Wikipedie, počasí a vodní stavy ČHMÚ, volby, obyvatelé ČSÚ, rozpočet z Monitoru, Munipolis) se nikdy neukládají: `loadPublicData` (`src/application/public-data/`) je stáhne, až je potřebuje pisatel, plán nebo druhý čtenář – zdroje souběžně, každý s časovým limitem a jedním opakováním (souběžná načtení téhož zdroje sdílí jedno stažení); stažené drží 24 h v paměti procesu a zdroj, který selhal, 5 minut nezkouší. Rok, který zdroj ještě nezveřejnil (rozpočet, obyvatelé, vodní stavy), je „nic“, ne výpadek, a obec bez stanice ČHMÚ dostane pisatel jako „obec nemá stanici ČHMÚ“; počasí každého měsíce říká, na které stanici se měřilo a jak daleko je od obce (a odkud je teplota, když ji stanice obce neměří). Neměří-li meteorologická stanice obce teplotu, vezme ji počasí z nejbližší stanice, která ji podle metadat ČHMÚ (`meta2.json`, stažená jednou za den) měřila celý rok – bez stahování dat okolních stanic; když ji celý rok neměřila žádná, z nejbližší, která ji měřila část roku, a bez metadat (nebo když v nich pro rok žádná není) se zeptá nejbližších stanic. Obec si stanici zapamatuje v nastavení stanice (`temperatureStationId`, `src/application/use-cases/fetch-weather.ts`) – jen tu, která měřila celý rok (u ptaní tu, před kterou odpověděly všechny bližší) a ve čtení opravdu dala teplotu aspoň jednoho měsíce, a jen dokud má nastavení stále stanici, pro kterou se hledala; měsíce, které zapamatované stanici chybí, doplní stanice nalezená pro dané čtení, a zapamatovaná se nahradí, jen když za celý rok žádnou teplotu nedala. Teplota, kterou se nepodařilo stáhnout (metadata, okolní stanice nebo měsíc), je výpadek – počasí se bez ní nevrátí. Velké soubory ČHMÚ (rok stanice, metadata) se vzdají, až když 30 s nepřijde nic nebo nejsou staženy do 15 minut, a souběžná čtení i opakování po vypršení pokusu sdílí jedno stažení. Vodní stavy (`src/application/use-cases/fetch-hydro.ts`) dávají po vodoměrných stanicích a měsících nejvyšší průtok a vodní stav se dnem a počet dní, kdy vodní stav dosáhl stupňů povodňové aktivity – z hodinových měření (rok stanice je jeden soubor, stažený jednou), a pro rok, kde je ČHMÚ nezveřejnil, z průměrných denních hodnot, které tak i nazvou; i ony jmenují stanici, její tok a vzdálenost od obce. Změna stanic nebo kódů obce zapomene, co se pro obec stáhlo (`forgetPublicData`); jiná meteorologická stanice zapomene i stanici pro teplotu. Které zdroje pro obec a rok platí, říká `publicSourcesFor`: rozpočet chce IČO, obyvatelé a volby kód ČSÚ, vodní stavy vodoměrnou stanici obce (`chmu_hydro`, jinak „obec nemá vybranou vodoměrnou stanici“), rok bez voleb volby nemá a Munipolis (dává jen poslední hlášení) bere ±2 roky. Rozpočet obce (`readBudget`, `src/application/public-data/read-budget.ts`) dostane pisatel z výkazu FIN 2-12 M v Monitoru k 31. 12.: schválený rozpočet a rozpočet po změnách (příjmy, výdaje a zda je vyrovnaný, přebytkový, nebo schodkový; když obec rozpočtovala převody uvnitř obce, i částky před konsolidací, jak je schválilo zastupitelstvo), skutečnost za celý rok (celkové příjmy, výdaje, saldo) a příjmy i výdaje skutečnosti sečtené po odvětvích (paragrafech) s názvy platnými pro daný rok z číselníků Monitoru (`src/infrastructure/budget/monitor-code-lists.ts`, stahují se jednou denně; když se obnovit nepodaří, slouží dál stažené a další pokus je nejdřív za 5 minut, a když žádné nejsou, rozpočet selže jako výpadek – nikdy nedostane jen kódy). Částky jsou po konsolidaci, jak je ukazuje Monitor – bez převodů uvnitř obce (položky s `kon_pol` v číselníku, např. 4134/5345, u statutárních měst i převody s městskými obvody) –; příjmy bez odvětví (paragraf 0000) jsou „Daně, dotace a další příjmy bez odvětví“ rozepsané po položkách. Částky jsou česky s haléři („4 713 780,70 Kč“); seznam delší než 30 řádků nechá 29 největších a zbytek sečte jako „Ostatní odvětví (N)“ a souhrn se vždy vejde do 6 000 znaků jedné položky pisatele. FINM201 bez sloupce IČO, paragrafu, položky nebo skutečnosti je výpadek, ne rozpočet bez čísel; bez sloupců schváleného rozpočtu a rozpočtu po změnách tyto řádky jen chybí. Dříve uložená veřejná data smaže jednorázově `yarn db:remove-public-data`. Návrhy: `docs/plans/2026-12-10-materials-as-chronicler-notes-design.md`, `docs/plans/2026-12-10-public-data-at-write-time-design.md`
- Dalimil se ptá a vede: před každým krokem napíše, co udělá a proč, po něm, co z toho vyšlo, a končí otázkou nebo návrhem dalšího kroku (`WORKFLOW_RULES.narrate` a `guide`); volbu mezi odpověďmi, které jde vyjmenovat (varianty, který ze dvou údajů), nabízí jako tlačítka (`offerChoices`, `src/components/workspace/choice-card.tsx`), textem se ptá jen na to, co musí uživatel napsat sám. O podkladech nemluví: zdroj jmenuje tím, čím je („zápis ze zastupitelstva“). Zdroje a stránky, které právě prochází, ukazuje stopa aktivit (transientní `data-activity`, `src/lib/activity.ts`, `src/components/workspace/activity-trail.tsx`); web obce čte nástroj `readWebsite` (`src/application/chat/read-website-tool.ts`, čeká nejvýš 5 minut, pak čtení doběhne na pozadí a chat pošle spouštěč `website-read`); dokumenty roku na webu (úřední deska, zápisy, rozpočet – PDF, Word, …) čte `readWebsiteDocuments` (`src/application/use-cases/website-documents.ts`, po 8 na jedno volání) do výpisků webu obce pro pisatele. Ve všem, co pisatel k roku dostane – podklady, web obce a veřejná data (přes `loadPublicData` a jeho cache) –, hledá `searchMaterials` (`src/application/chronicle/search-materials.ts`; s `events` vypíše z Wikipedie všechny události roku v Česku nebo ve světě) – Dalimil se má podívat tam, než se zeptá uživatele. `getSources` řekne, co pisatel má: podklady podle původu, kolik výpisků webu obce a které veřejné zdroje pro rok platí (nic nestahuje). Co podklady vědět nemůžou (celostátní a krajské události roku, veřejná fakta), hledá na internetu a čte vestavěnými nástroji Anthropicu (`webSearch`, `webFetch`, `src/infrastructure/ai/web-search.ts`, pravidlo `WORKFLOW_RULES.searchTheWeb`: uložit jen to, co si na stránce sám přečetl); co použije, uloží `saveFacts` i se stránkou (zdroj `web`, „z internetu“, v podkladech mezi fakty). Odkaz od uživatele čte `extractFromUrl` jako přiložený soubor (`src/application/chronicle/read-linked-page.ts`): hlavní text stránky bez menu a patiček (`src/lib/page-text.ts`; stránku s ochranou proti robotům, chybou nebo bez textu odmítne) nebo odkazovaného dokumentu projde pomocný model a uloží se, co o obci říká. Přes MCP vrací `read_page` jen text stránky, aby aplikace nevolala model. Veřejná data Dalimil nestahuje (nástroj `fetchPublicData` už není, jeho štítek v `src/lib/chronicle-chat.ts` zůstal kvůli uloženým rozhovorům); prompt řekne jen to, který zdroj pisatel nedostane kvůli chybějícímu IČO nebo kódu ČSÚ. Když zdroj neodpoví, vrátí `writeChronicle`, `writeSection`, `planChronicle` i `searchMaterials` `failedSources`: Dalimil jednou větou řekne, která kapitola zůstala bez dat a proč, a nabídne pozdější pokus tlačítky (`offerChoices`); o to, co dává veřejný zdroj, uživatele nežádá. Podklady spravuje Dalimil sám – uživatele nežádá o jejich kontrolu, schválení, úpravu ani mazání a neposílá ho na jejich stránky; ptá se jen na to, co ví jen uživatel, a mluví s ním o roce obce a kronice, ne o podkladech (`WORKFLOW_RULES.talkAboutTheYear`). Chybný fakt odstraní `removeFacts` (`src/application/chronicle/remove-facts.ts`): nalezený na internetu hned, fakt od uživatele jen na jeho žádost; podklady ze souborů a výpisky webu obce ne. V rozhovoru kroniky běží najednou jen jeden tah (`src/application/chat/running-turns.ts`, druhý dostane 409). Tah rozhovoru (kroniky i nové kroniky) není vázaný na požadavek stránky: má vlastní signál z registru běžících tahů (`begin` vrací signál, `stop` tah zastaví), server čte jeho odpověď do konce (`readToEnd`, který tah uvolní, i když `onFinish` nedoběhne) a `keepAlive` (`after()`) drží funkci naživu – stejně jako práci na pozadí nové kroniky –, takže po zavření stránky tah doběhne a rozhovor se uloží. Předčasně ho ukončí jen tlačítko Zastavit (`POST /api/chronicle/entries/[id]/chat/stop`, `POST /api/setup/chat/stop`, odpoví `{ stopped }`: `turn`, `early`, `other-turn` nebo `none`) a co Dalimil do té doby řekl a udělal, zůstane; zpráva, na kterou neřekl nic, dostane `metadata.stopped` a znovu se nepošle (`markStoppedTurn`, `replyBrokeOff`). Zastavit stisknuté dřív, než odpověď začala, jmenuje zprávu (`messageId`) a zastaví jen tah té zprávy – když ještě nezačal, začne do 10 s (`PENDING_STOP_MS`) rovnou zastavený a stránka zprávu do té doby nevrací; když mezitím běží tah jiné zprávy (druhá karta), vrátí stránka zprávu hned do pole pro psaní –, stránka, která na tah jen čeká, zastaví ten, který běží. I nová kronika má najednou jen jeden tah (druhý dostane 409 s `code: "turn-running"`). Stránka otevřená během tahu, stránka, která o odpověď přišla (spadne spojení nebo server odpoví 409), i ta, která tah zastavila (ta se zeptá už po 300 ms), na tah počká (`turnRunning` se zjišťuje dřív než zprávy) a pak ukáže, co tah uložil, a editor kroniky načte text, který tah napsal (jako při návratu do okna – neuložené úpravy nepřepíše); zprávu odmítnutou 409 pošle po tahu – po Zastavit ji i s přílohami vrátí do pole pro psaní –, znovu se ptá, jen když odpověď uložená není a tah nikdo nezastavil; když se rozhovor pětkrát po sobě nenačte, čekat přestane a nabídne „Zkusit znovu“, které nejdřív načte rozhovor (po chybě serveru se znovu ptá, když uložená odpověď není delší). Nová kronika čeká přes `GET /api/setup/chat` (`{ messages, turnRunning, movedTo }`) a do založené nebo otevřené kroniky přejde hned jen po dokončeném tahu, jinak až když se rozhovor do kroniky opravdu přesunul (`movedTo` s id zprávy toho tahu) – i po chybě serveru, bez „Zkusit znovu“
- Kronika se tvoří v chatu podle postupu z `docs/plans/2026-12-08-chronicle-workflow-design.md` a `docs/plans/2026-12-08-municipalities-and-guided-chat-design.md`: web obce a jeho dokumenty roku → vzor kroniky, jak ho chce uživatel (`useOlderChronicle`, `src/application/chronicle/template-from-source.ts`: kapitoly, styl nebo obojí ze starší kroniky obce nebo z cizí kroniky; obsah souboru zůstane mezi podklady jen na přání uživatele, dodatečně ho tam dá nebo vyjme `useChronicleContent`, `src/application/chronicle/chronicle-content.ts`; styl popsaný slovy uloží `saveTemplate`) → plán roku (`planChronicle`) → kapitoly do textu (`setChapters`) → psaní na požádání (`writeChronicle`, `src/application/chronicle/write-chronicle.ts`: kapitola po kapitole, každá jedním voláním modelu obce se vším v jedné cache – bloky `OD UŽIVATELE` (podklady), `WEB OBCE`, `O OBCI` a `VEŘEJNÁ DATA` (načtená jednou na celé psaní, `writeSection` a `planChronicle` je načtou při každém volání; zdroj, který neodpověděl, je v bloku jmenovaný); stejné bloky dostane plán i druhý čtenář; „napiš kroniku“ vyplní jen prázdné kapitoly) → úpravy (`writeSection`, `src/application/chronicle/write-section.ts`: jednu kapitolu nebo podkapitolu napíše model obce znovu stejně jako při psaní – ze všech podkladů a celého textu – a nástroj vrátí její nový text, aby Dalimil řekl, co v ní opravdu je; text, který začíná jiným nadpisem nebo pokračuje do další kapitoly, odmítne a nic neuloží). Jména, čísla a data bere pisatel vždy z podkladů a veřejných dat, ne ze současného textu kroniky, který může být starší – i když ho přání žádá zachovat; Dalimil mu je ze současného textu opsat neříká (popis `writeSection`) a stejné pravidlo má návod pro Claude Code. Po pisateli každou kapitolu nebo podkapitolu přečte znovu Claude Sonnet jako druhý čtenář: jasné chyby opraví přesnými záměnami a vrátí otázky pro uživatele (`src/application/chronicle/review-chapter.ts`, návrh `docs/plans/2026-12-10-chapter-review-design.md`); při psaní celé kroniky čte kapitolu, zatímco se píše další, a opravy jdou do textu jako `content-revised`. Agent je `src/application/use-cases/run-chronicle-chat.ts`, nástroje `src/application/chat/chronicle-chat-tools.ts`, prompt `src/infrastructure/ai/prompts/chronicle-chat-system.ts` je schválně krátký (`docs/plans/2026-12-09-short-prompt-and-user-choices-design.md`): pravidla rozhovoru sdílená s návodem pro Claude Code přes `WORKFLOW_RULES` (o kapitolách, stylu, psaní i použití starší kroniky rozhoduje uživatel; osobní údaje žijících lidí jen s jejich souhlasem), kapitoly a údaje o obci – kdy a jak volat který nástroj říká jeho popis, výsledek nebo skrytá zpráva spouštěče (`to-model-messages.ts`), ne prompt; styl vzoru dostává jen pisatel. Výchozí kapitoly (`src/infrastructure/ai/default-sections.json`) se drží příručky NIPOS „Kroniky obcí“; průběh jde do pravého sloupce jako transientní `data-chronicle` části (typy v `src/lib/chronicle-chat.ts`)
- Pravý sloupec je WYSIWYG editor kroniky (Tiptap, `src/components/workspace/chronicle-editor.tsx`, rozšíření v `chronicle-editor-extensions.ts`): text se dál ukládá jako Markdown (`@tiptap/markdown`), uloží se sám vteřinu po poslední změně a při opuštění editoru. Když Dalimil píše, kapitola přibývá přímo na svém místě a stránka je jen ke čtení (`chronicle-live-text.tsx`, `liveChapter` v `src/lib/chapter-text.ts`, stav z událostí v `generation-state.ts`)
- Tabulky v kronice jsou vždy markdownové tabulky se svislítky a řádkem záhlaví – pravidlo je v systémové zprávě pisatele (`src/infrastructure/ai/prompts/chronicle-writer.ts`, sdílí ji plán i druhý čtenář) i v návodu `chronicle-guide.ts` pro Claude Code a má přednost před stylem vzoru, protože vzor přečtený ze souboru starší kroniky (PDF, Word) může tabulky ukazovat jako řádky s tabulátory (nové vzory popisují tabulky sloupci, `extract-style-profile.ts`, `enrich-sections.ts`). Opravu druhého čtenáře, která by tabulku rozbila (jiné řádky nebo buňky, chybějící prázdný řádek kolem), `applyReviewFixes` přeskočí. Export (`/api/chronicle/entries/[id]/export`, `src/infrastructure/export/chronicle-export.ts`) čte Markdown stejně jako editor (`parseChronicleMarkdown`, `src/lib/chronicle-markdown.ts`): Word dostane skutečnou tabulku, nadpisy, seznamy a zalomení řádků, text zarovnané sloupce bez značek Markdownu a Markdown zůstane beze změny
- Kroniku jde psát i z Claude Code (nebo jiného MCP nástroje) na předplatném uživatele – aplikace přitom žádný model nevolá. MCP server je `/api/mcp` (`src/app/api/mcp/route.ts`, nástroje v `src/application/mcp/`: čtení, zápis, rozhovor; `read_materials` čte po stránkách podklady, web obce i veřejná data roku – u každé položky její původ, zdroj, který neodpověděl, ve `failedPublicSources`, zdroj, který pro obec nic nemá, s důvodem v `unavailablePublicSources` –, stahovací `fetch_public_data` už není), přihlašuje se osobním tokenem `dlm_…` (v DB jen hash, `api_tokens`). Tokeny a návod jsou na `/connect` (menu „Claude Code a další nástroje“). Návrh: `docs/plans/2026-12-08-chronicle-workflow-design.md`
- Plugin pro Claude Code je v `claude-code-plugin/` (marketplace `.claude-plugin/marketplace.json`, instalace `claude plugin marketplace add claryaldringen/Dalimil.AI` + `claude plugin install dalimil@dalimil`). Jeho hooky (`scripts/hook.sh`) posílají rozhovor na `/api/claude-code/hooks` (`src/application/use-cases/handle-claude-code-hook.ts`) jen tehdy, když session otevřela kroniku (`open_chronicle`) a v posledních 2 h volala nástroj Dalimila nad touto kronikou; vazba (`external_links`) končí `close_chronicle`, po 2 h nečinnosti (pak hook při dalším nástroji Dalimila Claudovi připomene `open_chronicle`) nebo při resume (i tehdy hook Claudovi připomene `open_chronicle`). Soubory session (`${CLAUDE_PLUGIN_DATA}/sessions`) maže hook `SessionEnd` – po session s vazbou zůstane jen poznámka `<session>.ended` pro případný resume –, zbytky starší než týden smaže další prompt. Co uživatel mezitím napsal v aplikaci, dostane Claude Code s dalším promptem. Klienti bez pluginu ukládají každou výměnu nástrojem `record_exchange`
- Zprávy z Claude Code mají `metadata.source` (`claude-code`, u jiných nástrojů `mcp`), co nástroje udělaly, nesou `data-actions` poznámky (`src/lib/chronicle-chat.ts`). Zprávy kroniky se ukládají jen přidáváním (`src/application/chat/plan-message-save.ts`), aby se nepřepsalo, co mezitím přidal jiný klient. Text kroniky hlídá otisk verze `contentVersion()` (`src/lib/content-version.ts`): PATCH s jinou `baseVersion` vrátí 409 a editor nabídne načtení nové verze; MCP zápisy posílají verzi, kterou naposledy četly
