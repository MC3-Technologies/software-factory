#!/usr/bin/env bash
# The checks a factory build must pass. Runs from the repo's root, after setup.sh.
# The builder runs it, then a clean machine runs it again.
set -euo pipefail

__CHECK_COMMANDS__
