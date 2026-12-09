#!/usr/bin/env bash
set -euo pipefail
# Background removal helper using rembg (repo #19: danielgatis/rembg)
# Usage: ./scripts/rembg-remove-bg.sh input.png output.png
# Install: python3 -m pip install "rembg[cpu]"  (or rembg[gpu])

if ! command -v rembg >/dev/null 2>&1; then
  echo "rembg no está instalado. Instala con: python3 -m pip install \"rembg[cpu]\"" >&2
  exit 1
fi

if [ "$#" -lt 2 ]; then
  echo "Uso: $0 <input> <output>" >&2
  exit 1
fi

rembg i "$1" "$2"
echo "OK: $2"
