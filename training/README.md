# CHT-1 LoRA training bootstrap

This folder prepares a first supervised fine-tuning (SFT) dataset for **CHT-1**, a Chatly assistant adapted from Google's Gemma family.

## What this is — and is not

- CHT-1's intended identity, response style, and instruction-following behavior belong to Chatly.
- Gemma remains the pretrained foundation model; the CHT-1 LoRA adapter will contain Chatly-trained parameter updates.
- The CSV here is a **small seed dataset for pipeline validation**, not enough to claim a production-quality model.
- No trained weights are included yet. A real run must produce `adapter_model.safetensors` and `adapter_config.json`.

## Training route

Cloudflare's Workers AI documentation describes a Hugging Face AutoTrain LoRA workflow and lists `google/gemma-2b-it` as a supported training base in that tutorial. It uses a CSV with one `text` column. The example notebook recommends an A100 runtime; accelerator use may incur charges. Do not start a paid runtime or enter payment details without a parent/guardian's permission.

1. Review and expand `cht1_seed.csv`. Use examples you have permission to use; do not include passwords, private chats, personal data, or copyrighted text.
2. Validate the CSV and remove duplicates or contradictory answers.
3. Run a LoRA SFT job on a compatible Gemma base model. Start with a small test run.
4. Evaluate the adapter on held-out examples before deploying it.
5. For Cloudflare Workers AI, verify the chosen base model is listed as LoRA-compatible. Cloudflare currently requires the files `adapter_config.json` and `adapter_model.safetensors`; adapter files must be under 300 MB and rank must meet the platform's limit.
6. Create a new fine-tune record, upload both adapter files, then update the Worker to pass the fine-tune ID in the `lora` option. Keep the existing Gemma route as rollback until tests pass.

## Acceptance checks

- Russian questions receive natural Russian answers.
- The model does not invent actions, facts, dates, links, or test results.
- It asks one short clarification when essential information is missing.
- It follows requested output formats and keeps simple answers concise.
- It handles ordinary school, coding, and general-knowledge questions accurately.
- No regression on safety, refusals, or instruction hierarchy.

## References

- Cloudflare LoRA adapters: https://developers.cloudflare.com/workers-ai/features/fine-tunes/loras/
- Cloudflare AutoTrain tutorial: https://developers.cloudflare.com/workers-ai/guides/tutorials/fine-tune-models-with-autotrain/
- Gemma tuning overview: https://gemma.ai/tuning/
