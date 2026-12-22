FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY cht-1/nano /app/cht-1/nano
COPY cht-1/server /app/cht-1/server
COPY cht-1/checkpoints /app/cht-1/checkpoints
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch \
 && pip install --no-cache-dir -r /app/cht-1/server/requirements.txt
ENV CHT1_CHECKPOINT=/app/cht-1/checkpoints/cht1-nano.pt
EXPOSE 8000
CMD ["uvicorn", "server:app", "--app-dir", "/app/cht-1/server", "--host", "0.0.0.0", "--port", "8000"]
