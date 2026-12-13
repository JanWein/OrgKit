import { failure } from './provider.mjs'

// Each operation starts a new process. Store resource state in the working directory.
// Keep credentials out of outputs, events, summaries and public error messages.
export async function apply(request) {
  // Return outputs for every provided port. Only apply can also emit declared events.
  throw failure('Apply not implemented')
}

export async function status(request) {
  return { healthy: false }
}

export async function destroy(request) {
  // Only remove owned state. Repeated teardown must be safe.
  throw failure('Destroy not implemented')
}

export async function snapshot(request) {
  // Check request.port and request.contract, then return { snapshot: value } without changing state.
  throw failure('Snapshot not implemented')
}

export async function invoke(request) {
  // Select by request.port and request.action. Return the action value directly.
  // Deduplicate workflow effects by request.delivery before confirming success.
  throw failure('Action not implemented')
}
