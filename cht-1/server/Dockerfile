FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY cht-1/nano /app/cht-1/nano
COPY cht-1/server /app/cht-1/server
RUN mkdir -p /app/cht-1/checkpoints \
 && python -c "import urllib.request; urllib.request.urlretrieve('https://github.com/Dimonix-Developer/Chatly-Ai/releases/download/cht1-nano-v1/cht1-nano.pt', '/app/cht-1/checkpoints/cht1-nano.pt')" \
 && test "$(stat -c%s /app/cht-1/checkpoints/cht1-nano.pt)" -gt 1000000 \
 && pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch \
 && pip install --no-cache-dir -r /app/cht-1/server/requirements.txt
ENV CHT1_CHECKPOINT=/app/cht-1/checkpoints/cht1-nano.pt
EXPOSE 8000
CMD ["sh", "-c", "uvicorn server:app --app-dir /app/cht-1/server --host 0.0.0.0 --port ${PORT:-8000}"]
