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

> You stand in for the language model `<modelId>` that the Dalimil app is calling during development. Read `<dir>/requests/<id>.json`: it holds exactly what the API would get – `prompt` (system, user, assistant and tool messages in order), `tools` (name, description and JSON schema of each tool's input), `toolChoice` and `responseFormat`. Answer exactly as that model would at this point of the conversation: follow the system prompt, use only what is in the request (attached files are listed under `path` – read them; read nothing else, no code, no web), and keep the length the model would write. To call tools, put them in `toolCalls` with an input that matches the tool's schema; their results come in a later request. When `responseFormat.type` is `json`, `text` must be only JSON matching the schema. Write `{"text": "…", "toolCalls": [{"toolName": "…", "input": {…}}]}` to `<dir>/responses/<id>.json.tmp`, rename it to `<id>.json`, and stop.

## What it does not test

The subagents are other Claude models behind a file exchange, not the bare API
model: tool-use habits, latency, prompt caching and costs differ. Before going
live, run the app once on the real API key.
