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
- **UI**: Tailwind CSS 4, shadcn/ui, React Hook Form + Zod, Lucide React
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
│   ├── (dashboard)/        # Autentizovaná část (kronika, události, obec, admin)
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
│   ├── workspace/          # Pracovní plocha: seznam kronik (vlevo), chat (uprostřed), stránka kroniky nebo karta obce při nastavení (vpravo)
│   └── layout/             # Header (stránky Podklady, Obec, Uživatelé)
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
- All authenticated users have full access (no role-based restrictions)
- Modely mají role (`src/lib/constants.ts`): rozhovory běží na `CHAT_MODEL_ID` (Claude Haiku), pomocné úlohy na pozadí na `HELPER_MODEL_ID` (Haiku) a text kroniky píše model z nastavení obce (`resolveWritingModelId()` v `src/lib/ai-models.ts`, výchozí Claude Sonnet). Lokální modely aplikace nepodporuje; `ANTHROPIC_API_KEY` je pro AI nutný
- Registrace bez pozvánky zakládá uživatele bez obce; s pozvánkou (`/register?invite=…`) se uživatel připojí k obci a nastavení přeskočí
- Nový uživatel nastaví obec v rozhovoru s Dalimilem na `/` (režim nastavení): poloha z prohlížeče → obec z ARES (potvrzuje se tlačítkem, data se berou z ARES podle IČO, ne od modelu) → web obce → první kronika. Use case `src/application/use-cases/run-setup-chat.ts`, nástroje `src/application/chat/setup-chat-tools.ts`, UI `src/components/workspace/setup-workspace.tsx`. Rozhovor se ukládá do `setup_messages` a po založení první kroniky se přesune do jejích zpráv. Serverové stránky berou obec uživatele z DB (`src/app/(dashboard)/require-municipality.ts`), protože JWT ji zná až po `update()`
- Soubory (PDF, Office, obrázky vč. HEIC, …) se přikládají přímo v chatu (tlačítko se sponkou nebo přetažení); zpracují se na pozadí (`process-upload`), obrázky a skenovaná PDF čte model. Až jsou hotové, chat sám pošle skrytou zprávu a Dalimil soubory shrne; obsah čte nástrojem `readUpload`. Skryté spouštěcí zprávy (`data-trigger`) a přílohy (`data-attachments`) popisuje `src/lib/chat-parts.ts`
- Kronika se tvoří v chatu podle postupu z `docs/plans/2026-12-08-chronicle-workflow-design.md`: veřejná data → starší kronika jako vzor obce (`useOlderChronicle`, `src/application/chronicle/template-from-source.ts`) → plán roku (`planChronicle`) → kapitoly do textu (`setChapters`) → psaní na požádání (`writeChronicle`, `src/application/chronicle/write-chronicle.ts`: kapitola po kapitole, každá jedním voláním modelu obce se všemi podklady v cache; „napiš kroniku“ vyplní jen prázdné kapitoly) → úpravy (`writeSection`). Agent je `src/application/use-cases/run-chronicle-chat.ts`, nástroje `src/application/chat/chronicle-chat-tools.ts`, prompt `src/infrastructure/ai/prompts/chronicle-chat-system.ts` (pravidla sdílí s návodem pro Claude Code přes `WORKFLOW_RULES`); průběh jde do pravého sloupce jako transientní `data-chronicle` části (typy v `src/lib/chronicle-chat.ts`)
- Kroniku jde psát i z Claude Code (nebo jiného MCP nástroje) na předplatném uživatele – aplikace přitom žádný model nevolá. MCP server je `/api/mcp` (`src/app/api/mcp/route.ts`, nástroje v `src/application/mcp/`: čtení, zápis, rozhovor), přihlašuje se osobním tokenem `dlm_…` (v DB jen hash, `api_tokens`). Tokeny a návod jsou na `/connect` (menu „Claude Code a další nástroje“). Návrh: `docs/plans/2026-12-08-chronicle-workflow-design.md`
- Plugin pro Claude Code je v `claude-code-plugin/` (marketplace `.claude-plugin/marketplace.json`, instalace `claude plugin marketplace add claryaldringen/Dalimil.AI` + `claude plugin install dalimil@dalimil`). Jeho hooky (`scripts/hook.sh`) posílají rozhovor na `/api/claude-code/hooks` (`src/application/use-cases/handle-claude-code-hook.ts`) jen tehdy, když session otevřela kroniku (`open_chronicle`) a v posledních 2 h volala nástroj Dalimila nad touto kronikou; vazba (`external_links`) končí `close_chronicle`, po 2 h nečinnosti (pak hook při dalším nástroji Dalimila Claudovi připomene `open_chronicle`) nebo při resume (i tehdy hook Claudovi připomene `open_chronicle`). Soubory session (`${CLAUDE_PLUGIN_DATA}/sessions`) maže hook `SessionEnd` – po session s vazbou zůstane jen poznámka `<session>.ended` pro případný resume –, zbytky starší než týden smaže další prompt. Co uživatel mezitím napsal v aplikaci, dostane Claude Code s dalším promptem. Klienti bez pluginu ukládají každou výměnu nástrojem `record_exchange`
- Zprávy z Claude Code mají `metadata.source` (`claude-code`, u jiných nástrojů `mcp`), co nástroje udělaly, nesou `data-actions` poznámky (`src/lib/chronicle-chat.ts`). Zprávy kroniky se ukládají jen přidáváním (`src/application/chat/plan-message-save.ts`), aby se nepřepsalo, co mezitím přidal jiný klient. Text kroniky hlídá otisk verze `contentVersion()` (`src/lib/content-version.ts`): PATCH s jinou `baseVersion` vrátí 409 a editor nabídne načtení nové verze; MCP zápisy posílají verzi, kterou naposledy četly
