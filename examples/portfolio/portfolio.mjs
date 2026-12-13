// SPDX-License-Identifier: MIT
// Persistent local IT portfolio. No credentials in configuration or CLI arguments.
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  stat,
  unlink,
  writeFile,
  rmdir,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { attach, install } from './install.mjs'
import { checkRuntime, client, demoRepository, runtime, withHub } from './runtime.mjs'
import { receive, share } from './exchange.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const {
  values,
  positionals: [cmd, path, input, ...extra],
} = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: 'boolean' },
    review: { type: 'string' },
    from: { type: 'string' },
    publisher: { type: 'string' },
    sha256: { type: 'string' },
    'stdio-lifetime': { type: 'boolean' },
  },
})
const stop = new AbortController()
function check(ok, msg) {
  if (!ok) throw new Error(msg)
}
const hash = (value) => createHash('sha256').update(value).digest('hex')
const read = async (f) => {
  const info = await stat(f)
  check(info.isFile() && info.size < 1048576, 'Expected a JSON file smaller than 1 MiB.')
  const bytes = await readFile(f)
  check(bytes.length < 1048576, 'JSON file too large.')
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
}
const save = (f, x) =>
  writeFile(f, typeof x === 'string' ? x : JSON.stringify(x, null, 2) + '\n', {
    mode: 0o600,
    flag: 'wx',
  })
const slug = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/
const sample = join(here, 'sample.json')
function validate(teams) {
  check(
    Array.isArray(teams) && teams.length >= 1 && teams.length <= 12,
    'Supply one to twelve projects.',
  )
  const ids = new Set(['constructor', 'prototype'])
  const names = new Set()
  for (const t of teams) {
    check(
      t && Object.keys(t).sort().join(',') === 'id,project,report,repository',
      'Each project needs id, project, repository and report.',
    )
    check(
      typeof t.id === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(t.id) && !ids.has(t.id),
      'Invalid or duplicate team ID.',
    )
    check(
      typeof t.project === 'string' && slug.test(t.project) && !names.has(t.project),
      'Invalid or duplicate project code. Use 1–48 letters, digits, dots, underscores or hyphens, starting with a letter or digit.',
    )
    ids.add(t.id)
    names.add(t.project)
  }
  return teams
}
async function fromPortfolio(f) {
  const doc = await read(f)
  check(
    doc.kind === 'Blueprint' && doc.name === 'werkstatt/portfolio' && doc.nodes,
    'Expected a portfolio blueprint.',
  )
  // Project identifiers are the only user input. Do not copy any executable content or routes.
  return validate(
    Object.entries(doc.nodes).map(([id, node]) => ({
      id,
      project: node?.inputs?.kennung,
      repository: '',
      report: '',
    })),
  )
}
const local = (p) =>
  typeof p === 'string' &&
  isAbsolute(p) &&
  !/[\u0000-\u001f]/.test(p) &&
  (process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(p))
async function selected(file) {
  const data = await read(file)
  check(data && Object.keys(data).join() === 'teams', 'Expected a JSON object with a teams array.')
  const teams = validate(data.teams)
  const files = new Set()
  for (const team of teams) {
    for (const key of ['repository', 'report']) {
      const p = team[key]
      check(local(p), 'Use absolute local paths.')
      const target = await realpath(p)
      check(local(target), 'Only local paths are accepted.')
      const info = await stat(target, { bigint: true })
      check(
        key === 'repository' ? info.isDirectory() : info.isFile() && info.size <= 4096n,
        'Specify a Git directory and an existing report file of at most 4 KiB.',
      )
      const identity = [info.dev, info.ino].join('/')
      check(!files.has(identity), 'Each project needs its own checkout and report.')
      files.add(identity)
      team[key] = target
    }
  }
  return teams
}

// Protect the reviewed checkout against accidental directory replacement.
// A Git worktree may point at a separate control directory via a .git file.
// Reports can be replaced atomically by the operator's CI writer.
async function checkoutIdentity(teams) {
  const identities = []
  for (const { repository } of teams) {
    const folder = await lstat(repository, { bigint: true })
    const meta = join(repository, '.git')
    const entry = await lstat(meta, { bigint: true })
    check(
      folder.isDirectory() && (entry.isDirectory() || (entry.isFile() && entry.size <= 4096n)),
      'Expected a Git working tree.',
    )
    const pointer = entry.isFile() ? hash(await readFile(meta)) : null
    identities.push([
      String(folder.dev),
      String(folder.ino),
      String(entry.dev),
      String(entry.ino),
      pointer,
    ])
  }
  return hash(JSON.stringify(identities))
}
function outside(base, target) {
  const path = relative(base, target)
  return isAbsolute(path) || path === '..' || path.startsWith('..' + sep)
}
async function destination(path, teams) {
  const dir = join(await realpath(dirname(path)), basename(path))
  check(
    local(dir) && teams.every((t) => outside(t.repository, dir)),
    'Choose a local directory outside the project repositories.',
  )
  return dir
}
function hubConfig({ root, policy }, teams, adopted = false) {
  const routes = {},
    actions = []
  for (const { id } of teams) {
    const prefix = (adopted ? 'source/' : '') + 'produkte/' + id
    const ticket = prefix + '/desk.queue.open',
      post = prefix + '/desk.channel.post'
    routes[prefix + '/check.result.passed->' + ticket] = 'review'
    routes[prefix + '/desk.queue.created->' + post] = 'review'
    actions.push(
      ticket,
      post,
      ...['head.current', 'result.current', 'queue.recent', 'channel.recent'].map(
        (k) => prefix + '.' + k,
      ),
    )
  }
  const identity = (tokenEnv, permissions, actions = []) => ({
    tokenEnv,
    projects: { betrieb: { permissions, actions } },
  })
  return {
    apiVersion: 'orgkit/hub-v1',
    host: '127.0.0.1',
    port: 0,
    storage: 'control',
    projects: { betrieb: { root, policy, routes, trustedLocal: true, dualControl: true } },
    identities: {
      planner: identity('PLANNER', ['catalog', 'plan', 'history']),
      operator: identity(
        'OPERATOR',
        ['deploy', 'deliveries', 'reconcile', 'status', 'catalog', 'history', 'events', 'audit'],
        actions,
      ),
    },
  }
}
async function create(dir, teams, demo, identities) {
  await mkdir(dir, { mode: 0o700 })
  if (demo) {
    const projects = []
    for (const team of teams) projects.push(await demoRepository(dir, team))
    teams = projects
    identities = await checkoutIdentity(teams)
  }
  const files = await install({ runtime, dir, run: client(dir), teams })
  return configure(dir, teams, demo, identities, files, false)
}
async function configure(dir, teams, demo, identities, files, adopted) {
  check(identities === (await checkoutIdentity(teams)), 'A checkout changed during installation.')
  const config = hubConfig(files, teams, adopted)
  const hub = join(dir, 'hub.json')
  await save(hub, config)
  await save(join(dir, 'Connections.json'), { teams })
  const signature = await seal(dir, identities)
  await save(join(dir, 'Stand.json'), { signature, demo, count: teams.length, identities })
  if (demo) {
    await withHub(dir, async ({ call, planner }) => {
      const plan = await call('plan', { root: await read(files.root), propose: true }, planner)
      check(plan.dualControl && plan.changes.length === teams.length * 4, 'Unexpected deployment plan.')
      const result = await call('apply', { review: plan.review })
      check(
        result.resources.every((r) => r.status === 'ready'),
        'Deployment incomplete.',
      )
      const { items } = await call('deliverypage')
      check(
        items.length === teams.length && items.every((j) => j.status === 'waiting'),
        'Check pending approvals.',
      )
      console.log(
        JSON.stringify({
          projects: teams.length,
          resources: result.resources.length,
          waiting: items.length,
          dir,
        }),
      )
    })
  } else console.log(JSON.stringify({ installed: true, deployed: false, dir, projects: teams.length }))
}

// Detect accidental configuration changes before reusing local state.
// The operating account owns this whole directory, including the checksum.
async function seal(dir, identities) {
  const files = [
    'hub.json',
    'Connections.json',
    'installation/betrieb.json',
    'installation/betrieb-policy.json',
    'installation/pakete.json',
  ]
  return hash(
    JSON.stringify([
      dir,
      identities,
      ...(await Promise.all(files.map(async (f) => hash(await readFile(join(dir, f)))))),
    ]),
  )
}
async function stored(dir) {
  const state = await read(join(dir, 'Stand.json'))
  check(
    state.signature === (await seal(dir, state.identities)),
    'Configuration changed. Restore the entire original folder and its configuration.',
  )
  return { ...state, ...(await read(join(dir, 'Connections.json'))) }
}
async function start(dir) {
  const state = await stored(dir)
  check(
    state.identities === (await checkoutIdentity(state.teams)),
    'Checkout identity changed. Restore the original checkout or review a new installation.',
  )
  process.once('SIGINT', () => stop.abort())
  process.once('SIGTERM', () => stop.abort())
  if (values['stdio-lifetime']) {
    process.stdin.once('end', () => stop.abort())
    process.stdin.resume()
  }
  try {
    await withHub(dir, async ({ url, planner, operator, exited }) => {
      const location = await mkdtemp(join(tmpdir(), 'OrgKit-Login-'))
      const card = join(location, 'login.txt')
      await save(
        card,
        [
          url,
          'Planner',
          planner,
          'Operator',
          operator,
          '',
          'betrieb · ' + state.count + ' projects',
          '',
        ].join('\n'),
      )
      try {
        if (stop.signal.aborted) return
        console.log('OrgKit Studio ' + url)
        console.log('Private login file ' + card)
        console.log('Choose betrieb. Stop with Ctrl+C to keep the portfolio for your next session.')
        await Promise.race([exited, once(stop.signal, 'abort')])
        check(stop.signal.aborted, 'Hub stopped unexpectedly.')
      } finally {
        await unlink(card).catch((e) => {
          if (e.code !== 'ENOENT') throw e
        })
        await rmdir(location)
      }
    })
  } finally {
    if (values['stdio-lifetime']) process.stdin.pause()
  }
}
const usage = [
  'OrgKit Portfolio 1.0.0 · Node.js 24 and Git',
  'node portfolio.mjs demo NEW_DIR [Portfolio.json]',
  'node portfolio.mjs template Portfolio.json Connections.json',
  'node portfolio.mjs init NEW_DIR Connections.json [--review DIGEST]',
  'node portfolio.mjs adopt NEW_DIR Connections.json --from OUTBOX --sha256 HASH --publisher FINGERPRINT [--review DIGEST]',
  'node portfolio.mjs start DIR',
  'node portfolio.mjs share DIR NEW_OUTBOX [--review DIGEST]',
  'Keep connections and local state private. Only share the reviewed outbox.',
].join('\n')
async function main() {
  if (values.help || !cmd) return console.log(usage)
  check(Number(process.versions.node.split('.')[0]) >= 24, 'Use Node.js 24.')
  check(
    !extra.length &&
      path &&
      (!values['stdio-lifetime'] || cmd === 'start') &&
      (values.review === undefined || ['init', 'adopt', 'share'].includes(cmd)) &&
      (cmd === 'adopt'
        ? values.from && values.sha256 && values.publisher
        : [values.from, values.sha256, values.publisher].every((v) => v === undefined)),
    usage,
  )
  const dir = resolve(path)
  if (cmd === 'template' && input) {
    await save(resolve(input), { teams: await fromPortfolio(dir) })
    return
  }
  await checkRuntime()
  if (cmd === 'demo')
    return create(await destination(dir, []), await fromPortfolio(input || sample), true)
  if (cmd === 'start' && !input) return start(await realpath(dir))
  if (cmd === 'share' && input) {
    const base = await realpath(dir)
    const { teams } = await stored(base)
    const target = await destination(resolve(input), teams)
    const result = await share({
      dir: base,
      run: client(base),
      destination: target,
      review: values.review,
    })
    console.log(
      JSON.stringify(
        {
          ...result,
          disclosure: 'Team IDs and project codes in this list are visible to the recipient.',
        },
        null,
        2,
      ),
    )
    return
  }
  if ((cmd === 'init' || cmd === 'adopt') && input) {
    const teams = await selected(input)
    const target = await destination(dir, teams)
    const identities = await checkoutIdentity(teams)
    if (cmd === 'adopt') {
      const { publisher, sha256 } = values
      const from = await realpath(resolve(values.from))
      check(
        local(from) && outside(from, target),
        'Choose a separate local destination outside the outbox.',
      )
      const request = { dir: target, teams, from, publisher, sha256 }
      const review = hash(JSON.stringify(['orgkit-portfolio/adopt-v1', request, identities]))
      if (values.review !== undefined) check(values.review === review, 'Adoption review changed.')
      const root = await receive({ ...request, commit: values.review !== undefined })
      if (!root) {
        console.log(
          JSON.stringify(
            {
              ...request,
              identities,
              root: 'werkstatt/betrieb@1.0.0',
              providerGrantsReceived: 0,
              review,
            },
            null,
            2,
          ),
        )
        return
      }
      const policy = await attach({ runtime, dir: target, run: client(target), teams })
      return configure(target, teams, false, identities, { root, policy }, true)
    }
    const review = hash(JSON.stringify(['orgkit-portfolio/1.0.0', target, teams, identities]))
    if (values.review === undefined) {
      console.log(JSON.stringify({ dir: target, teams, identities, review }, null, 2))
      return
    }
    check(values.review === review, 'Configuration or checkout changed. Review the installation again.')
    return create(target, teams, false, identities)
  }
  throw new Error(usage)
}
try {
  await main()
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
