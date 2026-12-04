#!/bin/zsh
set -eu
cd -- "${0:A:h}"
preview=$(python3 preview.py "$@")
open "$preview"
