FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1
WORKDIR /app

# Build context is the repository root.
COPY cht-1/nano /app/cht-1/nano
COPY cht-1/server /app/cht-1/server

RUN mkdir -p /app/cht-1/checkpoints \
 && python -m pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch \
 && python -m pip install --no-cache-dir -r /app/cht-1/server/requirements.txt

ENV CHT1_CHECKPOINT=/app/cht-1/checkpoints/cht1-nano.pt
VOLUME ["/app/cht-1/checkpoints"]
EXPOSE 8000
CMD ["sh", "-c", "uvicorn server:app --app-dir /app/cht-1/server --host :: --port ${PORT:-8000}"]
