#!/usr/bin/env bash
# Creates or updates the software factory's AWS role and stores its ARN as a secret.
# Usage: aws-role.sh <owner/repo>...   every repo that runs triage or build
#
# Run it again with a new repo to add it. Repos the role already trusts stay.
set -euo pipefail
[ $# -gt 0 ] || { echo "Usage: aws-role.sh <owner/repo>..." >&2; exit 1; }
cd "$(dirname "$0")"
region=${AWS_REGION:-us-west-2}
# The models triage and build use unless told otherwise.
models=(us.anthropic.claude-opus-5-5 us.anthropic.claude-sonnet-5-5)
account=$(aws sts get-caller-identity --query Account --output text)

# GitHub puts IDs in some repos' subjects and not others, so ask for each one.
# A new stack has no subjects yet. Any other failure stops here, because going on
# would drop the repos the role already trusts.
if ! subjects=$(aws cloudformation describe-stacks --region "$region" --stack-name software-factory \
  --query "Stacks[0].Parameters[?ParameterKey=='Subjects'].ParameterValue" --output text 2>&1); then
  [[ $subjects == *"does not exist"* ]] || { echo "$subjects" >&2; exit 1; }
  subjects=
fi

for repo in "$@"; do
  prefix=$(gh api "repos/$repo/actions/oidc/customization/sub" --jq 'if .use_default == false then error("this repo has a customized OIDC subject, so create its role by hand") else .sub_claim_prefix // empty end')
  branch=$(gh api "repos/$repo" --jq .default_branch)
  subject="${prefix:-repo:$repo}:ref:refs/heads/$branch"
  [[ ",$subjects," == *",$subject,"* ]] || subjects="$subjects${subjects:+,}$subject"
done

echo "AWS account $account, region $region. The role will trust only:"
tr ',' '\n' <<<"$subjects" | sed 's/^/  /'
read -r -p "Continue? [y/N] " answer
[ "$answer" = y ] || exit 1

# AWS allows one GitHub provider per account and other roles may use it, so it is
# kept out of the stack: deleting the stack must not break them.
if ! aws iam list-open-id-connect-providers --output text | grep -q 'oidc-provider/token\.actions\.githubusercontent\.com'; then
  aws iam create-open-id-connect-provider --url https://token.actions.githubusercontent.com --client-id-list sts.amazonaws.com >/dev/null
  echo "Added GitHub as an identity provider"
fi

aws cloudformation deploy --region "$region" --stack-name software-factory --template-file aws-role.json \
  --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset --parameter-overrides "Subjects=$subjects"
arn=$(aws cloudformation describe-stacks --region "$region" --stack-name software-factory \
  --query "Stacks[0].Outputs[?OutputKey=='RoleArn'].OutputValue" --output text)
for repo in "$@"; do
  gh secret set FACTORY_AWS_ROLE_ARN -R "$repo" --body "$arn"
done

# Bedrock can list a model as active and still refuse it.
for model in "${models[@]}"; do
  if ! aws bedrock-runtime converse --region "$region" --model-id "$model" --inference-config maxTokens=5 \
    --messages '[{"role":"user","content":[{"text":"Say ok"}]}]' >/dev/null; then
    echo "The role is ready, but $model refused a test message. Fix the error above, or set another model in the factory's workflow files." >&2
    exit 1
  fi
  echo "$model answers in this account."
done
