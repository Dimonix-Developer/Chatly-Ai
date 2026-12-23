"""Export CHT-1 checkpoint tensors to a compact little-endian float32 binary."""
import argparse, json, sys
from pathlib import Path
import torch

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "nano"))
from model import resize_checkpoint_context


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--checkpoint",required=True)
    p.add_argument("--out-dir",default="browser")
    p.add_argument("--context-size",type=int,default=4096)
    a=p.parse_args()
    ckpt=torch.load(a.checkpoint,map_location="cpu",weights_only=False)
    ckpt=resize_checkpoint_context(ckpt,a.context_size)
    out=Path(a.out_dir);out.mkdir(parents=True,exist_ok=True)
    tensors={};offset=0
    with (out/"model.bin").open("wb") as f:
        for name,value in ckpt["model"].items():
            if name.endswith(".causal_mask"): continue
            arr=value.detach().cpu().contiguous().to(torch.float32)
            raw=arr.numpy().astype("<f4",copy=False).tobytes()
            f.write(raw)
            tensors[name]={"shape":list(arr.shape),"offset":offset,"length":arr.numel()}
            offset+=arr.numel()
    manifest={"format":"cht1-f32-v1","config":ckpt["config"],"steps":ckpt.get("steps",0),"bytes":offset*4,"tensors":tensors}
    (out/"model-manifest.json").write_text(json.dumps(manifest,separators=(",",":")),encoding="utf-8")
    print(f"Exported context={a.context_size}, steps={manifest['steps']}, bytes={manifest['bytes']}")
if __name__=="__main__": main()
