// SPDX-License-Identifier: MIT
import { createPrivateKey, createPublicKey } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { digest, ensure, parse, sha } from './json.mjs'

const header = { alg: 'Ed25519', typ: 'application/vnd.in-toto+json' }
const jose = (runtime) => createRequire(join(runtime, 'package.json'))('jose')

export function planFor(
  review,
  suite,
  { suiteDigest, contractsDigest, checker, container, version, revision },
) {
  const [name, ref] = [review.component, review.componentDigest]
  const cases = suite.cases.map((item) => ({
    id: item.id,
    steps: item.steps.map(({ id, request, reject }) => {
      const step = { id, op: request.op, outcome: reject ? 'reject' : 'accept' }
      if (request.op === 'invoke') {
        const { port, action } = request
        const { effect } = review.actions.find((a) => a.port === port && a.action === action)
        Object.assign(step, { port, action, effect })
      }
      return step
    }),
  }))
  const statement = {
    _type: 'https://in-toto.io/Statement/v1',
    predicateType: 'https://github.com/JanWein/OrgKit/blob/main/examples/adapter-checks/README.md#v1',
    subject: [
      { name, digest: { sha256: ref } },
      { name: 'adapter', digest: { sha256: review.inventory } },
    ],
    predicate: {
      source: review.source,
      ...(revision && { revision }),
      contracts: contractsDigest,
      suite: suiteDigest,
      checker,
      runtime: version,
      language: review.language,
      entry: review.entry,
      environment: container || 'native',
      cases,
    },
  }
  return { approval: digest(statement), statement }
}

export function reportFor(plan, completed = new Date().toISOString()) {
  const { statement } = plan
  return { ...statement, predicate: { ...statement.predicate, completed } }
}

function match(plan, report) {
  const completed = report?.predicate?.completed
  const time = Date.parse(completed)
  ensure(
    typeof completed === 'string' &&
      Number.isFinite(time) &&
      new Date(time).toISOString() === completed &&
      time <= Date.now() + 60_000 &&
      time >= Date.now() - 30 * 86400_000,
    'Expired or invalid completion time',
  )
  ensure(
    plan.approval === digest(plan.statement) && isDeepStrictEqual(report, reportFor(plan, completed)),
    'Report differs from the approved adapter, suite or execution profile',
  )
}

// Signing always checks the *current* plan on the verifier machine. No provider
// is invoked by endorse or verify. Trust in that signer is an operator decision.
export async function endorse(runtime, plan, report, privateBytes) {
  match(plan, report)
  const key = createPrivateKey(privateBytes)
  ensure(key.asymmetricKeyType === 'ed25519', 'Expected an Ed25519 signing key')
  const { FlattenedSign } = jose(runtime)
  return new FlattenedSign(Buffer.from(JSON.stringify(report))).setProtectedHeader(header).sign(key)
}

export async function verify(runtime, plan, proof, publicBytes) {
  const pem = publicBytes.toString('utf8').trim().replaceAll('\r\n', '\n')
  const body = /^-----BEGIN PUBLIC KEY-----\n([A-Za-z0-9+/\n]+={0,2})\n-----END PUBLIC KEY-----$/.exec(
    pem,
  )
  ensure(body, 'Expected one Ed25519 public key')
  const key = createPublicKey(pem)
  const spki = key.export({ type: 'spki', format: 'der' })
  ensure(
    key.asymmetricKeyType === 'ed25519' && body[1].replaceAll('\n', '') === spki.toString('base64'),
    'Expected an Ed25519 public key',
  )
  ensure(
    proof && isDeepStrictEqual(Object.keys(proof).sort(), ['payload', 'protected', 'signature']),
    'Expected a flattened JWS',
  )
  for (const field of Object.values(proof))
    ensure(
      typeof field === 'string' &&
        /^[a-zA-Z0-9_-]+$/.test(field) &&
        Buffer.from(field, 'base64url').toString('base64url') === field,
      'Expected canonical JWS encoding',
    )
  ensure(
    isDeepStrictEqual(parse(Buffer.from(proof.protected, 'base64url')), header),
    'Unexpected JWS header',
  )
  const { flattenedVerify } = jose(runtime)
  const { payload } = await flattenedVerify(proof, key, { algorithms: ['Ed25519'] })
  const report = parse(payload)
  ensure(
    Buffer.from(JSON.stringify(report)).equals(Buffer.from(payload)),
    'Expected compact UTF-8 evidence',
  )
  match(plan, report)
  return { verified: true, verifier: sha(spki), approval: plan.approval }
}
