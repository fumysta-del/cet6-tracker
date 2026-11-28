import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const output = 'dist'
const expectedAsset = /^(index\.html|assets\/index-[\w-]+\.(css|js))$/
const privateMaterial = /a controversial topic in the school curriculum|w-cognitive|trans-phrase-1/i
const supabaseSecret = /(?<![\w-])sb_secret_[\w-]+/i
const githubToken = /(?<![\w-])(?:gh[pousr]_[a-z0-9]{30,}|github_pat_[a-z0-9_]{30,}|ghs_\d+_[\w-]+\.[\w-]+\.[\w-]+)/i

function containsServiceRoleJwt(body) {
  const compactJwt = /(?<![\w-])([\w-]+)\.([\w-]+)\.[\w-]+/g
  for (const [, headerSegment, payloadSegment] of body.matchAll(compactJwt)) {
    try {
      const header = JSON.parse(Buffer.from(headerSegment, 'base64url').toString('utf8'))
      const payload = JSON.parse(Buffer.from(payloadSegment, 'base64url').toString('utf8'))
      // The role claim identifies a privileged token. No signing key is needed for this check.
      if (typeof header?.alg === 'string' && payload?.role === 'service_role') return true
    } catch {
      // Dotted JavaScript identifiers can have the same shape without being JWTs.
    }
  }
  return false
}

const rules = [
  ['private-course-material', body => privateMaterial.test(body)],
  ['supabase-secret-key', body => supabaseSecret.test(body)],
  ['supabase-service-role-jwt', containsServiceRoleJwt],
  ['github-token', body => githubToken.test(body)],
]

function report(rule, path) {
  // An unexpected filename can itself contain a secret or private text.
  const safePath = path.split('/').map(part =>
    rules.some(([, matches]) => matches(part)) ? '[redacted]' : part,
  ).join('/')
  console.error(rule, JSON.stringify(safePath))
  process.exitCode = 1
}

function scan(directory, prefix = '') {
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    report('unreadable-dist-directory', directory)
    return
  }
  if (!prefix && !entries.some(entry => entry.name === 'index.html' && entry.isFile())) {
    report('missing-entrypoint', 'dist/index.html')
  }
  for (const entry of entries) {
    const relative = prefix + entry.name
    const path = output + '/' + relative
    if (relative === 'assets' && entry.isDirectory()) {
      scan(join(directory, entry.name), 'assets/')
      continue
    }
    if (!entry.isFile() || !expectedAsset.test(relative)) {
      report('unexpected-dist-entry', path)
      continue
    }
    let body
    try {
      body = readFileSync(join(directory, entry.name), 'utf8')
    } catch {
      report('unreadable-dist-file', path)
      continue
    }
    for (const [rule, matches] of rules) {
      if (matches(body)) report(rule, path)
    }
  }
}

scan(output)
if (!process.exitCode) console.log('Public bundle contains application assets only.')
