# CHT-1 development and training plan

## Goal
Build CHT-1 as the primary general-purpose Chatly assistant, with a consistent Russian-first conversational style and reliable multilingual support.

## Current implementation
- CHT-1 API gateway: `cht1_server.py`
- Local endpoint: `http://127.0.0.1:8091/v1`
- Upstream inference engine: llama.cpp OpenAI-compatible API
- Current default base model in the existing local setup: Qwen 2.5 1.5B when installed, otherwise Qwen 2.5 0.5B.
- Chatly web UI selects CHT-1 by default; alternative models remain available under “Другие модели”.

## Model development stages
1. **Behavior and API baseline** — identity prompt, API compatibility, health checks, streaming compatibility.
2. **Evaluation** — run the Russian evaluation set in `evaluation/ru-basic.jsonl`; record correctness, hallucinations, instruction following, latency, and safety.
3. **Dataset curation** — create original or properly licensed examples. Remove personal data and secrets. Keep train, validation, and test splits separate.
4. **Base-model selection** — compare candidate models by Russian quality, license, RAM/CPU requirements, context length, and quantized performance. Verify each model's license before redistribution.
5. **Fine-tuning** — only after choosing a compatible base model and suitable hardware. Start with LoRA/QLoRA adapters; do not claim system-prompt changes are weight training.
6. **Benchmark and release** — compare the tuned model against the base model on the held-out test set; publish model card, license notices, limitations, and reproducible settings.
7. **Integration** — package the approved model separately from the gateway and keep fallback models selectable in Chatly.

## Data format
Use JSONL, one JSON object per line:
`{"messages":[{"role":"user","content":"..."},{"role":"assistant","content":"..."}],"source":"original","license":"CC0-1.0","split":"train"}`

Every example must have a known source and permission/license. Never include API keys, passwords, private chats, or personal data without explicit authorization.

## Acceptance criteria for a release
- No fabricated sources, actions, or capabilities in evaluation.
- Correct Russian responses on the held-out evaluation set.
- Streaming and non-streaming API requests both work.
- Model license and dataset licenses are documented.
- Measured RAM use, response latency, and context limits are published.
- The app clearly indicates whether CHT-1 is available or offline.
