#!/usr/bin/env bash
# Build the docs site from origin/main and publish it to the directory the web server serves.
# Run by the "Deploy Docs" workflow on the self-hosted runner (labels: self-hosted, vps) as user phila;
# installed on the host as /opt/muonroi/deploy-docs.sh. Node is not installed on the host: the build runs in
# a node container. The previous build is kept as build.prev for a manual rollback.
set -Eeuo pipefail

REPO_URL="${REPO_URL:-https://github.com/muonroi/muonroi-docs.git}"
BRANCH="${BRANCH:-main}"
SRC_DIR="${SRC_DIR:-/opt/muonroi/muonroi-docs-src}"
SITE_DIR="${SITE_DIR:-/opt/muonroi/muonroi-docs}"     # served: $SITE_DIR/build
NPM_CACHE="${NPM_CACHE:-/opt/muonroi/muonroi-docs-npm-cache}"
NODE_IMAGE="${NODE_IMAGE:-node:22-bookworm}"
SITE_URL="${SITE_URL:-https://docs.muonroi.com/}"

log() { printf '%s [deploy-docs] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
trap 'log "ERROR: failed at line $LINENO (exit $?) running: $BASH_COMMAND"' ERR

mkdir -p "$NPM_CACHE"
if [ ! -d "$SRC_DIR/.git" ]; then
  log "cloning $REPO_URL into $SRC_DIR"
  git clone --quiet --branch "$BRANCH" "$REPO_URL" "$SRC_DIR"
fi
git -C "$SRC_DIR" fetch --quiet origin "$BRANCH"
git -C "$SRC_DIR" reset --quiet --hard "origin/$BRANCH"
git -C "$SRC_DIR" clean -fdxq -e node_modules
COMMIT="$(git -C "$SRC_DIR" rev-parse --short HEAD)"
log "building $COMMIT with $NODE_IMAGE"

# Run as the calling user so every file in the bind mounts stays owned by it.
docker run --rm \
  --user "$(id -u):$(id -g)" \
  -e HOME=/tmp -e npm_config_cache=/npm-cache -e CI=true \
  -v "$SRC_DIR:/src" -v "$NPM_CACHE:/npm-cache" -w /src \
  "$NODE_IMAGE" sh -c 'npm ci --no-audit --no-fund --loglevel=error && npm run build'

[ -s "$SRC_DIR/build/index.html" ] || { log "ERROR: build produced no index.html"; exit 1; }
printf '%s\n' "$COMMIT" > "$SRC_DIR/build/deployed-commit.txt"

# Swap in the new build: copy next to the live one, then two renames.
rm -rf "$SITE_DIR/build.new" "$SITE_DIR/build.prev"
cp -a "$SRC_DIR/build" "$SITE_DIR/build.new"
if [ -d "$SITE_DIR/build" ]; then mv "$SITE_DIR/build" "$SITE_DIR/build.prev"; fi
mv "$SITE_DIR/build.new" "$SITE_DIR/build"
log "published $COMMIT to $SITE_DIR/build (previous kept at $SITE_DIR/build.prev)"

served="$(curl -fsS --max-time 20 "${SITE_URL}deployed-commit.txt" 2>&1 || true)"
if [ "$served" = "$COMMIT" ]; then
  log "verified: $SITE_URL serves $COMMIT"
else
  log "WARNING: ${SITE_URL}deployed-commit.txt returned '$served' (expected $COMMIT); check the vhost or CDN cache"
fi
