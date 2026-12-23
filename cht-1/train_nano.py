"""Train or continue training CHT-1 Nano."""
import argparse
import json
import random
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent / "nano"))
import torch
from torch.utils.data import Dataset, DataLoader
from model import CHT1Config, CHT1Nano, resize_checkpoint_context

BOS, EOS, PAD = 256, 257, 258


def encode(text):
    return [BOS] + list(text.encode("utf-8")) + [EOS]


class ChatDataset(Dataset):
    def __init__(self, path, context):
        stream = []
        for line in Path(path).read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            item = json.loads(line)
            for message in item["messages"]:
                role = message["role"]
                stream.extend(list(f"\n<{role}>\n{message['content']}".encode("utf-8")))
            stream.append(EOS)
        if not stream:
            raise ValueError("No usable training examples found")
        ids = [BOS] + stream
        self.rows = []
        for start in range(0, len(ids) - 1, context):
            chunk = ids[start:start + context + 1]
            if len(chunk) >= 2:
                self.rows.append(chunk)

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, index):
        ids = self.rows[index]
        x, y = ids[:-1], ids[1:]
        pad = self.context - len(x) if hasattr(self, "context") else 0
        if pad > 0:
            x += [PAD] * pad
            y += [-100] * pad
        return torch.tensor(x), torch.tensor(y)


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
    random.seed(42)
    torch.manual_seed(42)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    torch.set_num_threads(min(4, torch.get_num_threads()))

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
    dataset.context = config.context_size
    loader = DataLoader(dataset, batch_size=args.batch_size, shuffle=True)
    model = model.to(device)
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
            if step == 1 or step % 25 == 0:
                print(f"step={step}/{args.steps} loss={loss.item():.4f}")
            if step >= args.steps:
                break

    output = Path(args.out)
    output.parent.mkdir(parents=True, exist_ok=True)
    torch.save({"config": config.__dict__, "model": model.state_dict(), "steps": step + (checkpoint.get("steps", 0) if args.resume else 0)}, output)
    print(f"Saved CHT-1 Nano checkpoint: {output}")


if __name__ == "__main__":
    main()
