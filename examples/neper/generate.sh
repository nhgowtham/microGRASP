#!/usr/bin/env bash
# Regenerates the Neper examples with Neper 4.10.1 (conda-forge `neper=4.10.1`).
# -id 1 fixes the random seed, so the output is reproducible with the same Neper version.
set -euo pipefail
cd "$(dirname "$0")"
neper -T -n 20 -id 1 -domain "cube(1.2,1.0,0.8)" -transform "translate(0.5,-0.3,0.2)" \
  -crysym cubic -o neper_cubic_n20
neper -T -loadtess neper_cubic_n20.tess -format tesr -tesrsize 30:20:16 \
  -oridescriptor euler-bunge:active -o neper_cubic_n20
