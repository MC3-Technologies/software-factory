# software-factory

GitHub workflows that turn small tickets into pull requests, using Claude and [spec-driven development](https://github.com/MC3-Technologies/spec-driven-development). The factory never merges. A developer does.

**Triage** reads a ticket and your code, and creates a GitHub issue with a complete spec, or nothing if the ticket is out of scope. **Build** takes that issue to an open pull request, checked on its preview.

![How a ticket becomes an issue, then a pull request that a developer merges](docs/how-it-works.svg)

## How triage works

1. Something sends it a ticket: platform, request type, title, description and ticket number. Any ticket system that can call the GitHub API will do.
2. If an issue already names that ticket on its `**Source**` line, it stops.
3. Claude reads the code of every repo in your config. It can read files and nothing else: no shell, no network tools, no edits.
4. Claude picks the repo and a difficulty from 1 to 5, and writes the spec if the work is level 1 or 2, clear, located, small and checkable. If it takes more than one PR, Claude writes a [chain](#chains) of issues. [`triage/prompt.md`](triage/prompt.md) has the full criteria.
5. A script, [`triage/check.mjs`](triage/check.mjs), enforces the rules, so they don't depend on Claude following them.
6. A separate job creates the issues, labelled `bug` or `enhancement` and `diff. 1` or `diff. 2`, with a title like `feat: show the project name in emails`. Then it adds the `factory` label, which starts the build. Only this job can write, and only issues in the repos that get one.

Every run's summary shows the ticket, the decision and why.

## How build works

1. Triage adds the `factory` label to the issue it created. Someone with write access can also add it to any issue with a finished spec. A script checks that it has a level 1 or 2 label and acceptance criteria. If not, it says why on the issue.
2. **Build.** Claude follows [spec-driven development](https://github.com/MC3-Technologies/spec-driven-development): tests first, then the code. If the spec leaves a real question open, it stops and asks on the issue.
3. **Check.** A clean machine runs your lint, typecheck and tests again. The build is refused if it touched `.github/`, `.claude/` or `factory/`, because those decide how it's checked.
4. **Review.** Another Claude, which can only read, reviews the change against the spec, for bugs and for security.
5. **Publish.** The GitHub App commits the change, signed, and opens a draft PR with a preview. The PR takes the issue's title. If that has no type, it gets `fix:` for a `bug` and `feat:` for anything else.
6. **Try it.** Claude goes through each acceptance criterion in a browser on the preview, with screenshots. What a preview can't show has to be proven by a test, or is left for you to check by hand.
7. If something failed, it goes back to step 2, for three rounds at most. Then the PR leaves draft. It lists every criterion with its result, and anything still wrong is at the top.

Builds in one repo run one at a time. The `factory` label comes off at the end, so adding it again starts a new build. A preview stays up until its PR closes, so if your previews share limited space, review PRs before you queue more.

## Chains

Some small changes don't fit in one PR, such as a new API field and the app that shows it. Triage can split a ticket into two or three issues that build on each other, in one repo or several. There's nothing to configure: it reads each repo's `sdd.md` to learn which repos depend on which.

1. Each issue is a complete spec of its own. An `**After**` and a `**Next**` line link them in order.
2. Only the first issue gets the `factory` label. When its PR is ready and everything passed, the factory labels the next one. If something failed, the chain waits for a developer.
3. The next build gets the previous issue and its PR's code, which isn't merged yet. In the same repo it builds on top of that code. From another repo it gets a read-only copy.
4. You review the PRs together and merge them in order. Each one says at the top which to merge first.

When the first PR changes or merges, the factory follows up on the next one:

| The next PR is in | What happens |
| --- | --- |
| **The same repo** | Once the first is merged, the factory moves the next onto your default branch. If a real conflict is left, it lists the files on the PR |
| **Another repo** | If the first gets new commits, the factory comments that the next may be out of date |

The factory follows links only in issues it created itself, so nobody can start a build in another repo by typing one. A copy of the previous repo's code is kept with the run for 7 days, where anyone who can read the next repo can download it.

## Set it up

Triage and build are separate workflows, and any repo can have either or both. Issues are the only link between them: triage creates them, and the `factory` label starts a build.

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
| [`aws-role.sh`](skills/init/setup/aws-role.sh) | Creates an AWS role from a [CloudFormation template](skills/init/setup/aws-role.json), stores its ARN, and checks that the models answer on Bedrock | The `gh` and AWS CLIs, signed in |

After that you connect your ticket system, which needs one token and one HTTP request.

A repo that builds also gets two short scripts of its own: `factory/setup.sh` gets a fresh runner ready, and `factory/check.sh` runs your lint, typecheck and tests. `init` writes them from what your repo already does.

A ticket in scope goes all the way to a PR by itself. To pick what gets built, set `build_level` in `factory-triage.yml` to 0 and add the `factory` label yourself, or to 1 to start only level 1 issues.

**Whoever can start triage can get an issue created**, so keep the token your ticket system uses out of anything public. That token can start every workflow in the repo triage lives in, so avoid a repo whose workflows deploy.

## How access works

Your organization brings its own access, and nothing goes through ours. You create two things once, and every repo that has triage or build uses them:

| | What it's for | What limits it |
| --- | --- | --- |
| **GitHub App** | Reading and writing across repos. A workflow's built-in token only works in its own repo | You choose the repos it's installed on. Each run gets a token that lasts up to an hour, with only the permissions that job needs |
| **AWS role** | Calling Claude on Bedrock | It trusts only the repos you list, only on their default branch, and can call nothing but Bedrock. No AWS keys are stored |

Each repo with triage or build holds three secrets: the app's client ID, its private key and the role's ARN. The setup commands store them.

In a build, the job where Claude has a shell can't write to GitHub and never receives the app's key. It can read its own repo and your packages, call Bedrock and reach the internet. The job that commits runs none of the repo's code.

Triage reads every repo in its config with a read-only token. Once the decision is made, a second job gets a token that can write issues in only the repos that get one.

`init` runs on your machine, as you. It writes files, looks things up and tells you what to create. It never creates access or sees a secret.

### Add a repo later

Run `init` in the new repo and it gives you the steps. You reuse the same app and role: install the app on the repo, and run `aws-role.sh` with its name if it will run a workflow.

## Try it on past tickets

Run `factory-triage.yml` by hand. Set `dry_run` to see the decision without creating an issue or starting a build, and `as_of` to a date before the fix, so Claude reads the code as it was. Use the ticket's original text: the finished issue gives away the answer.

## Develop

```bash
node --test
```

The scripts have no dependencies.
