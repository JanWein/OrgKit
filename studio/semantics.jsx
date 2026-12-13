import React, { useEffect, useState } from 'react'
import { ArrowRight, Download, GitMerge, Layers, ShieldCheck } from 'lucide-react'
import { api, download } from './model'
import './semantics.css'

function Claims({ claims }) {
  if (!claims.length) return <p>No domain mapping for this release.</p>
  return claims.map((c) => (
    <div key={c['@id']} className="claim">
      <strong>{c.scope === 'publisher' ? 'Publisher' : 'Blueprint'} mapping</strong>
      <div>{c.meaning}</div>
      {Object.entries(c['@graph'][0])
        .filter(([k]) => !k.startsWith('@'))
        .map(([rel, targets]) => (
          <div key={rel}>
            <b title={rel}>{rel.split(/[#/:]/).pop()}</b> {targets.map((t) => t['@id']).join(', ')}
          </div>
        ))}
      {c.fields.map((f) => (
        <div key={f.name}>
          <b>{f.name}</b> → {f.predicate}
        </div>
      ))}
    </div>
  ))
}

function View({ m }) {
  const pkgs = new Map(m.packages.map((p) => [p['@id'], p]))
  const systems = new Map(m.systems.map((s) => [s['@id'], s.path]))
  const ref = (id) => pkgs.get(id).ref
  return (
    <>
      <div className="design-stats">
        <span>
          <Layers />
          {m.systems.length} systems
        </span>
        <span>
          <GitMerge />
          {m.flows.length} data flows
        </span>
        <span>
          <ShieldCheck />
          {m.workflows.filter((w) => w.approval).length} approval steps
        </span>
      </div>
      <p>
        Planned connections in {m.title}. Contracts describe possible actions. Access depends on the
        deployed policy and your role.
      </p>
      {m.warnings.map((msg) => (
        <p key={msg} role="alert">
          {msg}
        </p>
      ))}
      {!!m.workflows.length && (
        <>
          <h3>Workflow approvals</h3>
          {m.workflows.map((w) => (
            <div className="design-flow" key={w.name}>
              <div>
                <strong>{w.name}</strong> · {w.approval ? 'Review required' : 'Automatic'}
              </div>
              <div>
                {w.on} → {w.invoke}
              </div>
              {w.fields.map((f) => (
                <div key={f.to}>
                  {f.from} → {f.to}
                </div>
              ))}
            </div>
          ))}
        </>
      )}
      {!!m.flows.length && (
        <>
          <h3>Data flows</h3>
          {m.flows.map((f) => (
            <section className="design-flow" key={f.target + '.' + f.input}>
              <div>
                <b>
                  {systems.get(f.source)}.{f.output}
                </b>
                <ArrowRight aria-label="to" />
                <b>
                  {systems.get(f.target)}.{f.input}
                </b>
              </div>
              <span>{ref(f.standard)}</span>
            </section>
          ))}
        </>
      )}
      {!!m.matches.length && (
        <>
          <h3>Shared field meanings</h3>
          <p>
            Check units and identifiers before connecting fields. A shared term alone cannot establish
            compatibility.
          </p>
          {m.matches.map((match) => (
            <section className="design-match" key={match.predicate}>
              <strong>{match.predicate}</strong>
              {match.fields.map((f) => (
                <div key={f.assertion + f.name}>
                  {ref(f.standard)} · <b>{f.name}</b> ({f.datatype})
                </div>
              ))}
              {!match.sameType && <b>Different data types</b>}
            </section>
          ))}
        </>
      )}
      <h3>Business objects and contracts</h3>
      {m.contracts.map((c) => {
        const claims = m.assertions.filter((a) => a.standard === c.standard)
        return (
          <details key={c.standard}>
            <summary>
              {pkgs.get(c.standard).title} · {ref(c.standard)}
            </summary>
            <Claims claims={claims} />
            <p>Output · {c.cardinality}</p>
            {c.fields.map((f) => (
              <div key={f.name}>
                {f.name} · {f.datatype}
                {f.required ? '' : ' · optional'}
              </div>
            ))}
            {c.actions.map((a) => (
              <div key={a.name}>
                Action · {a.name} · {a.effect === 'unspecified' ? 'effect unspecified' : a.effect}
              </div>
            ))}
            {c.events.map((e) => (
              <div key={e}>Event · {e}</div>
            ))}
          </details>
        )
      })}
      <h3>Systems and releases</h3>
      {m.systems.map((s) => (
        <div key={s.path}>
          <b>{s.path}</b> · {ref(s.package)} · {s.runner}
        </div>
      ))}
      <details>
        <summary>Package digests and signers</summary>
        {m.packages.map((p) => (
          <div key={p.ref} className="claim">
            <b>{p.ref}</b>
            <div>SHA-256 · {p.sha256}</div>
            <div>Signer · {p.signer}</div>
          </div>
        ))}
      </details>
    </>
  )
}

export default function OperatingModel({ root, inputs, upgrade, close }) {
  const [m, setModel] = useState()
  const [error, setError] = useState()
  useEffect(() => {
    let current = true
    api('model', { root, inputs, upgrade })
      .then((value) => {
        if (current) setModel(value)
      })
      .catch((e) => {
        if (current) setError(e.message)
      })
    return () => {
      current = false
    }
  }, [root, inputs, upgrade])
  return (
    <>
      <div className="body design">
        {error ? <p role="alert">{error}</p> : m ? <View m={m} /> : <p role="status">Reading design…</p>}
      </div>
      <footer>
        {m && (
          <button className="secondary" onClick={() => download(m, root.name.split('/')[1] + '.jsonld')}>
            <Download />
            Download JSON-LD
          </button>
        )}
        <button className="primary" onClick={close}>
          Done
        </button>
      </footer>
    </>
  )
}
