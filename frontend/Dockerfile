# AutoDS frontend — production image (multi-stage).
#
# Stage 1 builds the React/Vite SPA with VITE_BASE=/ (production serves
# from the domain root; /AutoDS/ is the GitHub Pages DEMO value only —
# see frontend/vite.config.ts). VITE_DEMO_MODE must NOT be set here.
#
# NEVER run `npm run build` in this Dockerfile: its postbuild hook runs
# scripts/build-whmcs-zip.py, which rebuilds the WHMCS ZIP — a rebuild
# that is BLOCKED by standing instruction and must never run in any form.
# The build below runs the same two commands directly instead, so the
# postbuild hook never fires.
#
# Stage 2 serves the built static files with nginx. The production vhost
# (installation/docker/nginx/autods.conf.template, rendered to
# /opt/autods/nginx/autods.conf) is mounted over
# /etc/nginx/conf.d/default.conf at runtime by docker-compose.production.yml.

FROM node:20.20.2-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG VITE_BASE=/
# Production must NOT serve the canned demo data: api.ts uses the mock
# backend unless VITE_USE_MOCK is exactly 'false' at build time, and
# the Docker build never set it — so a fresh Docker install showed 6
# demo services / 1024 GiB quota from mockData.ts instead of the real
# (empty) API. The gh-pages demo build leaves this unset on purpose
# (mock ON there); only the Docker production build sets it false.
ARG VITE_USE_MOCK=false
RUN npx tsc -b && npx vite build

FROM nginx:1.27.5-alpine
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80 443
CMD ["nginx", "-g", "daemon off;"]
