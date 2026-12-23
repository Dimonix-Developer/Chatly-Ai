"""CHT-1 Nano: original decoder-only Transformer."""
from dataclasses import dataclass
import torch
from torch import nn
from torch.nn import functional as F


@dataclass
class CHT1Config:
    vocab_size: int = 259
    context_size: int = 256
    width: int = 128
    layers: int = 4
    heads: int = 4
    dropout: float = 0.1


class CausalSelfAttention(nn.Module):
    def __init__(self, config: CHT1Config):
        super().__init__()
        assert config.width % config.heads == 0
        self.heads = config.heads
        self.head_dim = config.width // config.heads
        self.qkv = nn.Linear(config.width, 3 * config.width, bias=False)
        self.proj = nn.Linear(config.width, config.width, bias=False)
        self.dropout = nn.Dropout(config.dropout)
        mask = torch.tril(torch.ones(config.context_size, config.context_size))
        self.register_buffer("causal_mask", mask.view(1, 1, config.context_size, config.context_size), persistent=False)

    def forward(self, x):
        batch, length, width = x.shape
        q, k, v = self.qkv(x).chunk(3, dim=-1)

        def split_heads(t):
            return t.view(batch, length, self.heads, self.head_dim).transpose(1, 2)

        q, k, v = map(split_heads, (q, k, v))
        # Keep a dynamic fallback so resized context windows are supported.
        if length <= self.causal_mask.size(-1):
            mask = self.causal_mask[:, :, :length, :length]
        else:
            mask = torch.tril(torch.ones(length, length, device=x.device, dtype=x.dtype))[None, None]
        scores = (q @ k.transpose(-2, -1)) * (self.head_dim ** -0.5)
        scores = scores.masked_fill(mask == 0, float("-inf"))
        weights = self.dropout(F.softmax(scores, dim=-1))
        out = weights @ v
        out = out.transpose(1, 2).contiguous().view(batch, length, width)
        return self.dropout(self.proj(out))


class FeedForward(nn.Module):
    def __init__(self, config):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(config.width, 4 * config.width),
            nn.GELU(),
            nn.Linear(4 * config.width, config.width),
            nn.Dropout(config.dropout),
        )

    def forward(self, x):
        return self.net(x)


class TransformerBlock(nn.Module):
    def __init__(self, config):
        super().__init__()
        self.norm1 = nn.LayerNorm(config.width)
        self.attn = CausalSelfAttention(config)
        self.norm2 = nn.LayerNorm(config.width)
        self.ff = FeedForward(config)

    def forward(self, x):
        x = x + self.attn(self.norm1(x))
        return x + self.ff(self.norm2(x))


class CHT1Nano(nn.Module):
    def __init__(self, config: CHT1Config):
        super().__init__()
        self.config = config
        self.token_embedding = nn.Embedding(config.vocab_size, config.width)
        self.position_embedding = nn.Embedding(config.context_size, config.width)
        self.blocks = nn.Sequential(*[TransformerBlock(config) for _ in range(config.layers)])
        self.final_norm = nn.LayerNorm(config.width)
        self.lm_head = nn.Linear(config.width, config.vocab_size, bias=False)
        self.lm_head.weight = self.token_embedding.weight
        self.apply(self._init_weights)

    @staticmethod
    def _init_weights(module):
        if isinstance(module, nn.Linear):
            nn.init.normal_(module.weight, mean=0.0, std=0.02)
            if module.bias is not None:
                nn.init.zeros_(module.bias)
        elif isinstance(module, nn.Embedding):
            nn.init.normal_(module.weight, mean=0.0, std=0.02)

    def forward(self, tokens, targets=None):
        batch, length = tokens.shape
        if length > self.config.context_size:
            raise ValueError(f"Sequence length {length} exceeds context_size {self.config.context_size}")
        positions = torch.arange(length, device=tokens.device)
        x = self.token_embedding(tokens) + self.position_embedding(positions)[None, :, :]
        x = self.final_norm(self.blocks(x))
        logits = self.lm_head(x)
        loss = None
        if targets is not None:
            loss = F.cross_entropy(logits.reshape(-1, logits.size(-1)), targets.reshape(-1), ignore_index=-100)
        return logits, loss

    @torch.no_grad()
    def generate(self, tokens, max_new_tokens=160, temperature=0.8, top_k=40):
        self.eval()
        for _ in range(max_new_tokens):
            window = tokens[:, -self.config.context_size:]
            logits, _ = self(window)
            logits = logits[:, -1, :] / max(temperature, 1e-5)
            if top_k:
                values, _ = torch.topk(logits, min(top_k, logits.size(-1)))
                logits[logits < values[:, [-1]]] = -float("inf")
            probs = F.softmax(logits, dim=-1)
            next_token = torch.multinomial(probs, num_samples=1)
            tokens = torch.cat((tokens, next_token), dim=1)
            if next_token.item() == 257:
                break
        return tokens


def resize_checkpoint_context(checkpoint, new_context_size):
    """Expand learned absolute positions by interpolation; fine-tuning is still required."""
    old_config = dict(checkpoint["config"])
    old_size = int(old_config["context_size"])
    if new_context_size < old_size:
        raise ValueError("New context size must be >= the checkpoint context size")
    state = dict(checkpoint["model"])
    old_positions = state["position_embedding.weight"]
    if old_size != new_context_size:
        expanded = F.interpolate(
            old_positions.T.unsqueeze(0),
            size=new_context_size,
            mode="linear",
            align_corners=True,
        ).squeeze(0).T.contiguous()
        state["position_embedding.weight"] = expanded
    old_config["context_size"] = int(new_context_size)
    return {"config": old_config, "model": state, "steps": int(checkpoint.get("steps", 0))}
