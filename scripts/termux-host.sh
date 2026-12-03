#!/usr/bin/env bash
# Phone-only BandPulse host for Android/Termux.
#
#   bash scripts/termux-host.sh
#
# Installs the JS dependencies, builds the app and starts the same relay used by
# `npm run lan`, so bandmates can join over the phone's hotspot with no laptop.
set -euo pipefail

cd "$(dirname "$0")/.."

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. In Termux run:"
  echo "  pkg update && pkg install -y nodejs-lts"
  exit 1
fi

if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
fi

echo "Installing dependencies…"
npm install

echo "Starting the BandPulse host (builds if needed)…"
exec npm run host -- --build
