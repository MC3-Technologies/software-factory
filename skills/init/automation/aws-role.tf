# The software factory's own AWS role. It can invoke Anthropic models on Bedrock
# and nothing else.

data "aws_caller_identity" "current" {}

# AWS allows one of these per account, so it is looked up, not created.
data "aws_iam_openid_connect_provider" "github" {
  url = "https://token.actions.githubusercontent.com"
}

locals {
  # Newer repos put owner and repo IDs in their OIDC subject and older ones don't,
  # so the two forms are both right. To look one up:
  #   gh api repos/OWNER/NAME/actions/oidc/customization/sub --jq .sub_claim_prefix
  subject_prefixes = [
    # __SUBJECT_PREFIXES__
  ]

  inference_profiles = "arn:aws:bedrock:*:${data.aws_caller_identity.current.account_id}:inference-profile/*"
}

data "aws_iam_policy_document" "assume_role" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [data.aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    # main only: a workflow edited on a branch or in a PR can't use the role.
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [for prefix in local.subject_prefixes : "${prefix}:ref:refs/heads/main"]
    }
  }
}

resource "aws_iam_role" "factory" {
  name               = "github-software-factory"
  description        = "Assumed by the software factory workflows to run Claude on Bedrock."
  assume_role_policy = data.aws_iam_policy_document.assume_role.json
}

data "aws_iam_policy_document" "bedrock" {
  # Claude Code streams every response, so InvokeModel alone isn't enough. The
  # region is a wildcard because a `us.` profile routes across us-* regions.
  statement {
    sid = "InvokeAnthropicModels"
    actions = [
      "bedrock:InvokeModel",
      "bedrock:InvokeModelWithResponseStream",
    ]
    resources = [
      local.inference_profiles,
      "arn:aws:bedrock:*::foundation-model/anthropic.*",
    ]
  }

  statement {
    sid       = "ReadInferenceProfile"
    actions   = ["bedrock:GetInferenceProfile"]
    resources = [local.inference_profiles]
  }

  statement {
    sid       = "ListInferenceProfiles"
    actions   = ["bedrock:ListInferenceProfiles"]
    resources = ["*"]
  }

  # Bedrock subscribes the account to a model on first use. The condition means
  # the role can't subscribe to anything itself.
  statement {
    sid = "MarketplaceSubscriptionViaBedrock"
    actions = [
      "aws-marketplace:ViewSubscriptions",
      "aws-marketplace:Subscribe",
    ]
    resources = ["*"]

    condition {
      test     = "StringEquals"
      variable = "aws:CalledViaLast"
      values   = ["bedrock.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "bedrock" {
  name   = "bedrock"
  role   = aws_iam_role.factory.id
  policy = data.aws_iam_policy_document.bedrock.json
}

output "role_arn" {
  description = "Value for the FACTORY_AWS_ROLE_ARN secret."
  value       = aws_iam_role.factory.arn
}
