# CHT-1 training experiments

This folder prepares original training examples and experiments for **CHT-1**, the Chatly assistant.

## Current plan

- **Default Chatly model:** keep the existing Gemma 4 26B route until a trained adapter is available and passes evaluation.
- **First adapter experiment:** Mistral 7B Instruct v0.2. Cloudflare documents both its AutoTrain training workflow and the matching LoRA inference target. See [training/mistral](./mistral/README.md).
- **Gemma experiment:** paused for now. The deployed Gemma 4 26B checkpoint has no documented LoRA inference target in the current Cloudflare guide.

## Dataset

- `cht1_seed.csv` contains 30 original Russian starter examples in a generic Human/Assistant format.
- `mistral/train.csv` contains the same examples converted to the Mistral `[INST]` instruction format.
- `validate_dataset.py` checks the generic starter CSV.
- `mistral/prepare_mistral_dataset.py` regenerates the Mistral-formatted CSV.

Thirty examples are only a pipeline smoke test. They are not enough to claim a useful universal assistant. Expand the dataset with diverse, carefully reviewed, original examples before a serious training run. Do not include private conversations, credentials, personal data, or copyrighted material.

## Training status

**No model weights have been trained yet.** The repository currently contains training data and preparation tools only. A successful training run must produce both `adapter_model.safetensors` and `adapter_config.json`; these files must be validated before any deployment.

Cloudflare's official AutoTrain workflow uses a GPU runtime and notes that it can cost money. Do not start a paid runtime or add payment details without a parent/guardian's permission. The old PC is not a suitable machine for training a 7B model.

## Evaluation before deployment

Compare the trained adapter with the current Gemma 4 model on the same held-out Russian prompts. Check factual accuracy, Russian fluency, coding, instruction following, and safety. Keep Gemma 4 as the rollback/default unless Mistral passes the checks.

## References

- [Cloudflare LoRA adapters](https://developers.cloudflare.com/workers-ai/features/fine-tunes/loras/)
- [Cloudflare AutoTrain tutorial](https://developers.cloudflare.com/workers-ai/guides/tutorials/fine-tune-models-with-autotrain/)
- [Cloudflare model catalog](https://developers.cloudflare.com/workers-ai/models/)
