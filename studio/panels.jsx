import React, { useEffect, useRef, useState } from 'react'
import {
  Search,
  Plus,
  ChevronDown,
  ChevronRight,
  ShieldCheck,
  X,
  Trash2,
  ArrowRightLeft,
  SlidersHorizontal,
  Unplug,
  ArrowUpRight,
  Copy,
  Box,
  Settings2,
} from 'lucide-react'
import { Tile, Button } from './canvas'
import { optionsFor, lookup } from './model'

export function Library({ catalog, add, onSources, sources, close }) {
  const [query, search] = useState('')
  const ref = useRef()
  const [closed, setClosed] = useState({})
  const found = catalog.filter(
    (m, i) =>
      ['Blueprint', 'Component'].includes(m.kind) &&
      catalog.findIndex((v) => m.name === v.name) === i &&
      [m.name, m.title, m.description, ...Object.values(m.provides || {})]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
  )
  useEffect(() => {
    const key = (e) => {
      if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(e.target.tagName)) {
        e.preventDefault()
        ref.current?.focus()
      }
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [])
  return (
    <aside className="library">
      <div className="panel-title">
        <h2>Library</h2>
        <Button title="Close library" className="icon mobile-action" onClick={close}>
          <X />
        </Button>
      </div>
      <div className="search">
        <Search />
        <input
          ref={ref}
          type="search"
          placeholder="Search library"
          aria-label="Search library"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {!query && <kbd>/</kbd>}
      </div>
      <div className="l-scroll">
        {['Component', 'Blueprint'].map((kind) => {
          const group = found
            .filter((m) => m.kind === kind)
            .sort((a, b) => a.title.localeCompare(b.title))
          if (!group.length) return null
          return (
            <section key={kind}>
              <button className="group" onClick={() => setClosed({ ...closed, [kind]: !closed[kind] })}>
                {closed[kind] ? <ChevronRight /> : <ChevronDown />}
                {kind}s <em>{group.length}</em>
              </button>
              {!closed[kind] &&
                group.map((m) => (
                  <button
                    key={m.name}
                    className="package"
                    title={m.description}
                    aria-label={'Add ' + m.title}
                    onClick={() => add(m)}
                  >
                    <Tile item={m} />
                    <span className="short">
                      <strong>{m.title}</strong>
                      <small>
                        {m.name.split('/')[0]} · v{m.version}
                      </small>
                    </span>
                    <Plus />
                  </button>
                ))}
            </section>
          )
        })}
        {!found.length && <p>No packages match your search.</p>}
      </div>
      <button className="sources" onClick={onSources}>
        <ShieldCheck />
        <span>
          {sources.length} verified {sources.length === 1 ? 'source' : 'sources'}
        </span>
        <ChevronRight />
      </button>
    </aside>
  )
}

export function Field({ spec, name, value, change }) {
  const [draft, setDraft] = useState(null)
  const [problem, setProblem] = useState('')
  const title = spec.title || name
  const complex = ['object', 'array', 'null'].includes(spec.type) || value?.$input
  let control
  if (complex)
    control = (
      <textarea
        rows={7}
        value={draft ?? JSON.stringify(value, null, 2) ?? ''}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft === null) return
          try {
            const v = JSON.parse(draft)
            change(v)
            setDraft(null)
            setProblem('')
          } catch {
            setProblem('Invalid JSON. Edit to apply changes.')
          }
        }}
      />
    )
  else if (spec.enum || spec.type === 'boolean') {
    const values = spec.enum || [true, false]
    control = (
      <select value={values.indexOf(value)} onChange={(e) => change(values[Number(e.target.value)])}>
        {value === undefined && (
          <option value="-1" disabled>
            Select a value
          </option>
        )}
        {values.map((v, i) => (
          <option value={i} key={i}>
            {String(v)}
          </option>
        ))}
      </select>
    )
  } else {
    const number = ['number', 'integer'].includes(spec.type)
    control = (
      <input
        type={number ? 'number' : 'text'}
        min={spec.minimum}
        max={spec.maximum}
        value={value ?? ''}
        onChange={(e) =>
          change(number && e.target.value !== '' ? Number(e.target.value) : e.target.value)
        }
      />
    )
  }
  return (
    <label>
      {title}
      {control}
      {problem && <small className="invalid">{problem}</small>}
    </label>
  )
}

export function Inspector({ root, catalog, id, close, edit, remove, duplicate, details }) {
  const [tab, setTab] = useState('Configure')
  const n = root.nodes[id],
    m = n && lookup(catalog, n.use)
  const versions = catalog.filter((entry) => entry.name === m?.name)
  const existing = Object.entries(m?.requires || {})
  const heading = (
    <div className="panel-title">
      <h2>Inspector</h2>
      <Button title="Close inspector" onClick={close}>
        <X />
      </Button>
    </div>
  )
  if (!m)
    return (
      <aside className="inspector">
        {heading}
        <div className="fields">
          <p>Package unavailable. Check your sources or choose a different release in Code.</p>
          <button className="remove" onClick={remove}>
            Remove node
          </button>
        </div>
      </aside>
    )
  return (
    <aside className="inspector">
      {heading}
      <div className="i-scroll">
        <div className="intro">
          <div className="intro-title">
            <Tile item={m} bright />
            <span className="short">
              <strong>{m.title}</strong>
              <small>{m.name}</small>
            </span>
          </div>
          {m.description && <p>{m.description}</p>}
        </div>
        <div className="tabs">
          <button className={tab === 'Configure' ? 'current' : ''} onClick={() => setTab('Configure')}>
            <SlidersHorizontal />
            Configure
          </button>
          <button className={tab === 'Interface' ? 'current' : ''} onClick={() => setTab('Interface')}>
            <ArrowRightLeft />
            Interface
          </button>
        </div>
        {tab === 'Configure' ? (
          <>
            <div className="fields">
              <h4>
                <Settings2 />
                Settings
              </h4>
              {Object.entries(m.inputs?.properties || {}).map(([field, s]) => (
                <Field
                  key={field + m.version}
                  spec={s}
                  name={field}
                  value={Object.hasOwn(n.inputs || {}, field) ? n.inputs[field] : s.default}
                  change={(v) =>
                    edit((r) => {
                      ;(r.nodes[id].inputs ??= {})[field] = v
                    })
                  }
                />
              ))}
              {!Object.keys(m.inputs?.properties || {}).length && <p>This package has no settings.</p>}
            </div>
            {!!existing.length && (
              <div className="fields">
                <h4>
                  <Unplug />
                  Connections
                </h4>
                {existing.map(([slot, ref]) => {
                  const options = optionsFor(catalog, root, id, ref)
                  const current = n.bindings?.[slot] || ''
                  return (
                    <label key={slot}>
                      {slot[0].toUpperCase() + slot.slice(1)}
                      <select
                        value={current}
                        onChange={(e) => {
                          const value = e.target.value
                          edit((r) => {
                            const b = (r.nodes[id].bindings ??= {})
                            if (value) b[slot] = value
                            else delete b[slot]
                          })
                        }}
                      >
                        <option value="">Not connected</option>
                        {current && !options.some((o) => o.value === current) && (
                          <option value={current}>{current}</option>
                        )}
                        {options.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )
                })}
              </div>
            )}
            <div className="fields">
              <h4>
                <Box />
                Package
              </h4>
              <label>
                Release
                <select
                  value={n.use}
                  onChange={(e) =>
                    edit((r) => {
                      r.nodes[id].use = e.target.value
                    })
                  }
                >
                  {[
                    ...new Set([
                      n.use,
                      ...versions.flatMap((v) => [m.name + '@' + v.version, m.name + '@^' + v.version]),
                    ]),
                  ].map((ref) => (
                    <option key={ref} value={ref}>
                      {ref.split('@')[1]}{' '}
                      {ref.includes('^') || ref.includes('~') ? ' · Compatible' : ' · Pinned'}
                    </option>
                  ))}
                </select>
              </label>
              <button className="link" onClick={() => details(m)}>
                Inspect manifest <ArrowUpRight />
              </button>
            </div>
          </>
        ) : (
          <div className="fields">
            {['requires', 'provides'].map((kind) => (
              <div key={kind}>
                <h4>{kind === 'requires' ? 'Required inputs' : 'Provided outputs'}</h4>
                {Object.entries(m[kind] || {}).map(([k, ref]) => {
                  const link = id + '.' + k
                  const exposed = Object.entries(root.exports || {}).find(([, v]) => v === link)?.[0]
                  return (
                    <div key={k}>
                      <button className="portinfo" onClick={() => details(lookup(catalog, ref) || m)}>
                        <b>
                          {k}
                          <ArrowUpRight />
                        </b>
                        <code>{ref}</code>
                      </button>
                      {kind === 'provides' && (
                        <label className="output-toggle">
                          <input
                            type="checkbox"
                            checked={!!exposed}
                            onChange={() =>
                              edit((r) => {
                                if (exposed) {
                                  delete r.provides[exposed]
                                  delete r.exports[exposed]
                                  return
                                }
                                let port = k
                                for (let i = 2; Object.hasOwn(r.provides || {}, port); i++)
                                  port = k.slice(0, 40) + '-' + i
                                ;(r.exports ??= {})[port] = link
                                ;(r.provides ??= {})[port] = ref
                              })
                            }
                          />
                          Export as blueprint output
                        </label>
                      )}
                    </div>
                  )
                })}
                {!Object.keys(m[kind] || {}).length && <p>None</p>}
              </div>
            ))}
            <p>
              Drag between compatible ports or choose a source under Configure. Double-click a connection
              to remove it.
            </p>
          </div>
        )}
      </div>
      <div className="inspector-bottom">
        <button className="remove" onClick={remove}>
          <Trash2 />
          Remove node
        </button>
        <Button title="Duplicate node" onClick={duplicate}>
          <Copy />
        </Button>
      </div>
    </aside>
  )
}
