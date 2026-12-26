# Chatly Cloud API

A first cloud-hosted Chatly API prototype using Gemma 3 270M IT through llama.cpp.

## Architecture

- GitHub branch: `chatly-cloud-api`
- Hosting: Render Free Docker Web Service
- Runtime: official `ghcr.io/ggml-org/llama.cpp:server` image
- Model: `google/gemma-3-270m-it`, Q4_K_M GGUF quantization
- OpenAI-compatible endpoint: `/v1/chat/completions`

The model file is downloaded during the Docker image build. It is not committed to this repository.

## Endpoints

- `GET /health` — model/server readiness
- `GET /v1/models` — available model alias (`cht-1`)
- `POST /v1/chat/completions` — OpenAI-compatible chat completions, including SSE streaming

## Deploy on Render

1. Open Render and choose **New → Blueprint**.
2. Connect `Dimonix-Developer/Chatly-Ai`.
3. Select branch `chatly-cloud-api`.
4. Render detects the root `render.yaml`; review the service and choose the Free plan.
5. Start the deployment and wait for the Docker build and model load to finish.
6. Open the generated `https://<service-name>.onrender.com/health` address.
7. Only after the health check succeeds should the Chatly frontend be switched to this API.

No paid plan, payment method, or Cloudflare resource is configured by these files.

## Important limits and safety

- Render Free web services have 512 MB RAM and 0.1 CPU, and spin down after 15 minutes without inbound traffic. The next request can take about a minute to wake the service.
- Gemma 3 270M is a very small model; response quality and speed will be limited. The 2K context and one-request-at-a-time settings are intentional memory safeguards.
- The model may still exceed the free instance's memory during startup or generation. A successful Docker build does not guarantee that the model will fit at runtime.
- This prototype has no API-key authentication or per-user rate limiting yet. Do not use it for private data or publish the endpoint in the Chatly frontend until access controls are added. CORS is not authentication.
- Do not put credentials, API keys, or passwords in GitHub files.

## Test request

```bash
curl https://YOUR-SERVICE.onrender.com/health
```

```bash
curl https://YOUR-SERVICE.onrender.com/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"cht-1","messages":[{"role":"user","content":"Привет! Представься."}],"max_tokens":64,"stream":false}'
```

The existing Cloudflare API and Chatly frontend are deliberately unchanged until this service is deployed and tested.
