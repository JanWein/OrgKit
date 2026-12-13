import React, { useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Download, Search, Layers, Plus, Trash2 } from 'lucide-react'
import { api, download } from './model'
import './recommend.css'

function needs(selected) {
  const outputs = {}
  for (const { ref: name } of selected) {
    const base = name.split('/')[1].split('@')[0].slice(0, 40)
    let id = base
    for (let i = 2; Object.hasOwn(outputs, id); i++) id = base + '-' + i
    outputs[id] = name
  }
  return outputs
}
export default function Requirements({ catalog, hub, accept, canSelectOutputs }) {
  const [title, setTitle] = useState('Proposed organization')
  const [chosen, setChosen] = useState([])
  const [term, setTerm] = useState('')
  const [max, setMax] = useState('12')
  const [mode, execution] = useState('')
  const [traits, setTraits] = useState('')
  const [prefer, preference] = useState('')
  const [allow, enable] = useState(false)
  const [result, show] = useState(null)
  const [selected, choose] = useState(0)
  const [busy, working] = useState(false)
  const [error, warn] = useState('')
  const candidates = catalog.filter((m) => m.kind === 'Capability')
  const options = candidates.filter((m) =>
    [m.title, m.name, m.version].join(' ').toLowerCase().includes(term.trim().toLowerCase()),
  )
  const choices = [
    ...new Set(catalog.filter((m) => ['Blueprint', 'Component'].includes(m.kind)).map((m) => m.name)),
  ].sort()
  const outputs = needs(chosen)
  const names = Object.keys(outputs)
  const outputSources = {}
  for (const [i, { source }] of chosen.entries()) {
    if (!source) continue
    const [pkg, port] = source.split('#')
    outputSources[names[i]] = { package: pkg, port }
  }
  function sources(ref) {
    const matches = new Set()
    for (const m of catalog) {
      if (!['Blueprint', 'Component'].includes(m.kind)) continue
      for (const [port, contract] of Object.entries(m.provides || {}))
        if (contract === ref) matches.add(m.name + '#' + port)
    }
    return [...matches].sort()
  }
  const labels = traits
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
  const request = {
    apiVersion: 'orgkit/requirements-v1',
    title: title.trim(),
    needs: outputs,
    ...(Object.keys(outputSources).length ? { outputSources } : {}),
    maxResources: Number(max),
    ...(mode ? { allowedExecution: [mode] } : {}),
    ...(prefer ? { prefer: [prefer] } : {}),
    requiredTraits: labels,
    allowWorkflows: allow,
  }
  async function submit(e) {
    e.preventDefault()
    if (busy) return
    if (labels.length > 16 || labels.some((t) => !/^[a-z][a-z0-9.-]{0,63}$/.test(t))) {
      warn('Choose up to 16 lowercase operator labels using letters, numbers, periods and hyphens.')
      return
    }
    working(true)
    warn('')
    try {
      const data = await api('recommend', request)
      choose(0)
      show(data)
    } catch (err) {
      warn(err.message)
    } finally {
      working(false)
    }
  }
  if (!result)
    return (
      <form onSubmit={submit}>
        <div className="body brief">
          <label>
            Organization name
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} required />
          </label>
          <h4>
            Required capabilities <small>{chosen.length} of 10</small>
          </h4>
          <input
            type="search"
            aria-label="Filter requirements"
            placeholder="Find capabilities"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
          <div className="capability-list">
            {!options.length && <p>No matching standards in your verified catalog.</p>}
            {options.map((m) => {
              const ref = m.name + '@' + m.version
              const checked = chosen.some((r) => r.ref === ref)
              return (
                <label key={ref}>
                  <input
                    type="checkbox"
                    checked={checked}
                    aria-label={ref}
                    disabled={chosen.length >= 10 && !checked}
                    onChange={() =>
                      setChosen(checked ? chosen.filter((r) => r.ref !== ref) : [...chosen, { ref }])
                    }
                  />
                  <span>
                    {m.title}
                    <small>{ref}</small>
                  </span>
                </label>
              )
            })}
          </div>
          {canSelectOutputs && chosen.length > 0 && (
            <details open={Object.keys(outputSources).length > 0 || undefined}>
              <summary>Choose output sources</summary>
              <small>Add an output for each source you need. Compatible outputs may be reused.</small>
              {chosen.map(({ ref, source }, i) => (
                <div className="output-choice" key={names[i]}>
                  <label>
                    <span>
                      {names[i]} · {ref}
                    </span>
                    <select
                      aria-label={'Source for ' + names[i]}
                      value={source || ''}
                      onChange={(e) =>
                        setChosen(
                          chosen.map((item, k) => (k === i ? { ref, source: e.target.value } : item)),
                        )
                      }
                    >
                      <option value="">Any compatible source</option>
                      {sources(ref).map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="secondary"
                    aria-label={'Add another ' + names[i]}
                    disabled={chosen.length >= 10}
                    onClick={() => setChosen([...chosen, { ref }])}
                  >
                    <Plus />
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    aria-label={'Remove output ' + names[i]}
                    onClick={() => setChosen(chosen.filter((_, k) => k !== i))}
                  >
                    <Trash2 />
                  </button>
                </div>
              ))}
            </details>
          )}
          <div className="brief-pair">
            <label>
              Maximum resources
              <input
                type="number"
                value={max}
                min="1"
                max="256"
                required
                onChange={(e) => setMax(e.target.value)}
              />
            </label>
            <label>
              Execution
              <select value={mode} onChange={(e) => execution(e.target.value)}>
                <option value="">All approved</option>
                <option value="native">Native only</option>
                <option value="container">Containers only</option>
                <option value="wasm">Wasm only</option>
                <option value="remote">Remote workers only</option>
              </select>
            </label>
          </div>
          <label>
            Preferred package
            <select value={prefer} onChange={(e) => preference(e.target.value)}>
              <option value="">No preference</option>
              {choices.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <details>
            <summary>Operator requirements</summary>
            <label>
              Required labels on every resource
              <input
                placeholder="self-hosted, open-source"
                value={traits}
                onChange={(e) => setTraits(e.target.value)}
              />
            </label>
            <small>Only labels reviewed by your operator count.</small>
            {hub && (
              <label className="include">
                <input type="checkbox" checked={allow} onChange={(e) => enable(e.target.checked)} />
                Include permitted workflows
              </label>
            )}
          </details>
          {error && <p role="alert">{error}</p>}
        </div>
        <footer>
          <button
            type="button"
            className="secondary"
            disabled={!chosen.length || !title.trim()}
            onClick={() => download(request, 'requirements.json')}
          >
            <Download />
            Requirements
          </button>
          <button className="primary" disabled={busy || !chosen.length || !title.trim()}>
            <Search />
            {busy ? 'Checking…' : 'Compare options'}
          </button>
        </footer>
      </form>
    )
  const solution = result.solutions[selected]
  return (
    <>
      <div className="body brief">
        <h3>{request.title}</h3>
        <small>
          {result.valid} valid · {result.checked} checked ·{' '}
          {result.truncated ? 'Search limit reached' : 'Bounded search'}
        </small>
        {!solution ? (
          <p role="status">
            No approved match found. Check the execution settings, required labels and available
            packages.
          </p>
        ) : (
          <>
            <label>
              Architecture
              <select value={selected} onChange={(e) => choose(Number(e.target.value))}>
                {result.solutions.map((s, i) => (
                  <option value={i} key={i}>
                    Option {i + 1} · {s.resources.length} resources · {Object.keys(s.root.nodes).length}{' '}
                    nodes
                  </option>
                ))}
              </select>
            </label>
            <section>
              <h4>
                <Layers />
                Selected packages
              </h4>
              {Object.entries(solution.root.nodes).map(([name, node]) => (
                <div key={name}>
                  {name} · {node.use}
                </div>
              ))}
              {Object.entries(solution.root.exports).map(([label, port]) => (
                <small key={label}>
                  {label} ← {port}
                </small>
              ))}
              {!!solution.preferred.length && <small>Includes {solution.preferred.join(', ')}</small>}
              {!!solution.unmetPreferences.length && (
                <small>
                  Preference unavailable in this option · {solution.unmetPreferences.join(', ')}
                </small>
              )}
            </section>
            <section>
              <h4>
                <Check />
                Execution and data flow
              </h4>
              {solution.resources.map((resource) => (
                <div key={resource.id}>
                  {resource.id} · {resource.package}@{resource.version}
                  <small>{[resource.execution, ...resource.traits].join(' · ')}</small>
                  {Object.entries(resource.bindings).map(([k, v]) => (
                    <small key={k}>
                      {v} → {resource.id}.{k}
                    </small>
                  ))}
                </div>
              ))}
              <small>{solution.workflows} workflows</small>
            </section>
            <p>
              Options favor preferred packages, then fewer resources and fewer nodes. Using one replaces
              this draft. Review inputs and changes before deployment.
            </p>
            <button className="link" onClick={() => download(solution.lock, 'selection.lock.json')}>
              <Download />
              Download lock
            </button>
          </>
        )}
        {!!result.diagnostics.length && (
          <details open={!solution}>
            <summary>Why other options were skipped</summary>
            {result.diagnostics.map((d) => (
              <div key={d}>{d}</div>
            ))}
          </details>
        )}
      </div>
      <footer>
        <button className="secondary" onClick={() => show(null)}>
          <ArrowLeft />
          Edit needs
        </button>
        {solution && (
          <button className="primary" onClick={() => accept(solution.root)}>
            Use blueprint
            <ArrowRight />
          </button>
        )}
      </footer>
    </>
  )
}
