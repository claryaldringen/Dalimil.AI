# Paid chronicles – design

Date: 2026-12-23. Status: implemented (2026-12-23).

## Intent

Dalimil calls paid models for every chronicle and today nobody pays for them.
The user (a person, not the municipality) pays a fixed price in Kč for a
chronicle. The price is set by Martin so that it covers the model cost of a
typical chronicle plus a margin; the user never sees tokens. Payments go
through Účtárna (`~/Projects/uctarna`), which already takes bank transfers
(Fio) and cards (Stripe) for other apps and reports "paid" over API and
webhook.

## Goals

- Every model call the app makes is measured precisely enough to price it
  (model, input, output, cache read, cache write, web searches) and attributed
  to a user and a chronicle.
- A chronicle can be started for free up to the plan of the year; writing
  needs a paid chronicle.
- A paid chronicle has a spending cap; a user who exhausts it can buy another
  part.
- Martin can see what chronicles really cost, to set and revise the price.

## Non-goals

- Prepaid credit visible to the user, per-token billing, subscriptions.
- Invoicing municipalities (invoice on IČO). Possible later; Účtárna can do it.
- An admin UI. A script is enough for the first version.
- Changing prices from the UI; prices are constants in code.

## Anti-goals

- A user loses work or text because a cap ran out mid-writing.
- A user pays and still cannot write (webhook lost, payment unmatched).
- The app refuses to work locally, in tests or in `eval-chronicle.ts` because
  Účtárna is not configured.
- Dalimil talks about tokens, budgets or model costs to the user.

## Approaches considered

- **A. Price per chronicle with a spending cap, paid before the first writing
  (chosen by Martin).** The user sees that Dalimil knows their municipality
  before paying; the cap protects against endless rewriting; reading the
  website and planning for free costs something for every non-payer.
- B. Yearly subscription per user. A chronicler writes one chronicle a year,
  so it is A with a weaker tie between price and cost.
- C. Payment at chronicle creation. No cost of non-payers, but nobody pays
  blind.

## Design

### 1. Metering

New append-only table `ai_usage`: `id`, `createdAt`, `userId` (who caused the
call, nullable for system work), `municipalityId`, `chronicleEntryId`
(nullable), `purpose` (`chat`, `setup-chat`, `write`, `review`, `read-whole`,
`assign-topics`, `plan`, `research`, `document`, `website`, `template`,
`other`), `modelId`, `inputTokens`, `outputTokens`, `cacheReadTokens`,
`cacheWriteTokens`, `webSearches`, `webFetches`, `costHaler` (integer).

`costHaler` is computed when the row is written, from a price table in code
(`src/lib/model-prices.ts`: USD per million tokens per model for input,
output, cache read, cache write; USD per web search) and one constant
exchange rate (`USD_CZK`). It is the model cost without margin. Raw token
counts stay in the row so the cost can be recomputed after a price change.

Calls are recorded at one choke point: the provider registry wraps every
language model with a middleware that reads the usage of each finished call
(streaming and non-streaming) and records it. Who and which chronicle the call
belongs to travels in an `AsyncLocalStorage` scope (`withUsageScope({ userId,
municipalityId, chronicleEntryId, purpose }, fn)`) opened by the use case –
chat turn, `writeChronicle`, `writeSection`, `planChronicle`, `researchYear`,
`process-upload`, website crawl, website documents. A call outside any scope
is still recorded, with nulls and purpose `other`, and logged as a warning.
The scope is opened inside the work itself (inside the callback handed to
`keepAlive` / `after()`, not around it), because a chat turn and its tools run
after the route handler has returned; the builder must prove with a test that
a tool call inside a turn still sees the scope. Built-in web search and fetch
are provider-executed, so their counts come from the Anthropic provider
metadata of the finished call, not from the standard usage object. The
simulated provider is wrapped the same way.

Recording never fails the call: an error in recording is logged and swallowed.
Simulated models (`SIMULATE_MODELS=1`) record usage with cost 0.

`ai_generations.tokensUsed` stays as it is.

Script `yarn usage:report [--since YYYY-MM-DD]`: per chronicle the cost by
purpose, total, and whether it is paid; plus median and maximum over
chronicles. This is how the price gets set.

### 2. What is free and what is paid

- **Free part** of every chronicle: setup chat, reading the municipality
  website and its documents, year research, template, plan of the year, and
  the chat around them. Capped by `FREE_ALLOWANCE_HALER` per chronicle.
- **Paid part**: `writeChronicle` and `writeSection` (with their reviews) and
  everything after the free allowance is spent.
- A purchase gives the chronicle an allowance (`PAID_ALLOWANCE_HALER`).
  Allowance of a chronicle = free allowance + sum of allowances of its paid
  purchases; spent = sum of `costHaler` of its `ai_usage` rows.
- Website reading is cached per municipality, so a second chronicle of the
  same municipality costs less; that is fine, the price does not change.
- Work that belongs to no chronicle – the setup chat before the chronicle
  exists, the first website read started from it, the scheduled weekly crawl
  – is recorded (with `municipalityId` when there is one) and charged to
  nobody. `usage:report` lists it separately so it can be counted into the
  price. (My call: it is bounded – one website read per municipality – and
  backfilling it onto a chronicle would make the first chronicle of a
  municipality hit its free cap for work the user did not ask for.)
- Writing from Claude Code over MCP calls no model for the text, but the
  website and documents are still read by the app's helper model. MCP writes
  to the chronicle text need a paid chronicle exactly like `writeChronicle`.
  (My call: otherwise MCP is a free way around the price for the costliest
  reading part.)

### 3. The gate

`chronicleAccess(chronicleId)` in `src/application/billing/` returns
`{ paid, allowance, spent, state: "free" | "needs-payment" | "paid" |
"exhausted" }`.

- Checked before work starts: at the start of a chat turn and at the start of
  `writeChronicle` / `writeSection` / MCP write tools. Never in the middle of
  a call – running work finishes even if it overshoots the cap.
- `writeChronicle` / `writeSection` on an unpaid chronicle return
  `{ paymentRequired: true }` instead of writing. Dalimil says in one sentence
  that the chronicle is ready to be written and that writing is paid, and the
  chat shows a payment card (see 4).
- `exhausted` (paid, cap spent): the same, with the price of another part.
  The text stays editable by hand in the editor and export keeps working in
  every state.
- Free allowance spent on an unpaid chronicle: the chat turn is refused with
  the payment card; nothing is lost.
- Payments are off when `UCTARNA_URL` or `UCTARNA_API_KEY` is missing: every
  chronicle is treated as paid with no cap (dev, tests, eval). Usage is still
  recorded.
- Chronicles created before payments are switched on are marked by a one-off
  script (`chronicle_entries.grandfathered`, boolean, default false) and stay
  free with no cap.

### 4. Payment

Table `chronicle_purchases`: `id`, `chronicleEntryId`, `userId`, `reference`
(unique, `chronicle-<id>-<n>`), `paymentRequestId` (Účtárna UUID),
`variableSymbol`, `amountHaler`, `paidAmountHaler`, `refundedAmountHaler`,
`allowanceHaler`, `status` (`pending`, `paid`, `expired`, `cancelled`,
`refunded`), `test` (boolean), `createdAt`, `paidAt`, `continuedAt`.
Účtárna speaks Kč as strings (`"199.00"`); the adapter converts to and from
integer haléře and validates the shape of every answer.

- `POST /api/chronicle/entries/[id]/purchase` creates the purchase and the
  payment request in Účtárna (`POST /api/v1/payment-requests` with
  `reference`, `amount`, `description` "Kronika obce X za rok Y",
  `expiresAt` +14 days, `returnUrl` back to the chronicle, `metadata` with
  chronicle and user id). Repeating it while a pending purchase exists
  returns the same one (Účtárna is idempotent on `reference`).
- The payment card in the chat (`src/components/workspace/payment-card.tsx`,
  in the main panel, no modal): price, QR for transfer with account and
  variable symbol, button "Zaplatit kartou" (only when `cardUrl` is not null), button "Ověřit
  platbu" (`POST …/purchase/check` → Účtárna `…/check`, shows the countdown
  from `retryAfterSeconds`).
- `POST /api/payments/uctarna-webhook`: verifies `X-Uctarna-Signature`
  (HMAC-SHA256 of the raw body with `UCTARNA_WEBHOOK_SECRET`, constant-time
  compare), then **reads the state with `GET`** and applies it – the webhook
  body is not trusted for the amount or status. Status `paid` marks the
  purchase paid and gives its full allowance whatever `paidAmount` is
  (Účtárna matches only the exact amount by itself; a different amount was
  matched by Martin by hand), and `paidAmount` is stored. Účtárna has no
  `refunded` status: a refund shows as `refundedAmount` > 0. A refund of the
  whole paid amount marks the purchase `refunded` and removes its allowance –
  the chronicle is back to `needs-payment` (or `exhausted` if another paid
  purchase remains); its text stays, stays editable by hand and exportable. A
  partial refund is stored and changes nothing else. Applying a state is
  idempotent.
- A payment with `payer.test: true` is marked `test` and gives an allowance
  only outside production (`NODE_ENV !== "production"`).
- After "paid" the chat sends a hidden trigger (`payment-received`, like
  `website-read`) and Dalimil continues with what the user asked for – writes
  the chronicle. The trigger is sent once per purchase (`continuedAt`): by the
  open page when it learns of the payment, or on the next load of the
  chronicle when the user had closed it before the money arrived.
- Any member of the municipality benefits from a paid chronicle; the purchase
  remembers who paid.

Účtárna side (outside this repo, Martin's machine): `npm run apikey -- add
dalimil <prefix> "Dalimil.AI"` and `npm run apikey -- webhook dalimil
https://dalimilai.cz/api/payments/uctarna-webhook`. The app is a normal
VAT app (not `mimo-dph`): the price is a sale including VAT.

### 5. Price

Constants in `src/lib/pricing.ts`: `CHRONICLE_PRICE_HALER`,
`EXTRA_PART_PRICE_HALER`, `PAID_ALLOWANCE_HALER`, `EXTRA_ALLOWANCE_HALER`,
`FREE_ALLOWANCE_HALER`. One price for every municipality in the first
version. The numbers are placeholders until a measured run on the paid API;
the rule for setting them: allowance ≈ 3× the median measured cost of a
chronicle, price = (median cost × margin) + VAT, rounded.

My call: one price, not bands by population. A town costs more to read than
a village, but the cap bounds the loss, and bands are easy to add once
`usage:report` shows the real spread.

## Left to the builder

- Shape of the middleware and of the AsyncLocalStorage scope; how the usage
  of built-in web search / fetch is read from provider metadata.
- Drizzle schema details, indexes, repository interfaces (domain ports for
  usage and purchases, Účtárna client as an infrastructure adapter behind a
  domain port).
- Wording of the Czech texts of the payment card and of Dalimil's sentence.
- Tests: cost computation, gate states, webhook signature and idempotency,
  purchase idempotency, payments-off mode.

## Open for Martin

1. Prices and allowances – after the first measured run.
2. Does the payer get a document (receipt / invoice) and who sends it –
   Účtárna, or nothing for now?
3. Refund policy: is a refund only manual in Stripe / by transfer, with the
   app just reacting to `payment_request.refunded`?

## Built differently

- No drizzle migrations folder: the schema goes through `yarn db:push`, and production gets hand-written `docs/sql/2026-12-23-ai-usage.sql` and `docs/sql/2026-12-23-chronicle-purchases.sql`.
- The payment QR is served through an app route (`GET /api/chronicle/entries/[id]/purchase/qr`), because Účtárna's `qr.png` needs the API key and the browser cannot send it.
- `PurchaseView.continue` stays true while a purchase is paid and not yet continued; the chat route marks it when it accepts the `payment-received` trigger, so it survives a reload or closing the page.
- MCP `set_chapters` is not gated (headings only, the twin of the free plan step); `save_section` and `save_chronicle` are.
- `PaymentCard` is always mounted with the props `chronicleId`, `request` and `onContinue` instead of `(chronicleId, priceHaler, reason)`; one hook covers the load check, paying and polling.
- `USD_CZK` is 25 and Haiku has a higher price tier for calls with a prompt over 100k tokens; the cost of each call is rounded up.
- A stream stopped before its finish part records no usage (providers report it only there), so stopped turns are under-counted; scripts and kept-alive work wait for `usageRecorded()`.
- Uploads carry the chronicle id, so reading a file counts toward its chronicle.
