#!/bin/sh
# Module order for both standalone builds, matching the offline app.
set -eu
cd "$(dirname "$0")/.."
cat circuit.js touchstone.js extraction.js network.js fit-diagnostics.js fit-analysis.js cli/command.js
