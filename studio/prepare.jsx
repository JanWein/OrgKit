import React, { useState } from 'react'
import { Download, PackageCheck } from 'lucide-react'
import { api, download } from './model'
import './prepare.css'

export default function Prepare({ root, inputs, upgrade, close }) {
  const [name, setName] = useState(root.name)
  const [version, setVersion] = useState(root.version)
  const [error, setError] = useState('')
  const [release, setRelease] = useState()
  const [busy, setBusy] = useState(false)
  const [reviewed, setReviewed] = useState(false)
  async function check(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      setRelease(await api('prepare', { root: { ...root, name, version }, inputs, upgrade }))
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
          <p>
            Prepare a copy for another organization. This checks every dependency and leaves your working
            draft unchanged.
          </p>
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
          {error && <p role="alert">{error}</p>}
        </div>
        <footer>
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy}>
            <PackageCheck />
            Review release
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
          {release.dependencies} dependency requests pinned by version, digest and signer. Consumers
          supply their own connections and grants.
        </p>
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
