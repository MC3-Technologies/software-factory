---
name: init
description: "Set up any repo to use the software factory - triage (tickets to issues), build (issues to pull requests), or both. Use for \"/software-factory:init\", \"set up the software factory here\", \"add triage\", \"add builds to this repo\"."
---

# Set Up the Software Factory in This Repo

The workflows live in `MC3-Technologies/software-factory`. A repo gets only short files that call them, and its own values. Never copy the workflow logic, prompts or scripts into the repo.

There are two separate workflows. Any repo can have either or both:

| Workflow | Starts when | What it does | Files |
|---|---|---|---|
| **Triage** | Something calls it with a ticket, through `workflow_dispatch` | Creates an issue with a complete spec, a chain of two or three that build on each other, or nothing | `.github/workflows/factory-triage.yml`, `factory/config.json` |
| **Build** | An issue gets the `factory` label | Takes that issue to an open PR in the same repo | `.github/workflows/factory-build.yml`, `.github/workflows/factory-follow.yml`, `factory/setup.sh`, `factory/check.sh` |

Issues are the only link between them, so they don't have to be in the same repo. Triage creates issues in whichever repos its config lists. That gives two layouts:

- **One repo:** both workflows in it. The config lists only that repo.
- **Several repos:** triage once, in a private repo that isn't a product, and build in each product. One triage sees all the code, so it can send a ticket to the right repo when it names the wrong one. The ticket system's token also stays away from repos that deploy.

Files to copy are in `${CLAUDE_SKILL_DIR}/templates/`. Fill in every `__PLACEHOLDER__`.

**What you may do:** write files in this repo, and read from GitHub and AWS. Creating labels, changing settings, committing and pushing each need a yes from the dev for that action. Never ask for, read or print a secret's value: give the dev the command and let them run it.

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

Then ask which workflows go here: triage, build or both. If they have several product repos, explain the two layouts and recommend the second. Two rules:

- **Triage needs a private repo**, because its runs show ticket text. If this one is public, don't install triage here.
- **The ticket system's token can start every workflow in the repo that has triage.** GitHub can't limit it to one. Look at what else here runs on `workflow_dispatch`, and warn the dev if any of it deploys or rolls back.

## Step 2 - Pin a version

```bash
gh api repos/MC3-Technologies/software-factory/commits/main --jq .sha
```

Replace `__SOFTWARE_FACTORY_SHA__` with that full SHA in every file. Never use a branch or tag: these workflows can reach private code, so a change must not arrive until someone here chooses it. To update later, change the SHA in a PR after reading what changed.

---

## Step 3 - Triage

Skip this if they only want builds.

1. Copy `factory-triage.yml` to `.github/workflows/`.
2. Copy `config.json` to `factory/config.json`. Ask for the platform names as the ticket form spells them, and the repo for each: just its name, without the owner. For one repo, that's a single line naming this repo. Check that every repo exists in this organization with `gh repo view`.
3. Each repo in the config needs `sdd.md` and the labels `bug`, `enhancement`, `diff. 1` and `diff. 2`. See **Prepare a repo for issues** below for this repo, and tell the dev which others still need it.
4. Triage can split a ticket across repos, and learns which repo goes first from **Companion repos** in their `sdd.md`. If a repo depends on another and that section doesn't say so, tell the dev.

## Step 4 - Build

Skip this if they only want triage.

1. Do **Prepare a repo for issues** below.
2. Copy `factory-build.yml` and `factory-follow.yml` to `.github/workflows/`. The second keeps chained PRs up to date. In the first, take the preview label and address from `sdd.md` → **Preview and release**, and write the PR number in the address as `{pr}`. The environment is the one the preview's deploy job names in its workflow. Check it with `gh api "repos/<this repo>/deployments?environment=<name>&per_page=1"`: the build waits for that deployment. Without previews, leave all three empty. For Node, use the version the repo's CI uses, or leave it empty.
3. Copy `setup.sh` and `check.sh` to `factory/`, and fill them in from `CLAUDE.md` → **Verification Commands**, the repo's CI and its test docs:
   - **`setup.sh`** takes a fresh Ubuntu runner, which has Docker and Node, to the point where every check can run. If the repo has one command for its local stack, use it, in the form that returns when the stack is up. For private npm packages, write the token first: `npm config set //npm.pkg.github.com/:_authToken "$GITHUB_TOKEN"`. Use only made-up values, never a real secret.
   - **`check.sh`** runs lint, typecheck, the tests and any check of generated files. It has to pass on the default branch today, because every build must pass it. If something there already fails, leave it out, say so in a comment, and tell the dev.
   - Tests the CI doesn't run still belong here. Often this is the only place they run on a PR.

   Try both in a clean clone if this machine can run them. Otherwise tell the dev they're untested.
4. **The packages.** If the repo installs private packages from the organization, its workflow token must be allowed to read them. If the repo's CI already installs them with `GITHUB_TOKEN`, it is.
5. If triage lives in another repo, look for `factory/config.json` there.
   - **There:** check that this repo is in it, then use **Add a repo later** below.
   - **Not there:** triage comes first. Tell the dev to run this skill in that repo, and to come back here after. Don't give the access commands from Step 5: they belong to that run, which covers every repo at once.

### Prepare a repo for issues

1. **Spec-driven development comes first.** If there's no `sdd.md`, stop and point the dev to https://github.com/MC3-Technologies/spec-driven-development. Triage reads that file to judge a change, and builds follow it.
2. **Labels.** List what exists with `gh label list -L 200`. With the dev's yes, create only what's missing, and never change an existing label:

   | Label | Description |
   |---|---|
   | `bug` | Something isn't working |
   | `enhancement` | New feature or request |
   | `diff. 1` | Up to 1 hour, tiny change, no risk |
   | `diff. 2` | 1 to 4 hours, limited scope, low risk |
   | `factory` | Ready for the software factory to build |

## Step 5 - Access

Both workflows use one GitHub App and one AWS role, made once per organization. Two scripts in `${CLAUDE_SKILL_DIR}/setup/` create them. **The dev runs them, not you**: they create access and handle a private key. Give each command with the script's full path and the real repo names filled in.

Copy `factory-setup-test.yml` to `.github/workflows/` next to triage. One copy tests every repo, so a repo that only builds doesn't need it.

Then give the dev this list. Leave out what's done (`gh secret list -R <repo>` shows which secrets exist) or not needed for what they chose. **"Every factory repo"** below means each repo that runs triage or build, including ones that will build later.

1. **GitHub App.** Needs Node, and an organization owner to confirm it.
   ```bash
   node <skill dir>/setup/github-app.mjs <every factory repo, as owner/repo>
   ```
   The browser opens with the app filled in. They confirm it, and the script stores its ID and key as secrets in those repos. Then they pick where to install it: every repo in triage's config, every repo that builds, and `software-factory` if that repo is private to them.
2. **AWS role.** Needs the AWS CLI, signed in to the account that pays for Bedrock.
   ```bash
   <skill dir>/setup/aws-role.sh <every factory repo, as owner/repo>
   ```
   It shows which repos the role will trust and asks before creating it. Then it stores the role's ARN as a secret in those repos, and checks that both models answer in that account.
3. **If software-factory is private to them**, let their other repos call it:
   ```bash
   gh api -X PUT repos/<software-factory repo>/actions/permissions/access -f access_level=organization
   ```
4. **Other repos.** Run this skill in each one that still needs it.
5. **Get the files onto the default branch**, through a PR if this repo needs one. The next steps only work from there. If merging here releases to production, say how to avoid a release.
6. **Setup test**, for each repo that will build:
   ```bash
   gh workflow run factory-setup-test.yml -R <this repo> -f repo=<repo> -f preview_label=<label or empty>
   ```
7. **Dry run of triage**, if it was installed:
   ```bash
   gh workflow run factory-triage.yml -R <this repo> -f platform="..." -f request_type="Bug/Issue" -f title="..." -f description="..." -f ticket_ref=TEST-1 -f dry_run=true
   ```
   To test on a past ticket, use its original text and add `-f as_of=<a date before the fix>`.
8. **First build**, if builds were installed. Pick a small open issue with a finished spec and a `diff. 1` label, and add the `factory` label. The run's `build` job sets up the repo before it calls Claude, so a mistake in `setup.sh` shows up early and costs nothing.
9. **Ticket system**, if triage was installed. It sends this for each new ticket:
   ```
   POST https://api.github.com/repos/<this repo>/actions/workflows/factory-triage.yml/dispatches
   Authorization: Bearer <token>
   Accept: application/vnd.github+json

   {"ref": "main", "inputs": {"platform": "...", "request_type": "...", "title": "...", "description": "...", "ticket_ref": "...", "dry_run": "true"}}
   ```
   The token is a fine-grained personal access token for this repo only, with Actions read and write. It must belong to a person, because triage refuses runs started by a bot. It expires, so someone has to own renewing it. Only staff should be able to trigger it: whoever can send a ticket can get an issue created.

   Send a test ticket with quotes and line breaks in the description, and compare it with the **Ticket** block in the run's summary. Take out `dry_run` to go live: from then on, a ticket in scope goes all the way to a PR.

Triage starts the builds itself: `build_level` in `factory-triage.yml` is 2, so every issue it creates gets the `factory` label. In a chain, that's only the first issue: the rest follow by themselves, so every repo a chain can reach needs builds installed. If the dev wants to choose what gets built, set it to 0 and they add the label, or to 1 to start only level 1 issues. Every repo in the config needs the `factory` label, or its issues can't be started.

### Add a repo later

When the organization already has the app and role, don't give the commands above. Give these instead:

1. Install the existing app on the repo (organization settings → GitHub Apps → Configure), and add the repo to `factory/config.json` where triage lives.
2. Only if the repo runs a workflow and lacks the secrets:
   - `aws-role.sh <this repo>`. Repos the role already trusts stay.
   - The app's client ID and a key. GitHub shows a key only once, so generate another on the app's settings page. Store them with `gh secret set FACTORY_APP_CLIENT_ID -R <repo>` and `gh secret set FACTORY_APP_PRIVATE_KEY -R <repo> < key.pem`, then delete the file.

## Finish

```bash
grep -rn '__[A-Z_]*__' .github/workflows/factory-*.yml factory 2>/dev/null
git status --short
```

The first command must print nothing. Then give the dev the files you wrote, what you couldn't check, and the steps left for them. Leave the commit to them unless they've said yes to it.
