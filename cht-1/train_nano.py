"""Train CHT-1 Nano from random initialization on CHT-1 JSONL examples."""
import argparse
import json
import random
import sys
from pathlib import Path

# Resolve the original CHT-1 Nano architecture module from cht-1/nano.
ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "nano"))

import torch
from torch.utils.data import Dataset, DataLoader
from model import CHT1Config, CHT1Nano

BOS, EOS, PAD = 256, 257, 258


def encode(text):
    return [BOS] + list(text.encode("utf-8")) + [EOS]


class ChatDataset(Dataset):
    def __init__(self, path, context):
        rows = []
        for line in Path(path).read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            item = json.loads(line)
            parts = []
            for message in item["messages"]:
                role = message["role"]
                parts.append(f"\n<{role}>\n{message['content']}")
            ids = encode("".join(parts))
            if len(ids) >= 3:
                rows.append(ids[:context + 1])
        if not rows:
            raise ValueError("No usable training examples found")
        self.rows = rows
        self.context = context

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, index):
        ids = self.rows[index]
        x = ids[:-1]
        y = ids[1:]
        x = x[:self.context]
        y = y[:self.context]
        pad = self.context - len(x)
        x += [PAD] * pad
        y += [-100] * pad
        return torch.tensor(x), torch.tensor(y)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", default="training/cht1-seed.jsonl")
    parser.add_argument("--out", default="checkpoints/cht1-nano.pt")
    parser.add_argument("--steps", type=int, default=1200)
    parser.add_argument("--batch-size", type=int, default=8)
    parser.add_argument("--lr", type=float, default=3e-4)
    args = parser.parse_args()

    random.seed(42)
    torch.manual_seed(42)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    config = CHT1Config()
    dataset = ChatDataset(args.data, config.context_size)
    loader = DataLoader(dataset, batch_size=args.batch_size, shuffle=True)
    model = CHT1Nano(config).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.1)
    model.train()
    step = 0
    while step < args.steps:
        for x, y in loader:
            x, y = x.to(device), y.to(device)
            _, loss = model(x, y)
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
            step += 1
            if step == 1 or step % 100 == 0:
                print(f"step={step}/{args.steps} loss={loss.item():.4f}")
            if step >= args.steps:
                break

    output = Path(args.out)
    output.parent.mkdir(parents=True, exist_ok=True)
    torch.save({"config": config.__dict__, "model": model.state_dict(), "steps": step}, output)
    print(f"Saved random-init CHT-1 Nano checkpoint: {output}")


if __name__ == "__main__":
    main()
