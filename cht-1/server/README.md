# CHT-1 standalone API

This service exposes the original CHT-1 Nano checkpoint through an OpenAI-compatible API. It does not call Gemma, Qwen, Cloudflare Workers AI, or any third-party model API.

## Endpoints

- `GET /health` — server and checkpoint status
- `GET /v1/models` — model list
- `POST /v1/chat/completions` — chat completion

## Required model file

Place a verified training checkpoint at `cht-1/checkpoints/cht1-nano.pt`, or set `CHT1_CHECKPOINT` to its path. If weights are absent, `/health` reports `model_unavailable` and chat requests return HTTP 503. The server deliberately does not pretend that random/untrained weights are a working assistant.

## Run with Docker

```sh
docker build -f cht-1/server/Dockerfile -t chatly-cht1 .
docker run --rm -p 8000:8000 -e CHT1_API_KEY=change-this chatly-cht1
```

Set `CHT1_API_KEY` to protect `/v1/*`. Set `CHT1_ALLOWED_ORIGINS` to a comma-separated allowlist of browser origins. `CHT1_THREADS` controls CPU threads.

## Example request

```sh
curl http://localhost:8000/v1/chat/completions \
  -H 'Authorization: Bearer change-this' \
  -H 'Content-Type: application/json' \
  -d '{"model":"cht-1-nano","messages":[{"role":"user","content":"Привет"}]}'
```

## Important

A Docker image and API implementation are not a hosted server by themselves. Deploy this container to a machine with sufficient RAM/CPU and persistent storage for the checkpoint. Free hosts can sleep, limit CPU/RAM, or require account verification. The current Nano model is a tiny experimental architecture and the seed dataset is not enough for general-purpose quality.
