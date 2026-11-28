import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const script = fileURLToPath(new URL('../scripts/verify-dist.mjs', import.meta.url))
const asset = 'dist/assets/index-fixture.js'

function scan(t, bundle, extra = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'cet6-dist-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  mkdirSync(join(cwd, 'dist', 'assets'), { recursive: true })
  for (const [path, body] of Object.entries({ 'dist/index.html': '<html></html>', [asset]: bundle, ...extra })) {
    writeFileSync(join(cwd, path), body)
  }
  const result = spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' })
  if (result.error) throw result.error
  return result
}

function jwt(role) {
  const encode = object => Buffer.from(JSON.stringify(object)).toString('base64url')
  return [encode({ alg: 'HS256', typ: 'JWT' }), encode({ role, iss: 'test-fixture' }), 'fake_signature'].join('.')
}

test('permits the Supabase SDK prefix, a role name, a publishable key, and an anon JWT', t => {
  const result = scan(t, [
    "const isNewApiKey = key => key.startsWith('sb_publishable_') || key.startsWith('sb_secret_')",
    "const publicKey = 'sb_publishable_fixture-only'",
    "const role = 'service_role'",
    'const anonKey = ' + JSON.stringify(jwt('anon')),
  ].join('\n'))
  assert.equal(result.status, 0)
  assert.equal(result.stderr, '')
})

test('blocks Supabase secrets, privileged JWTs and GitHub tokens with metadata-only diagnostics', t => {
  const fixtures = [
    ['supabase-secret-key', 'sb_secret_' + 'synthetic-fixture_only'],
    ['supabase-service-role-jwt', jwt('service_role')],
    ['github-token', 'ghp_' + 'a'.repeat(36)],
    ['github-token', 'github_pat_' + 'b'.repeat(22) + '_' + 'c'.repeat(59)],
    ['github-token', 'ghs_12345_' + jwt('fixture')],
  ]
  for (const [rule, token] of fixtures) {
    const result = scan(t, 'const syntheticCredential = ' + JSON.stringify(token))
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.equal(result.stderr.trim(), rule + ' "' + asset + '"')
  }
})

test('blocks private course markers, unexpected files and extensions', t => {
  for (const marker of ['w-cognitive', 'trans-phrase-1']) {
    const result = scan(t, JSON.stringify(marker))
    assert.equal(result.status, 1)
    assert.equal(result.stderr.trim(), 'private-course-material "' + asset + '"')
  }
  const result = scan(t, '', { 'dist/writing_additions.json': '{}', 'dist/private-backup': '' })
  assert.equal(result.status, 1)
  assert.deepEqual(result.stderr.trim().split(/\r?\n/).sort(), [
    'unexpected-dist-entry "dist/private-backup"',
    'unexpected-dist-entry "dist/writing_additions.json"',
  ])
})

test('redacts a credential inside an unexpected filename', t => {
  const token = 'ghp_' + 'z'.repeat(36)
  const result = scan(t, '', { ['dist/' + token + '.txt']: '' })
  assert.equal(result.status, 1)
  assert.equal(result.stderr.trim(), 'unexpected-dist-entry "dist/[redacted]"')
})
