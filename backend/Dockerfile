# AutoDS backend image. Pinned base; runs as non-root.
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --timeout 300 --retries 5 -r requirements.txt
RUN useradd --uid 10001 --create-home autods
RUN mkdir -p /app/docs /app/whmcs-module /app/database/.secrets /lab
COPY . .
USER autods
