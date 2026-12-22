# CHT-1 dataset v0.1

This is a small, human-reviewed starter set for evaluating and later fine-tuning CHT-1 behavior. It is not enough to train a useful model by itself.

## Rules
- Add only text you have permission to use.
- Prefer original examples written for CHT-1.
- Do not add private conversations, credentials, personal identifiers, or sensitive information.
- Keep examples balanced across Russian/English, coding, education, reasoning, creativity, and honesty about limitations.
- Review every example for factual accuracy and safety.
- Split train/validation/test by topic or source to reduce leakage.
- Never claim this dataset has trained the deployed model. It is preparation material only.

## Format
`cht1-seed.jsonl` uses one JSON object per line, each with a `messages` array in chat format.

## Next training stage
1. Grow a reviewed dataset to several thousand diverse examples.
2. Select a base model whose license explicitly permits the intended use.
3. Convert the dataset to the trainer's chat template.
4. Fine-tune LoRA/QLoRA adapters on suitable hardware or a managed training environment.
5. Compare the adapter against the unchanged base model using held-out tests.
6. Publish only after quality, safety, latency, and license checks.
7. Keep the cloud base-model fallback available until the new weights pass evaluation.
