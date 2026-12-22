# CHT-1 standalone API

This is the separate API for the original CHT-1 Nano model. It does not call Gemma, Qwen, Cloudflare Workers AI, or another model provider.

## Endpoints

- `GET /health` — process and checkpoint status (public)
- `GET /v1/models` — model list (requires Bearer API key)
- `POST /v1/chat/completions` — OpenAI-compatible chat completion (requires Bearer API key)

## Checkpoint required

Place a verified training checkpoint at `cht-1/checkpoints/cht1-nano.pt` on the server, or mount it at `/app/cht-1/checkpoints/cht1-nano.pt`. Without it, `/health` reports `model_unavailable` and chat requests return HTTP 503. The server never pretends that missing or random weights are a trained assistant.

## Build

Run from the repository root:

```sh
docker build -f cht-1/server/Dockerfile -t chatly-cht1 .
```

## Run

```sh
docker run -d --name chatly-cht1 --restart unless-stopped \
  -p 8000:8000 \
  -v /opt/chatly-cht1/checkpoints:/app/cht-1/checkpoints \
  --env-file /opt/chatly-cht1/.env \
  chatly-cht1
```

Create `/opt/chatly-cht1/.env` with a long random `CHT1_API_KEY` and `CHT1_ALLOWED_ORIGINS=https://dimonix-developer.github.io`. Never commit the key to GitHub. Set `CHT1_THREADS=2` for the free 2-vCPU VPS.

## Vertex Nodes networking note

The free Vertex Nodes VPS plan currently advertises 4 GB RAM, 2 vCores, 50 GB disk, and native IPv6. Its free baseline does not include public IPv4; a public IPv4 is a paid add-on. This means the API must be reachable over IPv6, and a browser client needs an HTTPS URL with a DNS AAAA record and a TLS certificate. Do not put an IPv6-only HTTP URL into the HTTPS Chatly page: browsers block mixed-content requests. Confirm the VPS and IPv6 connectivity before changing Chatly's model routing.

## Important

The API source is not a deployed server. A working deployment requires a VPS account, an allocated machine, a valid checkpoint file, an API key, and HTTPS. Free hosting capacity and terms can change.
