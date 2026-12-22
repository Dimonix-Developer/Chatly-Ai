"""Interactive text generation from a trained CHT-1 Nano checkpoint."""
import argparse
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent / "nano"))
import torch
from model import CHT1Config, CHT1Nano

BOS, EOS = 256, 257


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkpoint", default="checkpoints/cht1-nano.pt")
    parser.add_argument("--max-new-tokens", type=int, default=180)
    args = parser.parse_args()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    checkpoint = torch.load(args.checkpoint, map_location=device, weights_only=False)
    config = CHT1Config(**checkpoint["config"])
    model = CHT1Nano(config).to(device)
    model.load_state_dict(checkpoint["model"])
    model.eval()
    print("CHT-1 Nano ready. Type /exit to quit.")
    while True:
        prompt = input("\nТы: ").strip()
        if prompt == "/exit":
            break
        text = f"\n<user>\n{prompt}\n<assistant>\n"
        tokens = torch.tensor([[BOS] + list(text.encode("utf-8"))], device=device)
        generated = model.generate(tokens, max_new_tokens=args.max_new_tokens)
        raw = bytes([v for v in generated[0].tolist() if 0 <= v < 256])
        answer = raw.decode("utf-8", errors="ignore")
        answer = answer.split("<assistant>")[-1].split("<user>")[0].strip()
        print("CHT-1:", answer)


if __name__ == "__main__":
    main()
