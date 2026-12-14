import React, { useEffect, useRef, useState } from 'react'
import { Download, PackageCheck } from 'lucide-react'
import BehaviorChecks from './checklist'
import Harnesses from './harnesses'
import { api, download } from './model'
import './prepare.css'

function reviewedPorts(root, release) {
  const ports = release.parentPorts
  const required = Object.entries(root.requires)
  return (
    ports &&
    Object.keys(ports).length === required.length &&
    required.every(([port, request]) => {
      const preview = ports[port]
      return (
        preview?.request === request &&
        release.manifest?.requires?.[port] === request &&
        typeof preview.ref === 'string' &&
        /^[a-f0-9]{64}$/.test(preview.sha256) &&
        /^[a-f0-9]{64}$/.test(preview.signer)
      )
    })
  )
}

function ParentPorts({ release }) {
  const pins = release.manifest.metadata['orgkit.dependencies'].selections
  return (
    <section className="parent-ports" aria-label="Required parent ports">
      <h4>Required parent ports</h4>
      <p>
        This part cannot be deployed on its own. A parent blueprint must connect each port to a
        compatible output. The catalog matches below are previews. They do not pin the parent's choices.
      </p>
      {Object.entries(release.parentPorts).map(([port, preview]) => (
        <div className="design-row" key={port}>
          <b>$parent.{port}</b> · {preview.request}
          <div>Catalog preview · {preview.ref}</div>
          <details>
            <summary>Preview identity for {port}</summary>
            <div>SHA-256 · {preview.sha256}</div>
            <div>Signer · {preview.signer}</div>
          </details>
        </div>
      ))}
      <details className="part-pins">
        <summary>Pinned dependencies</summary>
        {Object.entries(pins).map(([request, pin]) => (
          <div className="design-row" key={request}>
            <b>{request}</b> → {pin.version}
            <div>SHA-256 · {pin.sha256}</div>
            <div>Signer · {pin.signer}</div>
          </div>
        ))}
      </details>
    </section>
  )
}

function DesignReview({ release, canPlanChecks, searchRoot }) {
  const { parameters, resources, workflows } = release
  return (
    <div className="design-review">
      <div className="design-scope">
        <h3>Design review</h3>
        <p>
          Studio pinned dependencies from the approved catalog, respecting nested blueprint pins. This
          static check uses no deployment plan, lock or runtime inputs.
        </p>
        <p>
          Access to providers, actions, routes and secrets remains unchecked. This review grants no
          permissions. An operator must review a deployment plan before use.
        </p>
      </div>
      {release.parentPorts && <ParentPorts release={release} />}
      <h4>Required inputs</h4>
      {parameters.length ? (
        <ul className="design-inputs">
          {parameters.map((key) => (
            <li key={key}>{key}</li>
          ))}
        </ul>
      ) : (
        <p>No required blueprint inputs.</p>
      )}
      <h4>Resources and providers</h4>
      {!resources.length && <p>No resources.</p>}
      {resources.map((resource) => {
        const bindings = Object.entries(resource.bindings)
        const provides = Object.entries(resource.provides)
        return (
          <div className="design-row" key={resource.id}>
            <b>{resource.id}</b> · {resource.package}@{resource.version}
            <div>Provider · {resource.provider}</div>
            {bindings.length + provides.length > 0 && (
              <details>
                <summary>Ports and bindings</summary>
                {provides.map(([port, contract]) => (
                  <div key={port}>
                    Provides {port} · {contract}
                  </div>
                ))}
                {bindings.map(([slot, source]) => (
                  <div key={slot}>
                    {slot} → {source.id}.{source.port} · {source.contract}
                  </div>
                ))}
              </details>
            )}
          </div>
        )
      })}
      <h4>Workflows</h4>
      {!workflows.length && <p>No workflows.</p>}
      {workflows.map((flow) => (
        <div className="design-row" key={flow.name}>
          <b>{flow.name}</b> · {flow.approval ? 'Approval required' : 'Automatic'}
          <div>
            {flow.on} → {flow.invoke}
          </div>
        </div>
      ))}
      {canPlanChecks === true && (
        <BehaviorChecks checklist={release.checklist}>
          {searchRoot && <Harnesses release={release} root={searchRoot} />}
        </BehaviorChecks>
      )}
    </div>
  )
}

export default function Prepare({
  root,
  inputs,
  upgrade,
  close,
  canDesign,
  canPlanChecks,
  canFindHarnesses,
  startWithDesign,
  part,
}) {
  const [design, setDesign] = useState(canDesign && (part || startWithDesign))
  const [name, setName] = useState(root.name)
  const [version, setVersion] = useState(root.version)
  const [error, setError] = useState('')
  const [release, setRelease] = useState()
  const [searchRoot, setSearchRoot] = useState()
  const [busy, setBusy] = useState(false)
  const [reviewed, setReviewed] = useState(false)
  const alert = useRef()
  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: 'nearest' })
  }, [error])
  async function check(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const copy = { ...root, name, version }
      if (design) {
        // Keep the submitted design separate from the newly pinned release.
        const search = !part && canFindHarnesses === true
        const submitted = search ? structuredClone(copy) : copy
        const request = { root: submitted }
        if (part) request.part = true
        else if (canPlanChecks === true) request.includeChecks = true
        const result = await api('design', request)
        if (result.scope !== 'design' || result.published !== false)
          throw new Error('Expected an unpublished design review.')
        if (part && !reviewedPorts(copy, result))
          throw new Error('Expected a preview for every required parent port.')
        setSearchRoot(search ? submitted : undefined)
        setRelease(result)
      } else setRelease(await api('prepare', { root: copy, inputs, upgrade }))
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  if (!release)
    return (
      <form onSubmit={check}>
        <div className="body parameters shipping">
          {canDesign && (
            <fieldset disabled={busy} className="release-scope">
              <legend>Review mode</legend>
              <div>
                {[false, true].map((designOnly) => (
                  <label key={String(designOnly)}>
                    <input
                      type="radio"
                      name="scope"
                      disabled={part && !designOnly}
                      checked={design === designOnly}
                      onChange={() => {
                        setDesign(designOnly)
                        setError('')
                      }}
                    />
                    {designOnly ? 'Design only' : 'Deployment plan'}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {part ? (
            <p>
              This blueprint part requires a parent and cannot be deployed on its own. Review the
              required ports and nested dependencies against the approved catalog. Studio sends defaults
              and inline values without runtime inputs or a deployment lock.
            </p>
          ) : design ? (
            <p>
              Check the blueprint against the approved catalog without provider grants. Studio sends the
              blueprint with its defaults and inline values, omitting runtime inputs and deployment
              locks.
            </p>
          ) : (
            <p>
              Prepare a copy for another organization. This checks every dependency and leaves your
              working draft unchanged.
            </p>
          )}
          <label>
            Publisher and name
            <input required value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
          </label>
          <label>
            Release version
            <input
              required
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              disabled={busy}
            />
          </label>
          <p>Signing and publishing happen outside Studio. Use a namespace you control.</p>
          {error && (
            <p role="alert" ref={alert}>
              {error}
            </p>
          )}
        </div>
        <footer>
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy}>
            <PackageCheck />
            {part ? 'Review blueprint part' : design ? 'Review design' : 'Review release'}
          </button>
        </footer>
      </form>
    )
  const filename = name.split('/')[1] + '-' + version + '.json'
  return (
    <>
      <div className="body shipping">
        <h3>
          {name}@{version}
        </h3>
        <p>
          {release.dependencies} dependency {release.dependencies === 1 ? 'request' : 'requests'} pinned
          by version, digest and signer. Consumers supply their own connections and grants.
        </p>
        {design && (
          <DesignReview
            release={release}
            canPlanChecks={!part && canPlanChecks}
            searchRoot={canFindHarnesses === true && searchRoot}
          />
        )}
        {release.inspect.length > 0 && (
          <section>
            <b>Check these values before sharing</b>
            {release.inspect.map((path) => (
              <div key={path}>{path}</div>
            ))}
          </section>
        )}
        <details>
          <summary>Inspect complete release JSON</summary>
          <pre>{JSON.stringify(release.manifest, null, 2)}</pre>
        </details>
        <h3>Sign locally after review</h3>
        <p>Use your own registry and key paths. No key is sent to Studio.</p>
        <code>
          orgkit publish {filename} ./registry --key ./publisher.key --review {release.review}
        </code>
        <label className="write-confirm">
          <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />I
          checked the release for confidential data.
        </label>
      </div>
      <footer>
        <button
          className="secondary"
          onClick={() => {
            setReviewed(false)
            setSearchRoot(undefined)
            setRelease(null)
          }}
        >
          Back
        </button>
        <button
          className="primary"
          disabled={!reviewed}
          onClick={() => download(release.manifest, filename)}
        >
          <Download />
          Download release
        </button>
      </footer>
    </>
  )
}
