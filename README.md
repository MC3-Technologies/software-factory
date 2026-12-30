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

The workflows stay in this repo. Each of your repos gets only short files that call them, pinned to an exact commit, and its own values.

| Repo type | What it does | What setup adds |
| --- | --- | --- |
| **Automation**, one per organization | Receives tickets and runs triage. Must be private, because its runs show ticket text | Files that call triage and the setup test, a config that maps platforms to repos, and an AWS role as Terraform if you use it |
| **Product** | Holds your code. Gets the issues | The labels, and the file that starts a build once builds exist. Needs [spec-driven development](https://github.com/MC3-Technologies/spec-driven-development) set up first |

Install the plugin once per machine:

```bash
claude plugin install software-factory --marketplace MC3-Technologies/software-factory
```

Then open Claude Code in each repo, starting with the automation repo, and run:

```
/software-factory:init
```

It writes the files, then lists what only you can do: create a GitHub App, an AWS role that can only call Claude on Bedrock, the secrets, and the connection from your ticket system. The steps are in [`skills/init/SKILL.md`](skills/init/SKILL.md) if you'd rather do it by hand.

**Whoever can start triage can get an issue created**, so keep the token your ticket system uses out of anything public.

## Try it on past tickets

Run `factory-triage.yml` by hand. Set `dry_run` to see the decision without creating an issue, and `as_of` to a date before the fix, so Claude reads the code as it was. Use the ticket's original text: the finished issue gives away the answer.

## Develop

```bash
node --test
```

The scripts have no dependencies.
