# Chatly Cloud API — Gemma 3 270M IT (quantized GGUF)
# The model is downloaded during the Docker build, not stored in Git.
FROM alpine:3.21 AS model
RUN apk add --no-cache ca-certificates curl
RUN mkdir -p /models && curl -L --fail --retry 5 --retry-delay 2 \
  "https://huggingface.co/bartowski/google_gemma-3-270m-it-GGUF/resolve/main/google_gemma-3-270m-it-Q4_K_M.gguf" \
  -o /models/google_gemma-3-270m-it-Q4_K_M.gguf

FROM ghcr.io/ggml-org/llama.cpp:server
COPY --from=model /models/google_gemma-3-270m-it-Q4_K_M.gguf /models/google_gemma-3-270m-it-Q4_K_M.gguf

EXPOSE 10000

# Render's free instance is limited to 512 MB RAM and 0.1 CPU.
# Keep context, batch size, and concurrency deliberately small.
CMD ["-m", "/models/google_gemma-3-270m-it-Q4_K_M.gguf", "--host", "0.0.0.0", "--port", "10000", "--alias", "cht-1", "--ctx-size", "2048", "--threads", "1", "--batch-size", "64", "--ubatch-size", "32", "--parallel", "1", "--cors-origins", "https://dimonix-developer.github.io"]
