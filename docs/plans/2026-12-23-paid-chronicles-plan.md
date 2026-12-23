# Paid chronicles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Measure the model cost of every call, gate chronicle writing behind a fixed price per chronicle, and take the payment through Účtárna.

**Architecture:** One middleware on the provider registry records the usage of every model call into `ai_usage`; who and which chronicle it belongs to travels in an `AsyncLocalStorage` scope opened by the use case. A billing module in the application layer computes a chronicle's allowance and spending and answers one question (`chronicleAccess`). Účtárna is an infrastructure adapter behind a domain port; a purchase row mirrors its payment request and is only ever updated from Účtárna's `GET`.

**Tech Stack:** Next.js 16 route handlers, Drizzle + PostgreSQL, Vercel AI SDK (`wrapLanguageModel`), Vitest, `node:async_hooks`, `node:crypto`.

**Spec:** `docs/plans/2026-12-23-paid-chronicles-design.md`

## Global Constraints

- Layers: `domain/` imports nothing; `application/` imports only `domain/` (and `src/lib`); adapters live in `infrastructure/`; `app/` wires through `getContainer()`.
- Code, comments, commit messages in English; every text shown to the user in Czech, en dash `–` with spaces, never `—`.
- Money is integer haléře everywhere inside the app (`…Haler`); Účtárna speaks Kč strings with two decimals (`"199.00"`).
- Recording usage never fails or delays a model call: errors are logged and swallowed.
- Payments are **off** when `UCTARNA_URL` or `UCTARNA_API_KEY` is missing: every chronicle is `paid` with no cap, usage is still recorded. Tests, `yarn dev` and `src/scripts/eval-chronicle.ts` must run unchanged with payments off.
- No modal dialogs; the payment card renders in the chat column.
- Dalimil never mentions tokens, budgets or model costs to the user.
- Work that has started always finishes; the gate is checked only before work starts.
- Schema changes follow the repo's convention: the Drizzle schema is the source (`yarn db:push` locally) and a hand-written `docs/sql/<date>-<name>.sql` is committed for production. No migrations folder. Nobody runs `yarn db:push` against production from this plan.
- Commits end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Before each commit: `npx vitest run <touched tests>`; before the last task ends: `npx vitest run`, `npx tsc --noEmit`, `npx eslint src --quiet` all clean.

## Review Focus

- A tool call inside a chat turn runs after the route handler returned (`keepAlive` → `after()`): its model calls must still be attributed to the chronicle (Task 3 test).
- A streamed call that the user stops halfway: usage of what was generated is still recorded, and nothing throws (Task 2 test).
- The webhook arrives twice, or before the purchase row is committed, or with a valid signature for an unknown reference: no double allowance, no 500 loop (Task 6 tests).
- The user pays and closes the page before the money arrives: the next load of the chronicle continues exactly once (Task 7 test).
- A chronicle whose cap runs out during `writeChronicle`: the writing finishes, the next request gets the payment card, text stays editable and exportable (Task 5 test).

---

### Task 1: Prices and cost of a call

**Files:**

- Create: `src/lib/model-prices.ts`, `src/lib/pricing.ts`, `src/lib/money.ts`
- Test: `src/lib/__tests__/model-prices.test.ts`, `src/lib/__tests__/money.test.ts`

**Interfaces:**

- Produces:
  - `interface CallUsage { modelId: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; webSearches: number; webFetches: number }` – `inputTokens` is input **without** cached tokens.
  - `costHaler(usage: CallUsage): number` – integer, rounded up; unknown model → priced as the most expensive known model of its provider and `console.warn` once per model id.
  - `USD_CZK: number`, `MODEL_PRICES: Record<string, { input; output; cacheRead; cacheWrite }>` (USD per million tokens), `WEB_SEARCH_USD: number`.
  - `pricing.ts`: `CHRONICLE_PRICE_HALER`, `EXTRA_PART_PRICE_HALER`, `PAID_ALLOWANCE_HALER`, `EXTRA_ALLOWANCE_HALER`, `FREE_ALLOWANCE_HALER` – placeholders, each with a comment `// placeholder until the first measured run (see design §5)`.
  - `money.ts`: `halerToKc(haler: number): string` (`19900` → `"199.00"`), `kcToHaler(kc: string): number | null` (`"199.00"` → `19900`, anything not `^\d+(\.\d{1,2})?$` → `null`), `formatKc(haler: number): string` (`19900` → `"199 Kč"`, `19950` → `"199,50 Kč"`, non-breaking space before `Kč`).

- [ ] **Step 1:** Look up current prices of every model in `AI_MODEL_OPTIONS` plus `CHAT_MODEL_ID`, `HELPER_MODEL_ID`, `REVIEW_MODEL_ID` in the providers' pricing pages (do not write them from memory); put the URL and the date in a comment above `MODEL_PRICES`. Keys are the app's model ids (`anthropic:claude-sonnet-5-5`).
- [ ] **Step 2:** Write failing tests: a Sonnet call with 1 000 000 of each token kind costs `(input + output + cacheRead + cacheWrite) × USD_CZK × 100` haléře; 1 token costs 1 haléř (rounds up, never 0 for a non-empty call); an all-zero usage costs 0; an unknown `anthropic:` model is priced as the dearest Anthropic model; `webSearches: 2` adds `2 × WEB_SEARCH_USD`; money round-trips and rejects `"1,5"`, `"-1"`, `"1.234"`.
- [ ] **Step 3:** Run `npx vitest run src/lib/__tests__/model-prices.test.ts src/lib/__tests__/money.test.ts` – FAIL.
- [ ] **Step 4:** Implement.
- [ ] **Step 5:** Run again – PASS. Commit `Price a model call in haléře`.

### Task 2: Recording usage

**Files:**

- Create: `src/infrastructure/database/schema/ai-usage.ts` (export from `schema/index.ts`), `src/domain/entities/ai-usage.ts`, `src/domain/repositories/ai-usage-repository.ts`, `src/infrastructure/database/repositories/ai-usage-repository-impl.ts`, `src/lib/usage-scope.ts`, `src/infrastructure/ai/usage-middleware.ts`
- Modify: `src/infrastructure/ai/provider-registry.ts`, `src/container/index.ts`
- Test: `src/infrastructure/ai/__tests__/usage-middleware.test.ts`, `src/lib/__tests__/usage-scope.test.ts`

**Interfaces:**

- Consumes: `CallUsage`, `costHaler` (Task 1).
- Produces:
  - `type UsagePurpose = "chat" | "setup-chat" | "write" | "review" | "read-whole" | "assign-topics" | "plan" | "research" | "document" | "website" | "template" | "other"`.
  - `interface UsageScope { userId: string | null; municipalityId: string | null; chronicleEntryId: string | null; purpose: UsagePurpose }`.
  - `withUsageScope<T>(scope: Partial<UsageScope>, fn: () => T): T` – merges into the enclosing scope (an inner scope that sets only `purpose` keeps the outer ids); `currentUsageScope(): UsageScope` – all nulls and `"other"` outside any scope.
  - Table `ai_usage` exactly as in design §1, plus indexes on `chronicle_entry_id` and `created_at`.
  - `interface AiUsageRepository { record(row: NewAiUsage): Promise<void>; spentHaler(chronicleEntryId: string): Promise<number>; report(since: Date | null): Promise<UsageReportRow[]> }` with `UsageReportRow { chronicleEntryId: string | null; municipalityId: string | null; purpose: UsagePurpose; calls: number; costHaler: number }`.
  - `usageMiddleware(record: (row: NewAiUsage) => Promise<void>): LanguageModelV3Middleware` and `registry` whose every `languageModel(id)` – real and simulated – is wrapped with it.

- [ ] **Step 1:** Read `node_modules/ai/docs` on language model middleware and the `@ai-sdk/anthropic` types for where cached tokens and server-tool counts (`web_search`, `web_fetch`) appear in usage / provider metadata for both `doGenerate` and `doStream`. Note the exact fields in a comment in `usage-middleware.ts`.
- [ ] **Step 2:** Failing tests with a fake `LanguageModelV3`: (a) `doGenerate` records one row with the scope's ids and purpose, tokens split into the four kinds, cost from `costHaler`; (b) `doStream` records one row after the finish chunk; (c) a stream cancelled by the consumer before the finish chunk records what the provider reported so far or nothing, and never throws; (d) `record` rejecting does not reject the call and is logged; (e) outside a scope the row has nulls, purpose `other`, and one `console.warn`; (f) a simulated model id records cost 0; (g) nested scopes merge; (h) the scope survives `await`, `setTimeout` and a promise started inside and awaited outside.
- [ ] **Step 3:** Run – FAIL. Implement. Wrap in `provider-registry.ts` by wrapping the object returned from `registry.languageModel` (one place; keep the exported type). The middleware gets `record` lazily from `getContainer().aiUsageRepository` so importing the registry does not open a DB connection in tests.
- [ ] **Step 4:** Add `docs/sql/2026-12-23-ai-usage.sql` creating only `ai_usage` and its indexes.
- [ ] **Step 5:** Run tests – PASS; `npx tsc --noEmit`. Commit `Record the usage of every model call`.

### Task 3: Scopes in the use cases, and the report

**Files:**

- Modify: `src/app/api/chronicle/entries/[id]/chat/route.ts`, `src/app/api/setup/chat/route.ts`, `src/application/use-cases/run-chronicle-chat.ts`, `src/application/use-cases/run-setup-chat.ts`, `src/application/chronicle/write-chronicle.ts`, `write-section.ts`, `review-chapter.ts`, `read-whole-chronicle.ts`, `assign-topics.ts`, `plan-chronicle.ts`, `research-year.ts`, `template-from-source.ts`, `src/application/use-cases/website-documents.ts`, the crawl entry points (`src/app/api/municipalities/[id]/crawl/route.ts`, `src/app/api/municipalities/[id]/route.ts`, `src/app/api/cron/crawl/route.ts`), `src/app/api/uploads/route.ts`, `src/application/mcp/` tool runner, `package.json`
- Create: `src/scripts/usage-report.ts`
- Test: `src/app/api/chronicle/entries/[id]/__tests__/chat-usage-scope.test.ts`, additions to existing tests of `write-chronicle` and `review-chapter`

**Interfaces:**

- Consumes: `withUsageScope`, `currentUsageScope`, `AiUsageRepository.report`.
- Produces: every model call of the app runs inside a scope with the right `purpose`; `yarn usage:report [--since YYYY-MM-DD]`.

Rules: the **outer** scope (user, municipality, chronicle, purpose `chat` / `setup-chat`) is opened inside the work that `keepAlive` / `after()` keeps alive – inside the async function that runs the turn or the background job, never around the call that schedules it. Inner use cases set only `purpose` (`write`, `review`, `read-whole`, `assign-topics`, `plan`, `research`, `document`, `website`, `template`). The cron crawl has `userId: null` and `chronicleEntryId: null`. MCP tools open a scope with the token's user and the chronicle they act on.

- [ ] **Step 1:** Failing test: drive the chronicle chat route with a fake model whose first step calls a tool that itself calls a model (use the existing chat route test setup), let the route handler return first, and assert that both recorded rows carry the chronicle id and the user id, the tool's row with its own purpose. Add to the `write-chronicle` test: the writer's call is recorded as `write`, the two reviews as `review`, the whole read as `read-whole`.
- [ ] **Step 2:** Run – FAIL. Add the scopes.
- [ ] **Step 3:** `grep -rn "registry.languageModel" src` and, for each call site, name in the commit body which scope covers it; a call site with no covering scope is a defect.
- [ ] **Step 4:** `usage-report.ts`: per chronicle (title, year, municipality) cost by purpose and total in Kč, a separate block "No chronicle" by municipality and purpose, then median and maximum of chronicle totals. Plain text table. Add `"usage:report": "npx tsx src/scripts/usage-report.ts"`.
- [ ] **Step 5:** Tests PASS; run `SIMULATE_MODELS=1 yarn usage:report` against the dev database and confirm it prints without error. Commit `Attribute model calls to the chronicle and the user`.

### Task 4: Účtárna client and purchases

**Files:**

- Create: `src/domain/entities/chronicle-purchase.ts`, `src/domain/repositories/chronicle-purchase-repository.ts`, `src/domain/services/payment-gateway.ts`, `src/infrastructure/database/schema/chronicle-purchases.ts`, `src/infrastructure/database/repositories/chronicle-purchase-repository-impl.ts`, `src/infrastructure/payments/uctarna-gateway.ts`
- Modify: `src/infrastructure/database/schema/chronicle-entries.ts` (add `grandfathered: boolean("grandfathered").notNull().default(false)`), its entity and repository mapping, `src/lib/env.ts`, `.env.example`, `src/container/index.ts`
- Test: `src/infrastructure/payments/__tests__/uctarna-gateway.test.ts`

**Interfaces:**

- Produces:
  - Env (all optional): `UCTARNA_URL`, `UCTARNA_API_KEY`, `UCTARNA_WEBHOOK_SECRET`.
  - `interface RemotePayment { id: string; reference: string; status: "pending" | "paid" | "expired" | "cancelled"; amountHaler: number; paidAmountHaler: number | null; refundedAmountHaler: number; variableSymbol: string; test: boolean; account: string | null; iban: string | null; spayd: string | null; qrUrl: string | null; cardUrl: string | null; pageUrl: string | null; retryAfterSeconds?: number }` – `qrUrl` absolute.
  - `interface PaymentGateway { enabled: boolean; create(input: { reference: string; amountHaler: number; description: string; expiresAt: Date; returnUrl: string; metadata: Record<string, string> }): Promise<RemotePayment>; get(id: string): Promise<RemotePayment | null>; check(id: string): Promise<RemotePayment>; verifySignature(rawBody: string, header: string | null): boolean }`.
  - `ChroniclePurchase` with the columns of design §4; `status: "pending" | "paid" | "expired" | "cancelled" | "refunded"`.
  - `interface ChroniclePurchaseRepository { create(row): Promise<ChroniclePurchase>; findPending(chronicleEntryId: string): Promise<ChroniclePurchase | null>; findByReference(reference: string): Promise<ChroniclePurchase | null>; listByChronicle(chronicleEntryId: string): Promise<ChroniclePurchase[]>; countByChronicle(chronicleEntryId: string): Promise<number>; apply(id: string, state: { status; paidAmountHaler; refundedAmountHaler; test; paidAt }): Promise<ChroniclePurchase>; markContinued(id: string): Promise<boolean> }` – `markContinued` sets `continuedAt` only when it is null and returns whether it did (one `UPDATE … WHERE continued_at IS NULL`).

Reference implementation of the same API in another app: `~/Projects/sfingee/src/services/uctarna.ts` (read it, do not copy its types). API description: `~/Projects/uctarna/README.md`, section "API pro aplikace".

- [ ] **Step 1:** Failing tests with a fake `fetch`: `create` posts `amount: "199.00"`, bearer key, ISO `expiresAt`; a 200 and a 201 both parse; an answer with a missing `id`, unknown `status` or non-numeric `amount` throws; `payer.test: true` → `test: true`; `refundedAmount: "50.00"` → `5000`; `cardUrl: null` stays null; relative `qrUrl` becomes absolute against `UCTARNA_URL`; `get` on 404 → `null`; every call has a 10 s timeout; `verifySignature` accepts `sha256=<hmac of the raw body>`, rejects a wrong one, a missing header and a different length, and is `false` when the secret is not set; `enabled` is false without URL or key and then `create` throws.
- [ ] **Step 2:** Run – FAIL. Implement (`timingSafeEqual` for the signature).
- [ ] **Step 3:** Add `docs/sql/2026-12-23-chronicle-purchases.sql`: `chronicle_purchases` (unique index on `reference`) and `chronicle_entries.grandfathered`.
- [ ] **Step 4:** Tests PASS, `npx tsc --noEmit`. Commit `Add the Účtárna gateway and chronicle purchases`.

### Task 5: The gate

**Files:**

- Create: `src/application/billing/chronicle-access.ts`, `src/scripts/grandfather-chronicles.ts`
- Modify: `src/application/chat/chronicle-chat-tools.ts` (`writeChronicle`, `writeSection`), `src/app/api/chronicle/entries/[id]/chat/route.ts`, `src/application/mcp/writing-tools.ts`, `src/lib/chronicle-chat.ts`, `package.json`
- Test: `src/application/billing/__tests__/chronicle-access.test.ts`, additions to chat tools, chat route and MCP writing tools tests

**Interfaces:**

- Consumes: `AiUsageRepository.spentHaler`, `ChroniclePurchaseRepository.listByChronicle`, `PaymentGateway.enabled`, pricing constants.
- Produces:
  - `type AccessState = "free" | "needs-payment" | "paid" | "exhausted"`.
  - `chronicleAccess(deps, chronicleEntryId): Promise<{ state: AccessState; paid: boolean; allowanceHaler: number | null; spentHaler: number; priceHaler: number | null }>` – `allowanceHaler: null` means no cap.
  - `canWrite(access): boolean` (`paid` only), `canChat(access): boolean` (`free` or `paid`).
  - Tool results `{ paymentRequired: true, reason: "unpaid" | "exhausted", priceHaler }`; chat route answers 402 `{ code: "payment-required", reason, priceHaler }`; MCP write tools return the Czech sentence `"Psaní kroniky je placené – zaplaťte ji prosím v aplikaci Dalimil."`.

State rules (a purchase counts when `status === "paid"` and (`!test` or `NODE_ENV !== "production"`)):

| Condition                                            | State           | `priceHaler`             |
| ---------------------------------------------------- | --------------- | ------------------------ |
| gateway not enabled, or chronicle `grandfathered`    | `paid`, no cap  | `null`                   |
| no counting purchase, spent < `FREE_ALLOWANCE_HALER` | `free`          | `CHRONICLE_PRICE_HALER`  |
| no counting purchase, spent ≥ free allowance         | `needs-payment` | `CHRONICLE_PRICE_HALER`  |
| counting purchases, spent < free + their allowances  | `paid`          | `null`                   |
| counting purchases, spent ≥ that                     | `exhausted`     | `EXTRA_PART_PRICE_HALER` |

`writeChronicle` / `writeSection` in state `free` return `paymentRequired` with reason `unpaid` (writing needs a paid chronicle even with free allowance left).

- [ ] **Step 1:** Failing tests for every row of the table, for a refunded purchase (does not count), for a test payment in and outside production, and for the boundaries (spent exactly at the cap).
- [ ] **Step 2:** Failing tests: `writeChronicle` tool on an unpaid chronicle returns `paymentRequired` and calls no model; on a paid one it writes even when its own spending crosses the cap mid-way (the check runs once, before); the chat route answers 402 in `needs-payment` and `exhausted` and starts no turn; a `PATCH` of the text and the export route work in every state; MCP write tools refuse on an unpaid chronicle and MCP read tools do not.
- [ ] **Step 3:** Run – FAIL. Implement. Add to the tool descriptions of `writeChronicle` and `writeSection`: on `paymentRequired` say in one sentence that the chronicle is ready to be written and that writing is paid, and nothing about tokens or limits; the app shows the payment itself.
- [ ] **Step 4:** `grandfather-chronicles.ts` sets `grandfathered = true` on every chronicle created before now and prints how many; `"db:grandfather-chronicles"` in `package.json`. Not run by this plan.
- [ ] **Step 5:** Tests PASS; `npx vitest run` whole suite (payments are off in tests, nothing else may change). Commit `Gate writing behind a paid chronicle`.

### Task 6: Buying and learning of the payment

**Files:**

- Create: `src/application/billing/purchase-chronicle.ts`, `src/application/billing/sync-purchase.ts`, `src/app/api/chronicle/entries/[id]/purchase/route.ts` (`GET`, `POST`), `src/app/api/chronicle/entries/[id]/purchase/check/route.ts` (`POST`), `src/app/api/payments/uctarna-webhook/route.ts` (`POST`)
- Test: `src/application/billing/__tests__/purchase-chronicle.test.ts`, `sync-purchase.test.ts`, `src/app/api/payments/uctarna-webhook/__tests__/route.test.ts`

**Interfaces:**

- Consumes: Tasks 4 and 5.
- Produces:
  - `purchaseChronicle(deps, { chronicleEntryId, userId, origin }): Promise<PurchaseView>` – requires `requireChronicleAccess`; returns the pending purchase if one exists (asking Účtárna for its current payment data), else creates one: reference `chronicle-<chronicleId>-<n>` with `n = countByChronicle + 1`, amount and allowance `CHRONICLE_PRICE_HALER` / `PAID_ALLOWANCE_HALER` for the first counting purchase and `EXTRA_PART_PRICE_HALER` / `EXTRA_ALLOWANCE_HALER` after, description `Kronika obce <name> za rok <year>`, expires in 14 days, `returnUrl` `<origin>/chronicles/<id>` (use the app's real chronicle path), metadata `{ chronicleEntryId, userId }`. Throws a `DomainError` when the chronicle is `paid`.
  - `syncPurchase(deps, purchase, remote: RemotePayment): Promise<ChroniclePurchase>` – the only writer of purchase state. `paid` → status `paid`, `paidAt` once, `paidAmountHaler`, `test`; `refundedAmountHaler ≥ paidAmountHaler > 0` → status `refunded`; smaller refund → stored only; `expired` / `cancelled` → that status unless already `paid`. Idempotent; never moves `paid` back to `pending`.
  - `interface PurchaseView { status; amountHaler; variableSymbol; account; iban; qrUrl; cardUrl; retryAfterSeconds: number | null; access: AccessState; continue: boolean }` – `continue` is true exactly once per paid purchase (`markContinued`).
  - `GET …/purchase` → `{ access, priceHaler, purchase: PurchaseView | null }` (syncs a pending purchase with `gateway.get`); `POST …/purchase` → `PurchaseView`; `POST …/purchase/check` → `gateway.check` then `syncPurchase` → `PurchaseView`.
  - Webhook: read the raw body, `verifySignature` (401 otherwise), parse `paymentRequest.reference` and `.id`, find the purchase by reference (unknown → 200, logged), `gateway.get(id)`, `syncPurchase`; respond 200. A gateway error → 503 so Účtárna retries.

- [ ] **Step 1:** Failing tests: two concurrent `purchaseChronicle` calls yield one purchase; the second part costs the extra price; `syncPurchase` twice with the same paid state changes nothing the second time and `continue` is true once; full refund → `refunded` and `chronicleAccess` back to `needs-payment`; partial refund keeps `paid`; webhook with a bad signature → 401 and no gateway call; a webhook body claiming `paid` while `GET` says `pending` leaves the purchase pending; unknown reference → 200; a non-member gets 403/404 from all three purchase routes as other chronicle routes do.
- [ ] **Step 2:** Run – FAIL. Implement.
- [ ] **Step 3:** Tests PASS. Commit `Buy a chronicle through Účtárna`.

### Task 7: Payment card and continuing after payment

**Files:**

- Create: `src/components/workspace/payment-card.tsx`, `src/hooks/use-chronicle-purchase.ts`
- Modify: the chronicle chat component that renders `offerChoices` cards and handles the 409 of the chat route (find it from `choice-card.tsx` usages), `src/lib/chat-parts.ts` (trigger `payment-received`), `src/application/chat/to-model-messages.ts` (its hidden message), `src/lib/chronicle-chat.ts`
- Test: `src/components/workspace/__tests__/payment-card.test.tsx`, additions to `chat-parts` and `to-model-messages` tests

**Interfaces:**

- Consumes: the three purchase routes, 402 of the chat route, `paymentRequired` tool results.
- Produces: `<PaymentCard chronicleId priceHaler reason />` and the trigger `{ kind: "payment-received" }`.

Behaviour: the card appears under the conversation when the last tool result of the turn is `paymentRequired`, when the chat route answers 402, or when `GET …/purchase` on load says `needs-payment` / `exhausted`. It shows one sentence (`unpaid`: „Kronika je připravená k napsání. Napsání kroniky stojí {cena}.“; `exhausted`: „Úpravy kroniky vyčerpaly, co zaplacená cena pokrývá. Další úpravy stojí {cena}.“) and a button „Zaplatit“. The button calls `POST …/purchase` and the card then shows the QR image, account, variable symbol and amount, „Zaplatit kartou“ (a link to `cardUrl`, only when not null) and „Ověřit platbu“ (`POST …/purchase/check`; disabled with a countdown while `retryAfterSeconds` > 0). While the card with payment data is open it polls `GET …/purchase` every 10 s. When a view comes back with `continue: true` the card disappears and the chat sends the `payment-received` trigger; when it comes back paid with `continue: false` the card just disappears. The hidden message of the trigger tells the model, in English: the user has paid; continue with what they asked for before the payment – if that was writing the chronicle, call `writeChronicle` now; thank them in one short sentence, do not mention the payment further. A message the chat route refused with 402 goes back into the input field, as after a 409 followed by Stop.

- [ ] **Step 1:** Failing component tests: both sentences with the price formatted by `formatKc`; no card button when `cardUrl` is null; the countdown disables „Ověřit platbu“; `continue: true` fires the trigger callback exactly once even when two polls return it; `continue: false` with paid state closes without a trigger. Failing tests for the trigger's hidden message and for `hasTrigger` with the new kind.
- [ ] **Step 2:** Run – FAIL. Implement; use existing card styling of `choice-card.tsx`.
- [ ] **Step 3:** Tests PASS. Verify in the browser against the dev server started from this worktree on another port with `SIMULATE_MODELS=1` and a stub Účtárna (a 30-line Node script in the scratchpad that answers the four endpoints and flips to `paid` on `check`): unpaid chronicle → ask Dalimil to write → card → pay → writing starts; reload the page between paying and checking → writing starts once.
- [ ] **Step 4:** Commit `Show the payment in the chat and continue once it is paid`.

### Task 8: Documentation and full check

**Files:**

- Modify: `CLAUDE.md` (one bullet in „Konvence“ on payments and metering, env variables), `.env.example`, `docs/plans/2026-12-23-paid-chronicles-design.md` (status → implemented; note anything built differently)

- [ ] **Step 1:** Write the bullet in the style of the existing ones: what is measured and where (`ai_usage`, `withUsageScope`, `usage-middleware.ts`), free and paid part, `chronicleAccess`, purchases and the webhook, payments off without `UCTARNA_*`, `yarn usage:report`, `yarn db:grandfather-chronicles`.
- [ ] **Step 2:** `npx vitest run`, `npx tsc --noEmit`, `npx eslint src --quiet` – all clean.
- [ ] **Step 3:** Commit `Document paid chronicles`.

## Not in this plan (Martin)

- Registering the app in Účtárna (`npm run apikey -- add dalimil <prefix> "Dalimil.AI"`, webhook URL) and setting `UCTARNA_*` in production.
- `yarn db:push` / migration on production and `yarn db:grandfather-chronicles` before the variables are set.
- Real prices and allowances in `src/lib/pricing.ts` after the first measured run on the paid API.
- Receipt or invoice for the payer; refunds are made by hand in Stripe or by transfer.
