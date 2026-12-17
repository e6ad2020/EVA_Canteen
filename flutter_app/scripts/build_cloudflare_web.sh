#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${APP_DIR}"

export PUB_CACHE="${PUB_CACHE:-${HOME}/.pub-cache}"
export FLUTTER_SUPPRESS_ANALYTICS=true

if ! command -v flutter >/dev/null 2>&1; then
  FLUTTER_DIR="${FLUTTER_SDK_DIR:-${HOME}/.flutter-sdk}"
  if [ ! -x "${FLUTTER_DIR}/bin/flutter" ]; then
    echo "Installing Flutter (stable) into ${FLUTTER_DIR}..."
    rm -rf "${FLUTTER_DIR}"
    git clone --depth 1 --branch stable https://github.com/flutter/flutter.git "${FLUTTER_DIR}"
  fi
  git config --global --add safe.directory "${FLUTTER_DIR}" || true
  export PATH="${FLUTTER_DIR}/bin:${PATH}"
fi

flutter --version
flutter config --enable-web
flutter pub get
flutter build web --wasm --no-web-resources-cdn --release

# Safeguard: ensure Cloudflare _headers file is always present in build/web
if [ -f "web/_headers" ] && [ ! -f "build/web/_headers" ]; then
  cp "web/_headers" "build/web/_headers"
fi

for required in build/web/index.html build/web/main.dart.wasm build/web/_headers; do
  if [ ! -f "${required}" ]; then
    echo "ERROR: Expected build artifact missing: ${required}" >&2
    exit 1
  fi
done

echo "Flutter Web (Wasm) build ready in ${APP_DIR}/build/web"
ls -lh build/web/_headers build/web/index.html build/web/main.dart.wasm
