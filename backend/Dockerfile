# AutoDS backend image. Pinned base; runs as non-root.
FROM python:3.12.16-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --timeout 300 --retries 5 -r requirements.txt
RUN useradd --uid 10001 --create-home autods
RUN mkdir -p /app/docs /app/whmcs-module /app/database/.secrets /lab
COPY . .
USER autods
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 --start-period=20s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health', timeout=3)"
# Default command only: docker-compose.yml (lab) and
# docker-compose.production.yml both override `command`, so this is the
# fallback for a bare `docker run` of the image.
CMD ["daphne", "-b", "0.0.0.0", "-p", "8000", "autods_project.asgi:application"]
