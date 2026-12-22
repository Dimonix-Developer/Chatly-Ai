# CHT-1 — smart-model track

This folder prepares original training examples and evaluation tools for **CHT-1**, the Chatly assistant.

## Model strategy

CHT-1 should prioritize answer quality, reasoning, Russian fluency, and coding ability — not the smallest model.

### Primary candidates to benchmark

1. **Gemma 4 26B A4B** — current Chatly baseline. Cloudflare describes it as a 26B-parameter MoE model with 4B active parameters, reasoning mode, long context, multilingual support, vision, and tool calling.
2. **Qwen 3.8 27B** — second candidate for general-purpose, vision, and agentic tasks.
3. **DeepSeek V4 Flash** — an additional reasoning/agentic candidate if its current Workers AI endpoint is enabled for this account.

These are candidate inference models, not proof of custom training. First compare them through the existing Chatly Worker using identical test prompts. Do not silently change the production default: Gemma 4 remains the baseline until a measured winner is selected.

See [evaluation/smart-models.md](./evaluation/smart-models.md) for the benchmark and decision gate.

## Custom training / CHT-1 weights

A model becomes a genuinely fine-tuned CHT-1 only after we train and produce real adapter weights, validate them, and connect the adapter to a compatible inference target.

Cloudflare's LoRA documentation currently demonstrates a concrete end-to-end inference target for **Mistral 7B Instruct v0.2**. It also documents `gemma` as an allowed adapter `model_type`, but that alone does **not** establish that the current Gemma 4 26B checkpoint has a supported LoRA serving target. The same compatibility question must be confirmed for Qwen 3.8. Therefore:

- Benchmark the stronger hosted candidates first.
- Keep the Mistral experiment as a compatibility fallback, not the quality-first default.
- Do not claim CHT-1 has trained weights until `adapter_model.safetensors` and `adapter_config.json` exist and pass validation.

See [training/mistral](./mistral/README.md) for the documented fallback experiment.

## Free GPU experiment\n\n- `free_colab_mistral_qlora.ipynb` now runs a small Qwen2.5-1.5B-Instruct LoRA smoke test. The original Mistral 7B checkpoint is gated on Hugging Face and can require account approval, so the no-token notebook uses the public Qwen checkpoint instead.\n- The Qwen adapter is **not compatible** with Cloudflare's Mistral LoRA endpoint. It is only a free training-pipeline test; do not upload it to production.\n- The notebook checks for a GPU, converts the 30-example starter CSV to Qwen chat format, and exports an adapter ZIP. Free GPU access is not guaranteed. It does not upload anything to Cloudflare or change the live Worker.\n- Open it from [GitHub](./free_colab_mistral_qlora.ipynb) in Colab.\n\n## Dataset\n
- `cht1_seed.csv` contains 30 original Russian starter examples in a generic Human/Assistant format.
- `mistral/train.csv` contains those examples converted to Mistral `[INST]` format.
- `validate_dataset.py` checks the generic starter CSV.
- `mistral/prepare_mistral_dataset.py` regenerates the Mistral-formatted CSV.

Thirty examples are only a pipeline smoke test, not enough to train a useful universal assistant. Expand the dataset with diverse, carefully reviewed, original examples before a serious training run. Do not include private conversations, credentials, personal data, or copyrighted material.

## Training status

**No model weights have been trained yet.** The repository currently contains data and preparation tools only. A real training run needs a suitable GPU runtime. Cloudflare's official AutoTrain tutorial notes that GPU time can cost money; do not start a paid runtime or add payment details without a parent/guardian's permission. The old PC is not suitable for training a 7B+ model.

## Quality gate before deployment

- Compare candidates on the same held-out Russian prompts.
- Score factual accuracy, reasoning, Russian fluency, coding, instruction following, latency, and stability.
- Keep the current Gemma 4 route as rollback.
- Deploy a new default only after the benchmark shows a clear improvement and the Worker integration is verified.

## References

- [Cloudflare Workers AI model catalog](https://developers.cloudflare.com/workers-ai/models/)
- [Cloudflare LoRA adapters](https://developers.cloudflare.com/workers-ai/features/fine-tunes/loras/)
- [Cloudflare AutoTrain tutorial](https://developers.cloudflare.com/workers-ai/guides/tutorials/fine-tune-models-with-autotrain/)
