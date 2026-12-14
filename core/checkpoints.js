// A source that advances independently of downstream writes needs a receipt for
// the whole graph. Store the request IDs and a digest, never the source value.
import { digest, ensure } from './io.js'
import { checkCheckpointSource } from './compose.js'
import { executionPin } from './registry.js'

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const hash = /^[a-f0-9]{64}$/
export function validSourceOperation(record) {
  const { operationId, priorOperationId } = record
  return (
    typeof operationId === 'string' &&
    uuid.test(operationId) &&
    Object.hasOwn(record, 'priorOperationId') &&
    (priorOperationId === null ||
      (typeof priorOperationId === 'string' && uuid.test(priorOperationId))) &&
    operationId !== priorOperationId
  )
}

export const checkpointed = (grant, name) => grant.checkpointSources?.includes(name) === true

export function checkStoredCheckpoint(r, grant) {
  const active = checkpointed(grant, r.package)
  const stored = r.checkpoint !== undefined || r.checkpointPlan !== undefined
  ensure(active === stored, 'Source checkpoint policy changed for ' + r.id)
  if (!stored) return
  ensure(r.sourceGrant === sourceGrant(grant), 'Checkpoint source grant changed for ' + r.id)
  const ready = r.phase === 'ready'
  const record = ready ? r.checkpoint : r
  ensure(
    hash.test(r.sourcePin) &&
      record &&
      (ready
        ? r.checkpointPlan === undefined && r.operationId === undefined && hash.test(record.observation)
        : r.phase === 'pending' &&
          !r.checkpoint &&
          hash.test(r.checkpointPlan) &&
          (r.observation === undefined || hash.test(r.observation))) &&
      validSourceOperation(record) &&
      typeof r.sourceStream === 'string' &&
      uuid.test(r.sourceStream) &&
      (ready || record.priorOperationId !== null
        ? hash.test(r.sourceReceipt)
        : r.sourceReceipt === undefined) &&
      (record.previousVersion === null || record.previousVersion === r.version),
    'Invalid source checkpoint for ' + r.id,
  )
}

export function sourceGrant(grant) {
  return digest([
    grant.runner,
    executionPin(grant),
    grant.connection,
    grant.origin,
    grant.secrets,
    grant.secretFiles,
  ])
}

export function sourcePin(catalog, grant, step) {
  // Match author, configuration and operator-selected destination independently
  // of the workflows which may be replaced by a reviewed deployment.
  const key = step.package + '@' + step.version
  const record = catalog.packages.get(key)
  return digest([
    step.id,
    key,
    record.sha256,
    record.signer,
    step.provider,
    sourceGrant(grant),
    step.inputs,
    Object.entries(step.provides).map(([port, ref]) => [
      port,
      ref,
      catalog.packages.get(ref).sha256,
      catalog.packages.get(ref).signer,
    ]),
  ])
}

export function reviewCheckpoint(catalog, grant, step, prior, moves, planDigest) {
  const active = checkpointed(grant, step.package)
  ensure(active === !!step.checkpointSource, 'Source checkpoint grant changed for ' + step.id)
  if (prior) checkStoredCheckpoint(prior, grant)
  if (!active) return
  ensure(step.durableApply && !prior?.storageId, 'Checkpoint source requires durable, fixed storage')
  checkCheckpointSource(catalog, grant, step, moves)
  if (!prior) return 'start'
  ensure(
    prior.sourcePin === sourcePin(catalog, grant, step),
    'Checkpoint source identity changed for ' + step.id + '. Use a new resource for a new source.',
  )
  if (prior.checkpoint) return 'hold'
  ensure(
    prior.checkpointPlan === planDigest,
    'Finish the previous plan before changing an unfinished source checkpoint for ' + step.id,
  )
  return 'retry'
}

// Durable sources must reproduce the last completed request verbatim. Validate
// both outputs and events, including any previously observed pending result.
export function checkObservation(id, prior, result) {
  const events = result.events === undefined ? [] : result.events
  ensure(Array.isArray(events) && events.length <= 100, 'Expected at most 100 events')
  const value = digest([result.outputs, events])
  if (prior?.observation !== undefined)
    ensure(value === prior.observation, 'Source observation changed on replay for ' + id)
  return value
}

// A held source may not have been written to the journal at all. A durable
// consumer can still be retrying that value after a waiting job was resolved.
export function holdPendingInputs(blocked, steps, resources) {
  const pending = new Set(resources.filter((r) => r.phase === 'pending').map((r) => r.id))
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i]
    if (!pending.has(s.id)) continue
    if (s.checkpointSource) blocked.add(s.id)
    for (const binding of Object.values(s.bindings)) pending.add(binding.id)
  }
}
