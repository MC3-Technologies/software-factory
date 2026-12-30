// Applies the agent's patch to a clean checkout and lists what it changes.
// The patch is untrusted: it comes from a machine where the agent had a shell.
// Usage: node patch.mjs <repo dir> <patch file>   prints one line per problem
import { execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// These decide how the work is checked, so the agent can't be the one to change them.
const PROTECTED = ['.github/', '.claude/', 'factory/']

export const git = (dir, args, options = {}) => execFileSync('git', ['-C', dir, ...args], { maxBuffer: 1 << 28, ...options })

/** Stages the patch and returns the changed files. A deleted file has a null mode. */
export function applyPatch(dir, patch) {
  if (!statSync(patch).size) return []
  git(dir, ['apply', '--index', '--binary', resolve(patch)])
  const fields = git(dir, ['diff', '--cached', '--raw', '-z', '--no-renames', '--abbrev=40'], { encoding: 'utf8' }).split('\0')
  const files = []
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [, mode, , sha, status] = fields[i].split(' ')
    files.push({ path: fields[i + 1], sha, mode: status === 'D' ? null : mode })
  }
  return files
}

export function problems(files) {
  const out = []
  if (!files.length) out.push('The build changed no files.')
  for (const { path, mode } of files) {
    if (PROTECTED.some((p) => path.toLowerCase().startsWith(p))) out.push(`It changes \`${path}\`, which only a person may change.`)
    if (mode && !['100644', '100755'].includes(mode)) out.push(`It adds \`${path}\` as a link or submodule, which isn't allowed.`)
  }
  return out
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const p of problems(applyPatch(process.argv[2], process.argv[3]))) console.log(`- ${p}`)
}
