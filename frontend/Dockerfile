# AutoDS frontend — production image (multi-stage).
#
# Stage 1 builds the React/Vite SPA with VITE_BASE=/ (production serves
# from the domain root; /AutoDS/ is the GitHub Pages preview value only —
# see frontend/vite.config.ts). VITE_CANNED_DATA must be 'false' here.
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
# Production must serve the real API: api.ts uses the canned data
# unless VITE_CANNED_DATA is exactly 'false' at build time, and the
# Docker build never set it — so a fresh Docker install showed 6 canned
# services / 1024 GiB quota from cannedData.ts instead of the real
# (empty) API. The gh-pages preview build leaves this unset on purpose
# (canned data ON there); only the Docker production build sets it false.
ARG VITE_CANNED_DATA=false
RUN npx tsc -b && npx vite build

FROM nginx:1.27.5-alpine
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80 443
CMD ["nginx", "-g", "daemon off;"]
