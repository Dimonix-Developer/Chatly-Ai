"""Standalone OpenAI-compatible HTTP API for the original CHT-1 Nano model.

Set CHT1_CHECKPOINT to a trained checkpoint before starting. The server never
silently falls back to a third-party model.
"""
import os
import time
import uuid
from pathlib import Path
from typing import Any

import torch
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parents[1]
CHECKPOINT = Path(os.getenv("CHT1_CHECKPOINT", str(ROOT / "checkpoints/cht1-nano.pt")))
API_KEY = os.getenv("CHT1_API_KEY", "")
MODEL_ID = "cht-1-nano"
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
torch.set_num_threads(max(1, int(os.getenv("CHT1_THREADS", "2"))))

import sys
sys.path.insert(0, str(ROOT / "nano"))
from model import CHT1Config, CHT1Nano  # noqa: E402

app = FastAPI(title="Chatly CHT-1 API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CHT1_ALLOWED_ORIGINS", "https://dimonix-developer.github.io").split(","),
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
)

model = None
model_error = "Checkpoint not found"


def load_model():
    global model, model_error
    if not CHECKPOINT.is_file():
        model_error = f"Checkpoint missing: {CHECKPOINT.name}"
        return
    try:
        state = torch.load(CHECKPOINT, map_location="cpu", weights_only=False)
        config = CHT1Config(**state.get("config", {}))
        instance = CHT1Nano(config)
        instance.load_state_dict(state["model"])
        instance.to(DEVICE).eval()
        model = instance
        model_error = ""
    except Exception as exc:
        model = None
        model_error = f"Could not load checkpoint: {type(exc).__name__}: {exc}"


@app.on_event("startup")
def startup():
    load_model()


def check_auth(authorization: str | None):
    if not API_KEY:
        raise HTTPException(status_code=503, detail="Server API key is not configured")
    supplied = (authorization or "").removeprefix("Bearer ").strip()
    if supplied != API_KEY:
        raise HTTPException(status_code=401, detail="Invalid or missing API key")


class Message(BaseModel):
    role: str = Field(pattern="^(system|user|assistant)$")
    content: str


class CompletionRequest(BaseModel):
    model: str = MODEL_ID
    messages: list[Message]
    temperature: float = Field(default=0.7, ge=0.0, le=2.0)
    max_tokens: int = Field(default=96, ge=1, le=256)


@app.get("/")
def root():
    return {"name": "Chatly CHT-1 API", "status": "online", "docs": "/docs"}


@app.get("/health")
def health():
    return {
        "status": "ok" if model is not None else "model_unavailable",
        "model": MODEL_ID,
        "device": DEVICE,
        "checkpoint_loaded": model is not None,
        "detail": model_error or None,
    }


@app.get("/v1/models")
def list_models(authorization: str | None = Header(default=None)):
    check_auth(authorization)
    return {"object": "list", "data": [{"id": MODEL_ID, "object": "model", "owned_by": "chatly"}]}


@app.post("/v1/chat/completions")
def chat_completions(request: CompletionRequest, authorization: str | None = Header(default=None)):
    check_auth(authorization)
    if request.model != MODEL_ID:
        raise HTTPException(status_code=404, detail=f"Unknown model: {request.model}")
    if model is None:
        raise HTTPException(status_code=503, detail=f"CHT-1 weights are not installed. {model_error}")

    prompt = "".join(f"\n<{m.role}>\n{m.content}" for m in request.messages) + "\n<assistant>\n"
    token_ids = [256] + list(prompt.encode("utf-8"))
    token_ids = token_ids[-(model.config.context_size - 1):]
    input_ids = torch.tensor([token_ids], dtype=torch.long, device=DEVICE)
    started = time.time()
    try:
        with torch.inference_mode():
            output = model.generate(
                input_ids,
                max_new_tokens=request.max_tokens,
                temperature=max(request.temperature, 0.05),
                top_k=40,
            )[0].tolist()
        generated = output[len(token_ids):]
        raw = bytes(t for t in generated if 0 <= t <= 255)
        answer = raw.decode("utf-8", errors="replace").strip()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Inference failed: {type(exc).__name__}: {exc}")
    return {
        "id": "chatcmpl-" + uuid.uuid4().hex,
        "object": "chat.completion",
        "created": int(time.time()),
        "model": MODEL_ID,
        "choices": [{"index": 0, "message": {"role": "assistant", "content": answer}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": len(token_ids), "completion_tokens": len(generated), "total_tokens": len(token_ids) + len(generated)},
        "x_chatly_latency_seconds": round(time.time() - started, 3),
    }
