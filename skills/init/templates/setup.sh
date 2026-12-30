#!/usr/bin/env bash
# Gets a fresh Ubuntu runner ready to run factory/check.sh: installs dependencies,
# starts services and writes test settings. Runs from the repo's root.
# GITHUB_TOKEN can read this repo and the packages it has access to.
set -euo pipefail

__SETUP_COMMANDS__
