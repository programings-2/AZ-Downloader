#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/../.."
PORT="${PORT:-12000}"
if [ ! -d .venv ]; then python3 -m venv .venv; fi
. .venv/bin/activate
pip install -q --upgrade pip
pip install -q -r server/requirements.txt
command -v ffmpeg >/dev/null 2>&1 || echo "warning: install ffmpeg or merged videos fail"
exec python3 server/api.py "$PORT"
