---
name: init
description: "Set up a repo to use the software factory - an automation repo that starts triage, or a product repo that gets issues and builds. Use for \"/software-factory:init\", \"set up the software factory here\", \"add this repo to the factory\"."
---

# Set Up the Software Factory in This Repo

The workflows live in `MC3-Technologies/software-factory`. A repo gets only short files that call them, and its own values. Never copy the workflow logic, prompts or scripts into the repo.

| Repo type | What it does | Gets |
|---|---|---|
| **Automation** | Receives tickets and runs triage. One per organization | `.github/workflows/factory-triage.yml`, `.github/workflows/factory-setup-test.yml`, `factory/config.json`, and an AWS role if they want it as Terraform |
| **Product** | Holds the code. Gets the issues and, later, the builds | Labels, and `.github/workflows/factory-build.yml` once builds exist |

Files to copy are in `${CLAUDE_SKILL_DIR}/automation/` and `${CLAUDE_SKILL_DIR}/product/`. Fill in every `__PLACEHOLDER__`.

**What you may do:** write files in this repo, and read from GitHub and AWS. Creating labels, changing settings, applying Terraform, committing and pushing each need a yes from the dev for that action. Never ask for, read or print a secret's value: give the dev the command and let them run it.

---

## Step 1 - Check the ground

```bash
git rev-parse --show-toplevel
gh auth status
gh repo view --json nameWithOwner,defaultBranchRef,visibility,hasIssuesEnabled
ls .github/workflows/factory-*.yml factory/config.json sdd.md 2>/dev/null
```

- **No GitHub remote:** stop. Everything here runs on GitHub.
- **Factory files already there:** this is an update. Compare them with the templates, keep the repo's own values, and show the dev what would change.

Ask which type this repo is if it isn't obvious. A repo with `sdd.md` is usually a product. A repo of scheduled jobs and org-wide scripts is usually automation. **An automation repo must be private**, because its runs show ticket text. If it's public, stop and say so.

## Step 2 - Pin a version

```bash
gh api repos/MC3-Technologies/software-factory/commits/main --jq .sha
```

Replace `__SOFTWARE_FACTORY_SHA__` with that full SHA in every file. Never use a branch or tag: these workflows can reach private code, so a change must not arrive until someone here chooses it. To update later, change the SHA in a PR after reading what changed.

---

## Automation repo

### 1. Write the files

1. Copy `factory-triage.yml` and `factory-setup-test.yml` to `.github/workflows/`.
2. Copy `config.json` to `factory/config.json`. Ask for the platform names as the ticket form spells them, and the repo for each. Check that every repo exists in this organization with `gh repo view`.
3. Ask whether they manage AWS with Terraform. If so, look at how this repo already lays it out, and copy `aws-role.tf` there with the backend, provider and version blocks the repo's other modules use. If not, use the file as the description of the role they need to create.

   Fill `__SUBJECT_PREFIXES__` with one quoted line for this repo and one for each product repo. The format differs between repos, so look each one up:

   ```bash
   gh api repos/<owner>/<repo>/actions/oidc/customization/sub --jq .sub_claim_prefix
   ```

   If a default branch isn't `main`, change the subject's `refs/heads/main` for that repo. Then run `terraform fmt` and `terraform validate`.

### 2. Give the dev the setup list

Leave out what's already done. Check what you can: `gh secret list` shows which secrets exist.

1. **GitHub App.** Create it under the organization's developer settings, with webhooks off. Repository permissions, all read and write: Contents, Issues, Pull requests. Install it on the product repos only, plus `software-factory` if that repo is private to them.
2. **App secrets**, then delete the downloaded key:
   ```bash
   gh secret set FACTORY_APP_CLIENT_ID
   ```
   ```bash
   gh secret set FACTORY_APP_PRIVATE_KEY < path/to/key.pem
   ```
3. **AWS role.** Apply the Terraform or create the role, then `gh secret set FACTORY_AWS_ROLE_ARN`. Check that the default model answers in their account. Bedrock can list a model as active and still refuse it, for example because of the account's data retention setting:
   ```bash
   aws bedrock-runtime converse --region us-west-2 --model-id us.anthropic.claude-opus-5-5 --messages '[{"role":"user","content":[{"text":"Say ok"}]}]' --query stopReason
   ```
4. **If software-factory is private to them:** in its Settings → Actions → General → Access, allow repositories in the organization.
5. **Set up each product repo** by running this skill there.
6. **Setup test.** Run it for each product repo after the files are on the default branch:
   ```bash
   gh workflow run factory-setup-test.yml -f repo=<repo> -f preview_label=<label or empty>
   ```
7. **Dry run of triage:**
   ```bash
   gh workflow run factory-triage.yml -f platform="..." -f request_type="Bug/Issue" -f title="..." -f description="..." -f ticket_ref=TEST-1 -f dry_run=true
   ```
   To test on a past ticket, use its original text and add `-f as_of=<a date before the fix>`.
8. **Ticket system.** It sends this for each new ticket:
   ```
   POST https://api.github.com/repos/<owner>/<this repo>/actions/workflows/factory-triage.yml/dispatches
   Authorization: Bearer <token>
   Accept: application/vnd.github+json

   {"ref": "main", "inputs": {"platform": "...", "request_type": "...", "title": "...", "description": "...", "ticket_ref": "...", "dry_run": "true"}}
   ```
   The token is a fine-grained personal access token for this repo only, with Actions read and write. It must belong to a person, because triage refuses runs started by a bot. It expires, so someone has to own renewing it. Only staff should be able to trigger it: whoever can send a ticket can get an issue created.

   Send a test ticket with quotes and line breaks in the description, and compare it with the **Ticket** block in the run's summary. Take out `dry_run` to go live.

---

## Product repo

1. **It needs spec-driven development first.** If there's no `sdd.md`, stop and point the dev to https://github.com/MC3-Technologies/spec-driven-development. Triage reads that file to judge a change, and builds follow it.
2. **Labels.** List what exists with `gh label list -L 200`. With the dev's yes, create only what's missing, and never change an existing label:

   | Label | Description |
   |---|---|
   | `bug` | Something isn't working |
   | `enhancement` | New feature or request |
   | `diff. 1` | Up to 1 hour, tiny change, no risk |
   | `diff. 2` | 1 to 4 hours, limited scope, low risk |
   | `factory` | Ready for the software factory to build |

3. **The build caller, only if builds exist** at the version you pinned:
   ```bash
   gh api "repos/MC3-Technologies/software-factory/contents/.github/workflows/build.yml?ref=<sha>" --jq .name
   ```
   - **Found:** copy `factory-build.yml` to `.github/workflows/`. Its three secrets are the same ones the automation repo has.
   - **Not found:** don't add the file, because it would fail each time an issue gets the label. Tell the dev that this repo is ready for triage, and to run this skill again when builds are released.
4. **The automation repo has to know this repo.** Tell the dev to check it's in `factory/config.json` there, in the AWS role's trusted subjects, and in the GitHub App's installation.

---

## Finish

```bash
grep -rn '__[A-Z_]*__' .github/workflows/factory-*.yml factory 2>/dev/null
git status --short
```

The first command must print nothing. Then give the dev the files you wrote, what you couldn't check, and the steps left for them. Leave the commit to them unless they've said yes to it.
