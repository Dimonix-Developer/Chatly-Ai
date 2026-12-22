# CHT-1 — Chatly Universal AI

**Current stage: CHT-1 Cloud v0.2.0 (hosted inference gateway).**

CHT-1 is the Chatly model project: a universal assistant identity, behavior layer, and API contract. The Chatly AI interface now routes CHT-1 requests to the hosted Cloudflare Worker at `https://chatly-ai-cloud.dimasitokhov.workers.dev/v1`. The cloud runtime uses Cloudflare Workers AI with the Gemma model as its current base model, plus a CHT-1 identity and behavior layer. It is **not yet a newly trained neural-network checkpoint**.

## Cloud setup

- API base: `https://chatly-ai-cloud.dimasitokhov.workers.dev/v1`
- Health: `GET /health` or `GET /v1/health`
- Models: `GET /models` or `GET /v1/models`
- Chat: `POST /chat/completions` or `POST /v1/chat/completions`
- The Chatly AI website selects CHT-1 by default. The other model selector remains available under **Другие модели**.
- Cloud inference does not depend on the user's PC being powered on.

## Local setup (Windows)

1. Start the existing Chatly local model server. By default, the Qwen-compatible endpoint is expected at `http://127.0.0.1:8081`.
2. Run `start-cht1.bat` from this folder.
3. CHT-1 API: `http://127.0.0.1:8091/v1`.
4. Health check: `http://127.0.0.1:8091/health`.

The gateway binds to loopback only. Do not expose it directly to the public internet.

## API

- `GET /health`
- `GET /v1/models`
- `POST /v1/chat/completions` — OpenAI-compatible chat request.

Example request body:

```json
{
  "model": "cht-1",
  "messages": [{"role": "user", "content": "Привет! Кто ты?"}],
  "temperature": 0.7,
  "max_tokens": 256
}
```

## Roadmap

- [x] CHT-1 identity and initial system behavior
- [x] Local OpenAI-compatible gateway
- [x] Connect Chatly web UI to hosted CHT-1 endpoint
- [ ] Build evaluation prompts and a Russian-language test set
- [ ] Select a permissively licensed base model and verify its license
- [ ] Fine-tune adapters on curated, permitted examples
- [ ] Evaluate quality, safety, and hardware requirements
- [ ] Consider dedicated model weights only after benchmarks

## Configuration

- `CHT1_UPSTREAM` — upstream llama.cpp server (default `http://127.0.0.1:8081`)
- `CHT1_PORT` — local CHT-1 port (default `8091`)

No API key or private token is stored in this project.
