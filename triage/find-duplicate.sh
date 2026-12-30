#!/usr/bin/env bash
# Prints the URL of an issue whose **Source** line names this ticket, or nothing.
# Usage: GH_TOKEN=... find-duplicate.sh <ticket-ref> <owner/repo>...
set -euo pipefail
ref=$1
shift
for repo in "$@"; do
  # Search narrows it down; the Source line decides, so an issue that only mentions the ticket doesn't count.
  found=$(gh api -X GET search/issues -f q="\"$ref\" in:body is:issue repo:$repo" -f per_page=100)
  jq -r --arg ref "$ref" '
    .items[]
    | select((.body // "") | split("\n") | any(startswith("**Source**") and (split("[^A-Za-z0-9-]+"; "") | index($ref))))
    | .html_url' <<<"$found"
done | sed -n 1p
