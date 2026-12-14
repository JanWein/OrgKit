import React from 'react'
import { Download } from 'lucide-react'
import { checkTemplate } from '../core/check-template.js'
import { validSuiteSources } from './check-identity'
import { download } from './model'

function SuiteSource({ source }) {
  return (
    <div role="region" aria-label="Signed suite source" className="suite-source">
      <b>Signed suite source</b>
      <p>
        {source.target
          ? 'The operator selected this suite for one output of this component version. Other implementations need their own selection.'
          : 'The operator selected this signed test blueprint to supply a suite separately from the capability contract. The signature identifies the publisher.'}{' '}
        Passing the checks still requires independent evidence.
      </p>
      <dl>
        {source.target && (
          <>
            <dt>Target output</dt>
            <dd>{source.target}</dd>
          </>
        )}
        <dt>Test blueprint</dt>
        <dd>{source.harness}</dd>
        <dt>Suite export</dt>
        <dd>{source.port}</dd>
        <dt>SHA-256</dt>
        <dd>{source.sha256}</dd>
        <dt>Signer</dt>
        <dd>{source.signer}</dd>
      </dl>
    </div>
  )
}

function CheckOutput({ output }) {
  const { component, port, status, caseCount, suiteSource } = output
  const label = {
    pending: 'Evidence needed',
    'missing-suite': 'Missing suite',
    'invalid-suite': 'Invalid suite',
  }[status]
  return (
    <details className="check-output">
      <summary>
        <b>{component}</b> · {port}
        <span>
          {caseCount} {caseCount === 1 ? 'case' : 'cases'} · {label}
          {suiteSource && ' · Signed suite'}
        </span>
      </summary>
      <dl>
        <dt>Contract</dt>
        <dd>{output.contract}</dd>
        <dt>Provider</dt>
        <dd>{output.provider}</dd>
        <dt>Instances</dt>
        <dd>{output.instances.join(', ')}</dd>
        <dt>Export names</dt>
        <dd>{output.exports.join(', ') || 'None'}</dd>
        <dt>Test values</dt>
        <dd>{output.fixtures.join(', ') || 'None'}</dd>
        <dt>Reads in suite</dt>
        <dd>{output.readActions.join(', ') || 'None'}</dd>
        <dt>Test writes separately</dt>
        <dd>{output.writeActions.join(', ') || 'None'}</dd>
      </dl>
      {suiteSource && <SuiteSource source={suiteSource} />}
      {!suiteSource && status === 'pending' && output.exports.length !== 1 && (
        <p>Set the port in the template to the export name in your test blueprint.</p>
      )}
    </details>
  )
}

function plannedTemplate(checklist) {
  try {
    return checkTemplate(checklist)
  } catch {
    // Missing or unusable suites prevent a template, never a release review.
    return null
  }
}

function CheckRequirements({ checklist }) {
  const { outputs, untestable } = checklist
  const missing = outputs.filter((row) => row.status === 'missing-suite').length
  const invalid = outputs.filter((row) => row.status === 'invalid-suite').length
  const template = plannedTemplate(checklist)
  return (
    <>
      <p>
        Instances of the same component version share one check per output. Studio lists the requirements
        without running tests or verifying evidence.
      </p>
      <p className="check-counts">
        {outputs.length} {outputs.length === 1 ? 'output' : 'outputs'} · {missing} missing{' '}
        {missing === 1 ? 'suite' : 'suites'} · {invalid} invalid {invalid === 1 ? 'suite' : 'suites'}
      </p>
      {outputs.map((output) => (
        <CheckOutput key={output.component + '#' + output.port} output={output} />
      ))}
      {untestable.length > 0 && (
        <p>These components have no outputs to check. {untestable.join(', ')}</p>
      )}
      <p>
        {template
          ? 'Complete the template locally with your test blueprints and independently reviewed evidence.'
          : 'The template requires a valid behavior suite for every output and at least one output per component.'}
      </p>
      <button
        type="button"
        className="secondary"
        disabled={!template}
        onClick={() => download(template, 'checks-template.json')}
      >
        <Download aria-hidden="true" />
        Download checks template
      </button>
    </>
  )
}

export default function BehaviorChecks({ checklist, children }) {
  if (!checklist) return null
  return (
    <section aria-label="Behavior checks" className="behavior-checks">
      <h4>Behavior checks</h4>
      {checklist.unavailable ? (
        <p>This design is too large to list behavior checks. You can still review the release.</p>
      ) : !validSuiteSources(checklist.outputs) ? (
        <p role="alert">Invalid suite source. You can still review the release.</p>
      ) : (
        <>
          <CheckRequirements checklist={checklist} />
          {children}
        </>
      )}
    </section>
  )
}
