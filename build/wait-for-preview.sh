#!/usr/bin/env bash
# Waits until a commit's preview is deployed and answering. Prints "ready" or "failed".
# Usage: GH_TOKEN=... wait-for-preview.sh <owner/repo> <commit> <environment> <url>
set -euo pipefail
repo=$1 commit=$2 environment=$3 url=$4
deadline=$((SECONDS + ${WAIT_SECONDS:-2400}))
state=
while ((SECONDS < deadline)); do
  # A failed request is retried: one bad answer in 40 minutes shouldn't end a build.
  id=$(gh api -X GET "repos/$repo/deployments" -f sha="$commit" -f environment="$environment" --jq '.[0].id // empty' || true)
  [ -z "$id" ] || state=$(gh api "repos/$repo/deployments/$id/statuses" --jq '.[0].state // empty' || true)
  case $state in
    success)
      code=$(curl -s -o /dev/null -m 20 -w '%{http_code}' "$url" || true)
      if [[ $code =~ ^[234] ]]; then echo ready; exit; fi
      ;;
    failure | error) echo failed; exit ;;
  esac
  sleep "${POLL_SECONDS:-20}"
done
echo failed
