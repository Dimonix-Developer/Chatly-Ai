"""Train or continue training CHT-1 Nano on assistant responses only."""
import argparse
import json
import random
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "nano"))
import torch
from torch.utils.data import Dataset, DataLoader
from model import CHT1Config, CHT1Nano, resize_checkpoint_context

BOS, EOS, PAD = 256, 257, 258


class ChatDataset(Dataset):
    """Assistant-only next-token dataset with one typo-augmented user variant."""
    def __init__(self, path, context, stride=None):
        self.context = context
        self.stride = stride or max(32, context // 2)
        self.rows = []
        self.supervised_tokens = 0
        self.conversations = 0

        for line_no, line in enumerate(Path(path).read_text(encoding="utf-8").splitlines(), 1):
            if not line.strip():
                continue
            item = json.loads(line)
            messages = item.get("messages")
            if not isinstance(messages, list) or not messages:
                raise ValueError(f"Line {line_no}: expected a non-empty messages array")
            for message in messages:
                if message.get("role") not in ("system", "user", "assistant") or not isinstance(message.get("content"), str):
                    raise ValueError(f"Line {line_no}: invalid role/content in message")

            # Train on the clean prompt and one realistic typo version. The answer
            # stays identical; only user text is perturbed.
            variants = [messages]
            noisy = [dict(message) for message in messages]
            changed = False
            for message in noisy:
                if message["role"] != "user":
                    continue
                source = message["content"]
                if re.search(r"дела", source, flags=re.IGNORECASE):
                    message["content"] = re.sub(r"дела", lambda m: "щела" if m.group(0).islower() else "Щела", source, count=1, flags=re.IGNORECASE)
                    changed = True
                else:
                    match = re.search(r"[А-Яа-яЁё]{5,}", source)
                    if match:
                        word = match.group(0)
                        cut = max(1, len(word) // 2)
                        message["content"] = source[:match.start()] + word[:cut] + word[cut + 1:] + source[match.end():]
                        changed = True
                if changed:
                    break
            if changed:
                variants.append(noisy)

            for conversation in variants:
                ids = [BOS]
                learn = [False]
                for message in conversation:
                    role, text = message["role"], message["content"]
                    prefix = f"\\n<{role}>\\n".encode("utf-8")
                    ids.extend(prefix)
                    learn.extend([False] * len(prefix))
                    encoded = list(text.encode("utf-8"))
                    ids.extend(encoded)
                    learn.extend([role == "assistant"] * len(encoded))
                    if role == "assistant":
                        ids.append(EOS)
                        learn.append(True)

                if not any(learn):
                    continue
                last_start = max(0, len(ids) - 2)
                starts = list(range(0, last_start + 1, self.stride))
                if starts[-1] != last_start:
                    starts.append(last_start)
                for start in starts:
                    chunk_ids = ids[start:start + context + 1]
                    chunk_mask = learn[start:start + context + 1]
                    if len(chunk_ids) < 2:
                        continue
                    x = chunk_ids[:-1]
                    y = [token if chunk_mask[i + 1] else -100 for i, token in enumerate(chunk_ids[:-1])]
                    if not any(token != -100 for token in y):
                        continue
                    self.supervised_tokens += sum(token != -100 for token in y)
                    pad = context - len(x)
                    if pad > 0:
                        x += [PAD] * pad
                        y += [-100] * pad
                    self.rows.append((x, y))
                self.conversations += 1

        if not self.rows:
            raise ValueError("No assistant response tokens found in training data")

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, index):
        x, y = self.rows[index]
        return torch.tensor(x, dtype=torch.long), torch.tensor(y, dtype=torch.long)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", default="training/cht1-seed.jsonl")
    parser.add_argument("--out", default="checkpoints/cht1-nano.pt")
    parser.add_argument("--resume", default="")
    parser.add_argument("--context-size", type=int, default=256)
    parser.add_argument("--steps", type=int, default=1200)
    parser.add_argument("--batch-size", type=int, default=2)
    parser.add_argument("--lr", type=float, default=1e-4)
    args = parser.parse_args()

    if args.context_size < 256 or args.context_size > 8192:
        raise ValueError("--context-size must be between 256 and 8192")
    if args.steps < 1 or args.batch_size < 1:
        raise ValueError("--steps and --batch-size must be positive")

    random.seed(42)
    torch.manual_seed(42)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    torch.set_num_threads(min(4, torch.get_num_threads()))

    checkpoint = None
    if args.resume:
        checkpoint = torch.load(args.resume, map_location="cpu", weights_only=False)
        checkpoint = resize_checkpoint_context(checkpoint, args.context_size)
        config = CHT1Config(**checkpoint["config"])
        model = CHT1Nano(config)
        model.load_state_dict(checkpoint["model"])
        print(f"Resumed checkpoint at {checkpoint['steps']} steps; context={args.context_size}")
    else:
        config = CHT1Config(context_size=args.context_size)
        model = CHT1Nano(config)

    dataset = ChatDataset(args.data, config.context_size)
    loader = DataLoader(dataset, batch_size=args.batch_size, shuffle=True)
    print(
        f"Training windows: {len(dataset)} (clean + typo variants from {dataset.conversations} conversations); "
        f"assistant target bytes: {dataset.supervised_tokens}; device={device}"
    )

    model = model.to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.01)
    model.train()
    step = 0
    while step < args.steps:
        for x, y in loader:
            x, y = x.to(device), y.to(device)
            _, loss = model(x, y)
            if not torch.isfinite(loss):
                raise RuntimeError(f"Non-finite training loss at step {step + 1}")
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
            step += 1
            if step == 1 or step % 25 == 0:
                print(f"step={step}/{args.steps} loss={loss.item():.4f}")
            if step >= args.steps:
                break

    output = Path(args.out)
    output.parent.mkdir(parents=True, exist_ok=True)
    total_steps = step + (checkpoint.get("steps", 0) if checkpoint else 0)
    torch.save({"config": config.__dict__, "model": model.state_dict(), "steps": total_steps}, output)
    print(f"Saved CHT-1 Nano checkpoint: {output}")


if __name__ == "__main__":
    main()
