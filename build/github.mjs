// GitHub's API through the gh CLI, and commits that GitHub signs.
import { execFileSync } from 'node:child_process'
import { git } from './patch.mjs'

export function api(method, path, body, token = process.env.GH_TOKEN) {
  const args = ['api', '-X', method, path, ...(body ? ['--input', '-'] : [])]
  const options = { encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, GH_TOKEN: token } }
  return JSON.parse(execFileSync('gh', args, body ? { ...options, input: JSON.stringify(body) } : options))
}

/** The changed files in `git diff --raw -z --no-renames` output. A deleted file has a null mode. */
export function changedFiles(raw) {
  const fields = raw.split('\0')
  const files = []
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [, mode, , sha, status] = fields[i].split(' ')
    files.push({ path: fields[i + 1], sha, mode: status === 'D' ? null : mode })
  }
  return files
}

/**
 * Commits files on top of `parents[0]` and returns the new commit's ID. GitHub signs a commit
 * an app makes this way, as long as it names no author. `onGitHub` holds blobs it already has.
 */
export function commit({ repo, dir, files, message, parents, onGitHub = new Set() }) {
  const post = (path, body) => api('POST', `repos/${repo}/git/${path}`, body)
  const tree = files.map(({ path, mode, sha }) => {
    if (!mode) return { path, mode: '100644', type: 'blob', sha: null }
    if (onGitHub.has(sha)) return { path, mode, type: 'blob', sha }
    const content = git(dir, ['cat-file', 'blob', sha]).toString('base64')
    return { path, mode, type: 'blob', sha: post('blobs', { content, encoding: 'base64' }).sha }
  })
  const base_tree = git(dir, ['rev-parse', `${parents[0]}^{tree}`], { encoding: 'utf8' }).trim()
  const made = post('commits', { message, tree: post('trees', { base_tree, tree }).sha, parents })
  if (!made.verification?.verified) throw new Error("GitHub didn't sign the commit, so the PR couldn't be merged")
  return made.sha
}
