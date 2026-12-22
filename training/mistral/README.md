# CHT-1 on Mistral 7B — LoRA experiment

## Why Mistral for this experiment?

The currently deployed CHT-1 base is Gemma 4 26B, but Cloudflare does not document a LoRA inference target for that checkpoint. Cloudflare's current LoRA guide explicitly demonstrates the Mistral 7B Instruct v0.2 LoRA target:

- Training base: `mistralai/Mistral-7B-Instruct-v0.2`
- Cloudflare inference target: `@cf/mistral/mistral-7b-instruct-v0.2-lora`
- Adapter architecture: `mistral`
- LoRA rank: `8`
- Quantization during training: `none`
- Required output files: `adapter_config.json` and `adapter_model.safetensors`

This is the most clearly documented end-to-end route found for custom LoRA training and serving in the current Cloudflare documentation. It is **not the strongest base model in Chatly's catalog**: Gemma 4 26B and Qwen 3.8 27B are larger and described as more capable. They are not confirmed as LoRA-compatible serving targets in the docs, so they should not be used for this adapter experiment.

## Dataset preparation

Run:

```bash
python prepare_mistral_dataset.py
```

The script reads `../cht1_seed.csv`, checks each example, converts it to the Mistral instruction format `<s>[INST] user [/INST] assistant</s>`, and writes `train.csv` with the single required `text` column.

The current seed has only 30 examples. This is enough to check formatting and a training pipeline, **not enough for a useful universal assistant**. Expand it with diverse, original, reviewed examples before training. Keep private conversations, credentials, personal information, and copyrighted material out of the dataset.

## Training

Cloudflare's AutoTrain tutorial uses a Google Colab A100 runtime and notes that GPU time costs money. Do not start a paid runtime or add payment details without a parent/guardian's permission. The old PC is not a suitable place to train this 7B model.

Official workflow:
1. Open Cloudflare's AutoTrain tutorial.
2. Select `mistralai/Mistral-7B-Instruct-v0.2`.
3. Upload this folder's generated `train.csv`.
4. Set `quantization = "none"` and `lora-r = 8`.
5. Run training only with an approved GPU runtime.
6. Download `adapter_model.safetensors` and `adapter_config.json`.
7. Add `"model_type": "mistral"` to the adapter config.
8. Validate both files and their size/rank before uploading them to Cloudflare.

## Deployment

Cloudflare's LoRA guide shows the inference target `@cf/mistral/mistral-7b-instruct-v0.2-lora` and passing the fine-tune ID in the `lora` field. The Chatly Worker must be updated only after the adapter exists and has passed a test. Keep current Gemma 4 CHT-1 as rollback; do not silently replace it with Mistral.

## Quality gate

Before making this the default CHT-1, compare the fine-tuned Mistral adapter and current Gemma 4 on the same held-out Russian prompts for factual accuracy, Russian fluency, coding, instruction following, and refusal behavior. If the fine-tune makes answers worse, keep Gemma 4 as the default and treat Mistral as an experiment.

## Official references

- LoRA inference: https://developers.cloudflare.com/workers-ai/features/fine-tunes/loras/
- AutoTrain tutorial: https://developers.cloudflare.com/workers-ai/guides/tutorials/fine-tune-models-with-autotrain/
- Current model catalog: https://developers.cloudflare.com/workers-ai/models/
