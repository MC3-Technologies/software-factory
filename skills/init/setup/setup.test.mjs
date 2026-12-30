// Runs both setup scripts against fake gh and aws commands, so nothing real is created.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = (name) => fileURLToPath(new URL(name, import.meta.url))
const KEY = 'FAKE-PRIVATE-KEY'

/** A PATH whose gh, aws and browser are fakes. Every call and its stdin land in the log. */
function fakes({ gh = '', aws = '' }) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-setup-'))
  const log = join(dir, 'log')
  writeFileSync(log, '')
  const bin = (name, body) => writeFileSync(join(dir, name), `#!/usr/bin/env bash\necho "${name} $*" >> "${log}"\n${body}\n`, { mode: 0o755 })
  bin('gh', `case "$*" in\n${gh}\n*'secret set'*) [ -t 0 ] || cat >> "${log}"; echo >> "${log}";;\nesac`)
  bin('aws', `case "$*" in\n${aws}\nesac`)
  for (const opener of ['open', 'xdg-open']) bin(opener, '')
  return { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, TMPDIR: dir }, log: () => readFileSync(log, 'utf8') }
}

const appGh = `*permissions.admin*) echo true;;
*users/acme*) echo Organization;;
*app-manifests/*) echo '{"client_id":"Iv1.abc","pem":"${KEY}","html_url":"https://github.com/apps/acme-software-factory"}';;`

/** Starts the app script and returns its local address once it is listening. */
async function startApp(env) {
  const child = spawn('node', [script('github-app.mjs'), 'acme/ops', 'acme/shop'], { env })
  let output = ''
  const done = new Promise((resolve) => child.on('close', (code) => resolve({ code, output })))
  const url = await new Promise((resolve, reject) => {
    child.on('close', () => reject(new Error(output)))
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (d) => {
        output += d
        const found = output.match(/http:\/\/127\.0\.0\.1:\d+\//)
        if (found) resolve(found[0])
      })
    }
  })
  const page = await (await fetch(url)).text()
  return { url, page, state: page.match(/state=([\w-]+)/)[1], done }
}

test('github-app creates the app and stores its secrets without printing the key', async () => {
  const f = fakes({ gh: appGh })
  const { url, page, state, done } = await startApp(f.env)

  assert.match(page, /action="https:\/\/github\.com\/organizations\/acme\/settings\/apps\/new\?state=/)
  const manifest = JSON.parse(page.match(/name="manifest" value="([^"]+)"/)[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&'))
  assert.deepEqual(manifest.default_permissions, { contents: 'write', issues: 'write', pull_requests: 'write' })
  assert.equal(manifest.public, false)
  assert.equal(manifest.redirect_url, `${url}created`)

  assert.equal((await fetch(`${url}created?code=abc&state=wrong`)).status, 404)
  assert.doesNotMatch(f.log(), /app-manifests/)

  const created = await fetch(`${url}created?code=abc&state=${state}`, { redirect: 'manual' })
  assert.equal(created.headers.get('location'), 'https://github.com/apps/acme-software-factory/installations/new')
  const { code, output } = await done
  assert.equal(code, 0, output)
  assert.doesNotMatch(output, new RegExp(KEY))
  for (const repo of ['acme/ops', 'acme/shop']) {
    assert.ok(f.log().includes(`secret set FACTORY_APP_CLIENT_ID -R ${repo}\nIv1.abc`))
    assert.ok(f.log().includes(`secret set FACTORY_APP_PRIVATE_KEY -R ${repo}\n${KEY}`))
  }
})

test('github-app keeps the key in a private file when a secret cannot be stored', async () => {
  const f = fakes({ gh: `${appGh}\n*'secret set FACTORY_APP_PRIVATE_KEY -R acme/shop'*) exit 1;;` })
  const { url, state, done } = await startApp(f.env)
  await fetch(`${url}created?code=abc&state=${state}`, { redirect: 'manual' })
  const { code, output } = await done
  assert.equal(code, 1)
  const file = output.match(/key is in (\S+\.pem)/)[1]
  assert.equal(readFileSync(file, 'utf8'), KEY)
  assert.equal(statSync(file).mode & 0o777, 0o600)
})

const awsGh = `*acme/ops/actions/oidc*) echo 'repo:acme@1/ops@2';;
*acme/shop/actions/oidc*) echo 'repo:acme/shop';;
*'repos/acme/ops --jq'*) echo main;;
*'repos/acme/shop --jq'*) echo trunk;;`
const aws = (providers, trusted = `echo 'Stack with id software-factory does not exist' >&2; exit 254`) => `*Parameters*) ${trusted};;
*get-caller-identity*) echo 123456789012;;
*list-open-id-connect-providers*) echo '${providers}';;
*describe-stacks*) echo arn:aws:iam::123456789012:role/factory;;`
const provider = 'arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com'
const runAws = (f, input) => spawnSync('bash', [script('aws-role.sh'), 'acme/ops', 'acme/shop'], { env: f.env, input, encoding: 'utf8' })

test('aws-role trusts exactly the given repos on their default branches', () => {
  const f = fakes({ gh: awsGh, aws: aws(provider) })
  const run = runAws(f, 'y\n')
  assert.equal(run.status, 0, run.stderr)
  assert.ok(f.log().includes('Subjects=repo:acme@1/ops@2:ref:refs/heads/main,repo:acme/shop:ref:refs/heads/trunk\n'))
  assert.doesNotMatch(f.log(), /create-open-id-connect-provider/)
  assert.match(f.log(), /secret set FACTORY_AWS_ROLE_ARN -R acme\/shop --body arn:aws:iam::123456789012:role\/factory/)
  for (const model of ['opus-5-5', 'sonnet-5-5']) assert.match(f.log(), new RegExp(`converse .*${model}`))
})

test('aws-role adds the GitHub provider only when it is missing', () => {
  const f = fakes({ gh: awsGh, aws: aws('') })
  assert.equal(runAws(f, 'y\n').status, 0)
  assert.match(f.log(), /create-open-id-connect-provider --url https:\/\/token\.actions/)
})

test('aws-role adds a repo without dropping the ones already trusted', () => {
  const old = 'repo:acme/old:ref:refs/heads/main,repo:acme/shop:ref:refs/heads/trunk'
  const f = fakes({ gh: awsGh, aws: aws(provider, `echo '${old}'`) })
  assert.equal(runAws(f, 'y\n').status, 0)
  assert.ok(f.log().includes(`Subjects=${old},repo:acme@1/ops@2:ref:refs/heads/main\n`))
})

test('aws-role stops when it cannot tell which repos are already trusted', () => {
  const f = fakes({ gh: awsGh, aws: aws(provider, 'echo AccessDenied >&2; exit 254') })
  assert.equal(runAws(f, 'y\n').status, 1)
  assert.doesNotMatch(f.log(), / deploy /)
})

test('github-app refuses a repo that already has an app', () => {
  const f = fakes({ gh: `${appGh}\n*'secret list'*) echo 'FACTORY_APP_CLIENT_ID 2026-01-01';;` })
  const run = spawnSync('node', [script('github-app.mjs'), 'acme/ops'], { env: f.env, encoding: 'utf8' })
  assert.equal(run.status, 1)
  assert.match(run.stderr, /already has the factory's app/)
})

test('aws-role changes nothing without a yes', () => {
  const f = fakes({ gh: awsGh, aws: aws('') })
  assert.equal(runAws(f, 'n\n').status, 1)
  assert.doesNotMatch(f.log(), /create-open-id|deploy|secret set/)
})
