# software-factory

GitHub workflows that turn small tickets into pull requests, using Claude and [spec-driven development](https://github.com/MC3-Technologies/spec-driven-development). The factory never merges. A developer does.

| Piece | Status | What it does |
| --- | --- | --- |
| **Triage** | Ready to try | Reads a ticket and your code. Creates one GitHub issue with a complete spec, or nothing if the ticket is out of scope |
| **Build** | Not built yet | Takes the issue to an open pull request |

## How triage works

1. Something sends it a ticket: platform, request type, title, description and ticket number. Any ticket system that can call the GitHub API will do.
2. If an issue already names that ticket on its `**Source**` line, it stops.
3. Claude reads the code of every repo in your config. It can read files and nothing else: no shell, no network tools, no edits.
4. Claude picks the repo and a difficulty from 1 to 5, and writes the spec if the work is level 1 or 2, clear, located, small and checkable. [`triage/prompt.md`](triage/prompt.md) has the full criteria.
5. A script, [`triage/check.mjs`](triage/check.mjs), enforces the rules, so they don't depend on Claude following them.
6. A separate job creates the issue, labelled `bug` or `enhancement` and `diff. 1` or `diff. 2`. Only this job can write, and only issues in that one repo.

Every run's summary shows the ticket, the decision and why.

## Set it up

Triage and build are separate workflows, and any repo can have either or both. The issue is the only link between them: triage creates it, and the `factory` label starts the build.

| Your setup | Where triage goes | Where build goes |
| --- | --- | --- |
| **One repo** | In that repo | In that repo |
| **Several repos** | Once, in a private repo that isn't a product. It sees all the code, so it can send a ticket to the right repo even when the ticket names the wrong one | In each product repo |

The logic stays here. Each of your repos gets only short files that call it, pinned to an exact commit, and its own values. A repo that gets issues needs [spec-driven development](https://github.com/MC3-Technologies/spec-driven-development) set up first, and the repo that runs triage must be private, because its runs show ticket text.

Install the plugin once per machine:

```bash
claude plugin install software-factory --marketplace MC3-Technologies/software-factory
```

Then open Claude Code in a repo and run:

```
/software-factory:init
```

It asks which workflows you want there and writes the files. Then it gives you the commands to run yourself, with your repos filled in:

| Command | What it does | You need |
| --- | --- | --- |
| [`github-app.mjs`](skills/init/setup/github-app.mjs) | Opens GitHub with a new app filled in for you to confirm, stores its secrets, and takes you to the install page | The `gh` CLI, Node, and an organization owner |
| [`aws-role.sh`](skills/init/setup/aws-role.sh) | Creates an AWS role from a [CloudFormation template](skills/init/setup/aws-role.json), stores its ARN, and checks that Claude answers on Bedrock | The `gh` and AWS CLIs, signed in |

After that you connect your ticket system, which needs one token and one HTTP request.

**Whoever can start triage can get an issue created**, so keep the token your ticket system uses out of anything public. That token can start every workflow in the repo triage lives in, so avoid a repo whose workflows deploy.

## How access works

Your organization brings its own access, and nothing goes through ours. You create two things once, and every repo that has triage or build uses them:

| | What it's for | What limits it |
| --- | --- | --- |
| **GitHub App** | Reading and writing across repos. A workflow's built-in token only works in its own repo | You choose the repos it's installed on. Each run gets a token that lasts up to an hour, with only the permissions that job needs |
| **AWS role** | Calling Claude on Bedrock | It trusts only the repos you list, only on their default branch, and can call nothing but Bedrock. No AWS keys are stored |

Each repo with triage or build holds three secrets: the app's client ID, its private key and the role's ARN. The setup commands store them.

Triage reads every repo in its config with a read-only token. Once the decision is made, a second job gets a token that can write issues in the one chosen repo.

`init` runs on your machine, as you. It writes files, looks things up and tells you what to create. It never creates access or sees a secret.

### Add a repo later

Run `init` in the new repo and it gives you the steps. You reuse the same app and role: install the app on the repo, and run `aws-role.sh` with its name if it will run a workflow.

## Try it on past tickets

Run `factory-triage.yml` by hand. Set `dry_run` to see the decision without creating an issue, and `as_of` to a date before the fix, so Claude reads the code as it was. Use the ticket's original text: the finished issue gives away the answer.

## Develop

```bash
node --test
```

The scripts have no dependencies.
