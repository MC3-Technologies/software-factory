#!/usr/bin/env node
// Creates the software factory's GitHub App and stores its ID and key as secrets.
// Usage: node github-app.mjs <owner/repo>...   every repo that runs triage or build
//
// GitHub needs a person to confirm a new app, so this opens a page with everything
// filled in. The private key goes straight from GitHub to the secrets, unprinted.
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const fail = (message) => {
  console.error(message)
  process.exit(1)
}
const gh = (args, input) => execFileSync('gh', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] }).trim()

const repos = process.argv.slice(2)
if (!repos.length || repos.some((r) => !/^[\w.-]+\/[\w.-]+$/.test(r))) fail('Usage: node github-app.mjs <owner/repo>...')
const owner = repos[0].split('/')[0]
if (repos.some((r) => r.split('/')[0] !== owner)) fail('All repos must have the same owner.')

// Checked first, because an app whose key can't be stored is no use.
for (const repo of repos) {
  if (/^FACTORY_APP_CLIENT_ID\b/m.test(gh(['secret', 'list', '-R', repo]))) {
    fail(`${repo} already has the factory's app. An organization needs only one: see "Add a repo later" in the README.`)
  }
  if (gh(['api', `repos/${repo}`, '--jq', '.permissions.admin']) !== 'true') fail(`You need admin access to ${repo} to set its secrets.`)
}
const isOrg = gh(['api', `users/${owner}`, '--jq', '.type']) === 'Organization'

const state = randomUUID()
const homepage = 'https://github.com/MC3-Technologies/software-factory'
const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
const formPage = (port) => {
  const manifest = {
    name: `${owner}-software-factory`.slice(0, 34), // GitHub's limit
    url: homepage,
    description: 'Creates issues and pull requests for the software factory.',
    hook_attributes: { url: homepage, active: false },
    redirect_url: `http://127.0.0.1:${port}/created`,
    public: false,
    default_permissions: { contents: 'write', issues: 'write', pull_requests: 'write' },
  }
  const action = `https://github.com/${isOrg ? `organizations/${owner}/` : ''}settings/apps/new?state=${state}`
  return `<!doctype html><title>Software factory</title><form action="${action}" method="post">
<input type="hidden" name="manifest" value="${escape(JSON.stringify(manifest))}"><button>Continue to GitHub</button></form>
<script>document.forms[0].submit()</script>`
}

function store(app) {
  try {
    for (const repo of repos) {
      gh(['secret', 'set', 'FACTORY_APP_CLIENT_ID', '-R', repo], app.client_id)
      gh(['secret', 'set', 'FACTORY_APP_PRIVATE_KEY', '-R', repo], app.pem)
      console.log(`Stored the app's secrets in ${repo}`)
    }
  } catch {
    // GitHub shows a key once, so keep it rather than lose it.
    const file = join(mkdtempSync(join(tmpdir(), 'software-factory-')), 'key.pem')
    writeFileSync(file, app.pem, { mode: 0o600 })
    fail(`Couldn't store every secret. The app exists (client ID ${app.client_id}) and its key is in ${file}. Set the rest with gh secret set, then delete that file.`)
  }
}

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  res.setHeader('content-type', 'text/html')
  if (url.pathname === '/') return res.end(formPage(server.address().port))
  if (url.pathname !== '/created' || url.searchParams.get('state') !== state) return res.writeHead(404).end()

  const code = url.searchParams.get('code') ?? ''
  if (!/^\w+$/.test(code)) return res.writeHead(400).end()
  const app = JSON.parse(gh(['api', '-X', 'POST', `app-manifests/${code}/conversions`]))
  const install = `${app.html_url}/installations/new`
  // The next page is where the person picks the repos.
  res.writeHead(302, { location: install, connection: 'close' }).end(() => {
    server.close()
    store(app)
    console.log(`\nCreated ${app.html_url}\nLast step, in the browser: install it on the repos triage reads and the repos that build.\n${install}`)
  })
})
server.listen(0, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}/`
  console.log(`Confirm the new app in your browser. If it didn't open: ${url}`)
  const opener = { darwin: 'open', win32: 'explorer' }[process.platform] ?? 'xdg-open'
  spawn(opener, [url], { stdio: 'ignore' }).on('error', () => {})
})
