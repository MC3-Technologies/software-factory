// Keeps a PR in step with the PR it builds on. Does nothing when there is nothing to do.
//   Same repo: once the earlier PR has merged, moves this one onto the default branch.
//   Another repo: says so when the earlier PR has changed since this one was built.
// Usage: GH_TOKEN=... READ_TOKEN=... node follow.mjs <owner/repo> <pr number>
//   GH_TOKEN writes to this repo. READ_TOKEN reads the other one.
import { spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { api, changedFiles, commit } from './github.mjs'
import { previousOf } from './links.mjs'
import { git } from './patch.mjs'

const [repo, number] = process.argv.slice(2)
const comment = (body) => api('POST', `repos/${repo}/issues/${number}/comments`, { body })

function outdated(previous) {
  const mark = '<!-- factory-outdated -->'
  const comments = api('GET', `repos/${repo}/issues/${number}/comments?per_page=100`)
  if (comments.some((c) => c.body.includes(mark))) return
  comment(
    `${mark}\n${previous.repo}#${previous.number} has changed since this was built, so this may be out of date. Check what changed. To build it again, close this PR and add the \`factory\` label to its issue.`,
  )
}

/**
 * A squash merge puts the earlier PR on the default branch as a new commit, which git doesn't
 * connect to the commits this branch started from. Merging with that starting point as the base
 * counts them as the same work, so only a real overlap is a conflict.
 */
function moveOnto(pr, previous) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-follow-'))
  const url = process.env.GIT_URL ?? `https://github.com/${repo}`
  const target = api('GET', `repos/${repo}`).default_branch
  const run = (...args) => git(dir, args, { encoding: 'utf8' }).trim()
  run('init', '-q', '--bare')
  run('fetch', '-q', url, `refs/heads/${target}:main`, `refs/heads/${pr.head.ref}:next`)
  const [main, next] = [run('rev-parse', 'refs/heads/main'), run('rev-parse', 'refs/heads/next')]
  const done = spawnSync('git', ['-C', dir, 'merge-base', '--is-ancestor', previous.merge_commit_sha, next]).status === 0

  if (!done) {
    const merged = spawnSync('git', ['-C', dir, 'merge-tree', '--write-tree', '--name-only', '--no-messages', `--merge-base=${previous.sha}`, next, main], { encoding: 'utf8' })
    if (merged.status > 1 || merged.status === null) throw new Error(merged.stderr)
    const [tree, ...conflicts] = merged.stdout.trim().split('\n')
    if (merged.status === 1) {
      comment(`#${previous.number} is merged, but its final version or something else on \`${target}\` changed the same lines as this PR. Merge \`${target}\` into this branch and resolve:\n\n${[...new Set(conflicts)].map((f) => `- \`${f}\``).join('\n')}`)
    } else {
      const files = changedFiles(git(dir, ['diff', '--raw', '-z', '--no-renames', '--abbrev=40', next, tree], { encoding: 'utf8' }))
      const onGitHub = new Set(run('ls-tree', '-r', '--format=%(objectname)', main).split('\n'))
      const sha = commit({ repo, dir, files, message: `Bring in ${target} after #${previous.number}`, parents: [next, main], onGitHub })
      api('PATCH', `repos/${repo}/git/refs/heads/${pr.head.ref}`, { sha, force: false })
    }
  }
  if (pr.base.ref !== target) api('PATCH', `repos/${repo}/pulls/${number}`, { base: target })
}

const pr = api('GET', `repos/${repo}/pulls/${number}`)
const link = previousOf(pr.body)
if (link && pr.state === 'open') {
  const now = api('GET', `repos/${link.repo}/pulls/${link.number}`, undefined, process.env.READ_TOKEN)
  if (link.repo.toLowerCase() !== repo.toLowerCase()) {
    if (now.head.sha !== link.sha) outdated(link)
  } else if (now.merged && !pr.draft) {
    // A draft is still being built, and moving its branch would break that build. It's done at the end instead.
    moveOnto(pr, { ...link, merge_commit_sha: now.merge_commit_sha })
  }
}
