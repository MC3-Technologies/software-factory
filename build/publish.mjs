// Commits the patch through GitHub's API and opens a draft PR in the first round.
// GitHub signs a commit an app makes this way, as long as it names no author.
// Usage: GH_TOKEN=... node publish.mjs <repo dir> <patch file>
//   env: REPO, BRANCH, HEAD (the commit the patch was made from), ISSUE (issue.json), ROUND
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { applyPatch, git, problems } from './patch.mjs'

const { REPO, BRANCH, HEAD, ISSUE, ROUND, GITHUB_OUTPUT } = process.env
const [dir, patch] = process.argv.slice(2)
const api = (method, path, body) =>
  JSON.parse(execFileSync('gh', ['api', '-X', method, `repos/${REPO}/${path}`, '--input', '-'], { input: JSON.stringify(body), encoding: 'utf8', maxBuffer: 1 << 28 }))

const files = applyPatch(dir, patch)
const broken = problems(files)
if (broken.length) throw new Error(broken.join('\n'))

const issue = JSON.parse(readFileSync(ISSUE, 'utf8'))
const tree = files.map(({ path, mode, sha }) => {
  if (!mode) return { path, mode: '100644', type: 'blob', sha: null }
  const content = git(dir, ['cat-file', 'blob', sha]).toString('base64')
  return { path, mode, type: 'blob', sha: api('POST', 'git/blobs', { content, encoding: 'base64' }).sha }
})
const base_tree = git(dir, ['rev-parse', `${HEAD}^{tree}`], { encoding: 'utf8' }).trim()
const commit = api('POST', 'git/commits', {
  message: `${issue.title} (#${issue.number})${ROUND === '1' ? '' : `, round ${ROUND}`}`,
  tree: api('POST', 'git/trees', { base_tree, tree }).sha,
  parents: [HEAD],
})
if (!commit.verification?.verified) throw new Error("GitHub didn't sign the commit, so the PR couldn't be merged")

// Not forced: if someone pushed to the branch meanwhile, this fails instead of losing their work.
if (ROUND === '1') api('POST', 'git/refs', { ref: `refs/heads/${BRANCH}`, sha: commit.sha })
else api('PATCH', `git/refs/heads/${BRANCH}`, { sha: commit.sha, force: false })
appendFileSync(GITHUB_OUTPUT, `head=${commit.sha}\n`)

if (ROUND === '1') {
  const pr = api('POST', 'pulls', {
    title: issue.title,
    head: BRANCH,
    base: process.env.BASE_BRANCH,
    body: `Closes #${issue.number}\n\nThe factory is still checking this. It leaves draft when it's ready for review.`,
    draft: true,
  })
  appendFileSync(GITHUB_OUTPUT, `pr=${pr.number}\n`)
}
