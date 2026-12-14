import { validSuiteBindings } from '../core/check-template.js'

// Studio receives verified records from the operator's catalog. Check the
// response shape before displaying an identity or offering a test template.
const reference = /^[a-z][a-z0-9-]{0,47}\/[a-z][a-z0-9-]{0,47}@(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/
const digest = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
export const portName = (value) => typeof value === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(value)

export function signedRecord(ref, record) {
  return typeof ref === 'string' && reference.test(ref) && digest(record.sha256) && digest(record.signer)
}

export function validSuiteSources(outputs) {
  return (
    outputs.every(
      ({ component, port, suiteSource }) =>
        suiteSource === undefined ||
        (signedRecord(suiteSource?.harness, suiteSource) &&
          portName(suiteSource.port) &&
          (suiteSource.target === undefined ||
            (typeof component === 'string' && reference.test(component) && portName(port)))),
    ) && validSuiteBindings(outputs)
  )
}
