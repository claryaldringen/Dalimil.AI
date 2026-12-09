# Simulated models (development)

Every model call of the app goes through `registry.languageModel(id)`
(`src/infrastructure/ai/provider-registry.ts`). With `SIMULATE_MODELS=1`
outside production the registry hands out a simulated model
(`src/infrastructure/ai/simulated-model.ts`): each call is written to
`.dev-model/requests/<id>.json` and the app waits (up to 15 minutes) for
`.dev-model/responses/<id>.json`. Answered requests move to `.dev-model/done/`;
attached files (images, PDFs) are saved to `.dev-model/files/`.

The answers are written by Claude Code subagents on the developer's own
subscription, so the app can be run end to end without spending the API key.

## Run

```bash
ANTHROPIC_API_KEY= OPENAI_API_KEY= SIMULATE_MODELS=1 yarn dev
```

The empty keys make a real call impossible even if something bypasses the
registry.

Restart the dev server after changing a service the DI container creates
(`src/container/index.ts`): the container is built once per server process,
so hot reload keeps the old service instance (a website search without its
trail was one symptom).

## Answer the requests

The Claude Code session that runs the dev server watches
`.dev-model/requests/` (e.g. with the Monitor tool) and starts one fresh
subagent per request, on the model that matches the request's `modelId`:
Haiku for `claude-haiku*`, Sonnet for `claude-sonnet*` and OpenAI models, Opus
for `claude-opus*`. One subagent per request keeps each one's context to that
request. The brief, verbatim (fill in `<modelId>`, `<dir>` and `<id>`):

> You stand in for the language model `<modelId>` that the Dalimil app is calling during development. Read `<dir>/requests/<id>.json`: it holds exactly what the API would get – `prompt` (system, user, assistant and tool messages in order), `tools` (name, description and JSON schema of each tool's input), `toolChoice` and `responseFormat`. Answer exactly as that model would at this point of the conversation: follow the system prompt, use only what is in the request (attached files are listed under `path` – read them; read nothing else, no code, no web but the search below), and keep the length the model would write. To call tools, put them in `toolCalls` with an input that matches the tool's schema; their results come in a later request. A tool with `provider` set (`webSearch`, `webFetch`) is run by the provider inside the same answer, never through `toolCalls`: when the model would search the internet, search with your WebSearch tool and put each search in `webSearches` as `{"query": "…", "results": [{"url": "…", "title": "…", "content": "…"}]}` – the pages you use, with `content` being the page's own words that you use (as the search showed them), never your notes; later requests show it to the model again – and write the `text` from what you found. When the model would read a page, put `"webFetch": {"url": "…"}` in the answer (after any `text`, with no `toolCalls`) and stop: the app downloads the page and sends a new request whose prompt ends with your answer so far, the page in it – go on from there without repeating it. When the prompt ends with an assistant message like that, it is your own answer: continue it. When `responseFormat.type` is `json`, `text` must be only JSON matching the schema. Write `{"webSearches": […], "text": "…", "webFetch": {"url": "…"}, "toolCalls": [{"toolName": "…", "input": {…}}]}` (each field only when used) to `<dir>/responses/<id>.json.tmp`, rename it to `<id>.json`, and stop.

## What it does not test

The subagents are other Claude models behind a file exchange, not the bare API
model: tool-use habits, latency, prompt caching and costs differ. A simulated
web search gives the app only the pages' addresses and titles and what the
stand-in quoted from them; the real one returns their content for the model
and costs per search. A simulated page reading downloads the page from the
developer's machine (`src/lib/page-text.ts` makes its text); the real one
runs on Anthropic's side, may be refused by other sites and costs the page's
tokens. Before going
live, run the app once on the real API key.
