FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY nano /app/cht-1/nano
COPY server /app/cht-1/server
RUN mkdir -p /app/cht-1/checkpoints \
 && python -c "import urllib.request; urllib.request.urlretrieve('https://sdmntprdenmarkeast.oaiusercontent.com/files/00000000-bb8c-8210-84a2-c69b33dcd23e/raw?se=2026-12-22T19%3A10%3A35Z&sp=r&sv=2026-06-06&sr=b&scid=7756c741-710d-53ea-90c2-17e35d63344f&skoid=9b41a688-1b44-4731-856e-b0efcf3660ed&sktid=a48cca56-e6da-484e-a814-9c849652bcb3&skt=2026-12-22T05%3A31%3A24Z&ske=2026-12-23T05%3A31%3A24Z&sks=b&skv=2026-06-06&sig=Hi1/BaarWsfz7pCvV8nsP3a47CKm/qoYkxtti0UoPjo%3D', '/app/cht-1/checkpoints/cht1-nano.pt')" \
 && test "$(stat -c%s /app/cht-1/checkpoints/cht1-nano.pt)" -gt 1000000 \
 && pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch \
 && pip install --no-cache-dir -r /app/cht-1/server/requirements.txt
ENV CHT1_CHECKPOINT=/app/cht-1/checkpoints/cht1-nano.pt
EXPOSE 8000
CMD ["sh", "-c", "uvicorn server:app --app-dir /app/cht-1/server --host 0.0.0.0 --port ${PORT:-8000}"]
