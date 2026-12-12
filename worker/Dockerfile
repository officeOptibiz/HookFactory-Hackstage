# Worker Hook Factory pe Linux (Railway). Build din rădăcina repo-ului: docker build -f worker/Dockerfile .
# Pe CPU: transcrierea și AI-ul merg prin OpenAI,
# randarea folosește libx264 (pe Mac: h264_videotoolbox).
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    VIDEO_ENCODER=libx264 TRANSCRIBE_PROVIDER=openai NUMBA_CACHE_DIR=/tmp/numba

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg libsndfile1 \
 && rm -rf /var/lib/apt/lists/*

# Contextul de build e rădăcina repo-ului (worker-ul citește schemele din contracts/).
WORKDIR /app/worker
COPY worker/requirements.txt .
RUN pip install -r requirements.txt

COPY contracts/ /app/contracts/
COPY worker/ /app/worker/

# Railway setează PORT; 0.0.0.0 pentru proxy-ul public (IPv4)
EXPOSE 8000
CMD ["sh", "-c", "uvicorn server:app --host 0.0.0.0 --port ${PORT:-8000}"]
