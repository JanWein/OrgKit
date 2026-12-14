import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ReactFlowProvider } from '@xyflow/react'
import semver from 'semver'
import {
  ChevronDown,
  CloudCheck,
  Download,
  FilePlus,
  Upload,
  History,
  Rocket,
  X,
  SquareCode,
  ShieldCheck,
  CircleCheck,
  AlertTriangle,
  LoaderCircle,
  FileJson,
  RotateCcw,
  Workflow,
  Check,
  ArrowRight,
  SlidersHorizontal,
  Activity,
  LogOut,
  Network,
  PackageCheck,
  GitCompareArrows,
  FileCode2,
} from 'lucide-react'
import '@xyflow/react/dist/style.css'
import '@fontsource-variable/inter'
import './style.css'
import './responsive.css'
import './team.css'
import './update-review.css'
import { DirectoryExplorer } from './market'
import {
  SignIn,
  ActivationReview,
  BlueprintDigest,
  BlueprintSettings,
  DeliveryImpact,
  deliveryBlocked,
  Operations,
} from './team'
import { Canvas, Button, Tile } from './canvas'
import { Inspector, Library, OutputMetrics } from './panels'
import { TransferEditor, TransferReview } from './transfer'
import { transferBlocked } from './migration'
import { OfflineRecovery, RecoveryReview } from './recovery'
import { api, lookup, optionsFor, layout, remove, download } from './model'

const Requirements = React.lazy(() => import('./recommend'))
const OperatingModel = React.lazy(() => import('./semantics'))
const Prepare = React.lazy(() => import('./prepare'))
const UpdateReview = React.lazy(() => import('./update-review'))
const AdapterStarter = React.lazy(() => import('./adapter-starter'))
function Modal({ title, children, close, busy }) {
  const dialog = useRef()
  useEffect(() => {
    dialog.current.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
      onClick={(e) => {
        if (e.target === dialog.current && !busy) close()
      }}
    >
      <div>
        <div className="dialog-title">
          <h2>{title}</h2>
          <Button title="Close" disabled={busy} onClick={close}>
            <X />
          </Button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
function ManifestDialog({ manifest, records, catalog, canDraftAdapter, close }) {
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  // Both the inspector and verified directory pass the catalog's own manifest object.
  // A listing or imported draft with the same name and version is insufficient.
  const record =
    canDraftAdapter === true &&
    ['Capability', 'Component'].includes(manifest.kind) &&
    records.find(
      (r) =>
        r.manifest === manifest && /^[a-f0-9]{64}$/.test(r.sha256) && /^[a-f0-9]{64}$/.test(r.signer),
    )
  if (creating && record)
    return (
      <Modal title="Create adapter" close={close} busy={busy}>
        <React.Suspense
          fallback={
            <p className="body" role="status">
              Loading adapter tools…
            </p>
          }
        >
          <AdapterStarter
            {...{ record, records, catalog, busy, setBusy }}
            back={() => setCreating(false)}
          />
        </React.Suspense>
      </Modal>
    )
  return (
    <Modal title={manifest.title} close={close}>
      <div className="body">
        <pre>{JSON.stringify(manifest, null, 2)}</pre>
      </div>
      <footer>
        <button
          className="secondary"
          onClick={() => download(manifest, manifest.name.split('/')[1] + '.json')}
        >
          <Download />
          Download manifest
        </button>
        {record && (
          <button className="primary" onClick={() => setCreating(true)}>
            <FileCode2 />
            Create adapter
          </button>
        )}
      </footer>
    </Modal>
  )
}
function WorkflowEditor({ root, catalog, edit, close }) {
  const events = [],
    actions = []
  const [error, setError] = useState('')
  for (const [id, node] of Object.entries(root.nodes)) {
    const item = lookup(catalog, node.use)
    for (const [port, request] of Object.entries(item?.provides || {})) {
      const contract = lookup(catalog, request)
      for (const event of Object.keys(contract?.events || {})) events.push(id + '.' + port + '.' + event)
      for (const action of Object.keys(contract?.actions || {}))
        actions.push(id + '.' + port + '.' + action)
    }
  }
  function add(event) {
    event.preventDefault()
    const values = Object.fromEntries(new FormData(event.currentTarget))
    if (
      ['constructor', 'prototype'].includes(values.name) ||
      Object.hasOwn(root.workflows || {}, values.name)
    )
      return setError('Choose a different workflow name.')
    try {
      const rule = {
        on: values.on,
        invoke: values.invoke,
        approval: !!values.approval,
        attempts: Number(values.attempts),
      }
      if (values.when) rule.when = JSON.parse(values.when)
      if (values.map) rule.map = JSON.parse(values.map)
      edit((next) => {
        ;(next.workflows ??= {})[values.name] = rule
      })
      close()
    } catch {
      setError('Check your JSON fields.')
    }
  }
  return (
    <Modal title="Event workflows" close={close}>
      <div className="body">
        {Object.entries(root.workflows || {}).map(([name, rule]) => (
          <section className="upgrade-panel" key={name}>
            <strong>{name}</strong>
            <small>
              {rule.on} → {rule.invoke}
            </small>
            <button
              className="link"
              onClick={() =>
                edit((next) => {
                  delete next.workflows[name]
                })
              }
            >
              Remove workflow
            </button>
          </section>
        ))}
        {!events.length || !actions.length ? (
          <p>
            Add a component that emits events and one that provides actions. Try CSV export v2 and Task
            inbox.
          </p>
        ) : (
          <form onSubmit={add} className="flow-form">
            <label>
              Name
              <input name="name" required pattern="[a-z][a-z0-9\x2d]{0,47}" placeholder="followup" />
            </label>
            <label>
              When this event occurs
              <select name="on">
                {events.map((event) => (
                  <option key={event}>{event}</option>
                ))}
              </select>
            </label>
            <label>
              Invoke this action
              <select name="invoke">
                {actions.map((action) => (
                  <option key={action}>{action}</option>
                ))}
              </select>
            </label>
            <label>
              Match event fields (optional JSON)
              <input name="when" placeholder='{"rows": 3}' />
            </label>
            <label>
              Map input fields to event fields (optional JSON)
              <input name="map" placeholder='{"file":"file","rows":"rows"}' />
            </label>
            <label>
              Maximum attempts
              <input name="attempts" type="number" min="1" max="10" defaultValue="3" required />
            </label>
            <label>
              <input type="checkbox" name="approval" defaultChecked /> Require approval for every
              delivery
            </label>
            <p>
              Hub checks the project route policy during review. An empty mapping sends the full event
              data.
            </p>
            {error && <p className="error">{error}</p>}
            <button className="primary">Add workflow</button>
          </form>
        )}
      </div>
    </Modal>
  )
}
function Code({ root, close, update, canDesign }) {
  const [text, set] = useState(JSON.stringify(root, null, 2))
  const [error, setError] = useState('')
  async function accept() {
    try {
      const r = await api('check', { root: JSON.parse(text) })
      update(r)
      close()
    } catch (e) {
      setError(e.message)
    }
  }
  return (
    <Modal title="Blueprint JSON" close={close}>
      <div className="body">
        <textarea
          className="editor"
          spellCheck="false"
          aria-label="Blueprint JSON"
          value={text}
          onChange={(e) => set(e.target.value)}
        />
        {canDesign && (
          <details>
            <summary>Declare a required parent port</summary>
            <p>
              To build a reusable part, add a top-level <code>requires</code> entry for a capability in
              your catalog. For example, a ticket queue might need a Git revision.
            </p>
            <pre>{'"requires": { "head": "forge/revision@1.0.0" }'}</pre>
            <p>
              Update the canvas and choose <code>Parent · $parent.head</code> in Connections for a
              compatible node. Export an output, then prepare the part in Design only mode.
            </p>
          </details>
        )}
        {error && <p className="error">{error}</p>}
      </div>
      <footer>
        <button
          className="secondary"
          onClick={() => download(JSON.parse(text), root.name.split('/')[1] + '.json')}
          disabled={!validJSON(text)}
        >
          <Download />
          Download
        </button>
        <button className="primary" onClick={accept}>
          Update canvas
        </button>
      </footer>
    </Modal>
  )
}
function validJSON(text) {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}
function App({ data }) {
  const { root: initial, sources, storage, draft } = data
  const [records, setRecords] = useState(data.packages)
  const [canDraftAdapter, setCanDraftAdapter] = useState(data.canDraftAdapter)
  const [canDesign, setCanDesign] = useState(data.canDesign === true)
  const [canPlanChecks, setCanPlanChecks] = useState(data.canPlanChecks === true)
  const [canFindHarnesses, setCanFindHarnesses] = useState(data.canFindHarnesses === true)
  const [canReviewUpdate, setCanReviewUpdate] = useState(data.canReviewUpdate === true)
  const [canPinUpdate, setCanPinUpdate] = useState(data.canPinUpdate === true)
  const [authoring, setAuthoring] = useState(data.authoring === true && data.canDesign === true)
  const [available, setAvailable] = useState(data.catalog)
  const [activeLock, setLock] = useState(data.lock)
  const [upgrade, setUpgrade] = useState(false)
  const [root, setRoot] = useState(draft || initial)
  const part = canDesign && Object.keys(root?.requires || {}).length > 0
  const designOnly = authoring || part
  const designPins = root?.metadata?.['orgkit.dependencies']?.selections
  const identities = React.useMemo(
    () => new Map(records.map((record) => [record.manifest, record])),
    [records],
  )
  const catalog = Object.assign(available.slice(), {
    pins: designPins || (upgrade || part ? null : activeLock?.selections),
    identities: designPins && identities,
  })
  const conflicts = Object.entries(designPins || {}).flatMap(([request, pin]) => {
    const active = activeLock?.selections?.[request]
    if (
      !active ||
      typeof pin?.version !== 'string' ||
      (active.version === pin.version && active.sha256 === pin.sha256)
    )
      return []
    return [{ request, active: active.version, pinned: pin.version }]
  })
  const updates = Object.entries(activeLock?.selections || {}).flatMap(([request, pin]) => {
    const latest = lookup(available, request)
    if (!latest || !semver.gt(latest.version, pin.version)) return []
    return [{ request, active: pin.version, available: latest.version }]
  })
  const [inputs, setInputs] = useState(data.inputs || {})
  const can = (role) => !data.project || data.permissions.includes(role)
  const propose = data.dualControl || !can('deploy')
  const [version, setVersion] = useState(data.revision)
  const [recoveryOnly, setRecoveryOnly] = useState(!!data.recoveryOnly)
  const [paused, setPaused] = useState(!!data.paused)
  const [deferPlan, setDeferPlan] = useState(!!data.paused)
  async function refresh() {
    const active = await api('workspace')
    setCanDraftAdapter(active.canDraftAdapter)
    setCanDesign(active.canDesign === true)
    setCanPlanChecks(active.canPlanChecks === true)
    setCanFindHarnesses(active.canFindHarnesses === true)
    setCanReviewUpdate(active.canReviewUpdate === true)
    setCanPinUpdate(active.canPinUpdate === true)
    setAuthoring(active.authoring === true && active.canDesign === true)
    setRecords(active.packages)
    setAvailable(
      active.packages.map((p) => p.manifest).sort((a, b) => semver.rcompare(a.version, b.version)),
    )
    setLock(active.lock)
    replace(active.root, true)
    setRecoveryOnly(!!active.recoveryOnly)
    setPaused(!!active.paused)
    setDeferPlan(!!active.paused)
    setInputs(active.inputs || {})
    setVersion(active.revision)
  }
  const [selected, selectId] = useState(() =>
    !recoveryOnly && window.innerWidth > 1040
      ? Object.keys(root.nodes)[1] || Object.keys(root.nodes)[0]
      : null,
  )
  const [library, setLibrary] = useState(false)
  const [menu, setMenu] = useState(false)
  const [modal, show] = useState('')
  const [past, setPast] = useState([]),
    [future, setFuture] = useState([])
  const [fit, setFit] = useState(0),
    [message, notify] = useState('')
  const [plan, setPlan] = useState(null),
    [error, setError] = useState('')
  const [planAttempt, recheckPlan] = React.useReducer((n) => n + 1, 0)
  const [results, setResults] = useState(null),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState('')
  const [saved, setSaved] = useState(true)
  const upload = useRef()
  const requestFit = () => setFit((v) => v + 1)
  const current = selected && root && Object.hasOwn(root.nodes, selected) ? selected : null
  const close = () => {
    show('')
    setFailure('')
  }
  function select(id) {
    selectId(id)
    setLibrary(false)
    setMenu(false)
  }
  function replace(next, refit = false) {
    setDeferPlan(false)
    setUpgrade(false)
    setPast((p) => (recoveryOnly || !next ? [] : [...p.slice(-39), root]))
    setFuture([])
    setRoot(next)
    if (refit) {
      select(null)
      requestFit()
    }
  }
  function edit(fn) {
    const next = structuredClone(root)
    fn(next)
    replace(next)
  }
  function undo() {
    if (!past.length) return
    setUpgrade(false)
    setFuture([root, ...future])
    setRoot(past.at(-1))
    setPast(past.slice(0, -1))
  }
  function redo() {
    if (!future.length) return
    setUpgrade(false)
    setPast([...past, root])
    setRoot(future[0])
    setFuture(future.slice(1))
  }
  useEffect(() => {
    let stopped = false
    setPlan(null)
    setError('')
    if (recoveryOnly) return
    if (Object.keys(root.nodes).length) {
      try {
        if (!data.project) localStorage.setItem(storage, JSON.stringify(root))
        setSaved(!data.project)
      } catch {
        setSaved(false)
      }
    } else {
      if (!data.project) localStorage.removeItem(storage)
      setSaved(false)
      setError('Add at least one node to the blueprint.')
      return
    }
    // A paused workspace can still contain the last successful blueprint.
    // Do not plan it over a partially completed deployment on sign-in.
    if (designOnly || !can('plan') || deferPlan) return
    const timer = setTimeout(
      () =>
        api('plan', { root, inputs, upgrade })
          .then((p) => {
            if (!stopped) setPlan(p)
          })
          .catch((e) => {
            if (!stopped) setError(e.message)
          }),
      170,
    )
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [root, storage, inputs, upgrade, activeLock, recoveryOnly, deferPlan, designOnly, planAttempt])
  useEffect(() => {
    if (message) {
      const timer = setTimeout(() => notify(''), 3600)
      return () => clearTimeout(timer)
    }
  }, [message])
  useEffect(() => {
    const onKey = (e) => {
      if (modal || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return
      if (e.key === 'Escape') {
        setLibrary(false)
        setMenu(false)
        select(null)
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  function add(m, copy) {
    let key = m.name.split('/')[1].slice(0, 40)
    for (let i = 2; Object.hasOwn(root.nodes, key); i++)
      key = m.name.split('/')[1].slice(0, 40) + '-' + i
    edit((r) => {
      const n = copy ? structuredClone(copy) : { use: m.name + '@' + m.version }
      if (copy) delete n.transfer
      for (const [slot, ref] of Object.entries(m.requires || {})) {
        const options = optionsFor(catalog, r, key, ref)
        const chosen =
          options.find((o) => o.value.startsWith(current + '.')) || (options.length === 1 && options[0])
        if (!copy && chosen) (n.bindings ??= {})[slot] = chosen.value
      }
      r.nodes[key] = n
      layout(r, catalog)
    })
    select(key)
    requestFit()
  }
  function connect({ source, target, sourceHandle, targetHandle }) {
    const slot = targetHandle?.slice(3)
    const value = source + '.' + sourceHandle?.slice(4)
    const ref = lookup(catalog, root.nodes[target].use)?.requires?.[slot]
    if (!ref || !optionsFor(catalog, root, target, ref).some((o) => o.value === value)) {
      notify('These ports need compatible capabilities and versions.')
      return
    }
    edit((r) => {
      ;(r.nodes[target].bindings ??= {})[slot] = value
    })
  }
  async function importFile(e) {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    try {
      replace(await api('check', { root: JSON.parse(await file.text()) }), true)
      setInputs({})
    } catch (e) {
      notify(e.message)
    }
  }
  async function status() {
    setBusy(true)
    setResults(null)
    show('status')
    try {
      setResults({ resources: await api('status', {}) })
    } catch (e) {
      setFailure(e.message)
    } finally {
      setBusy(false)
    }
  }
  async function deploy() {
    setBusy(true)
    setFailure('')
    try {
      if (propose) {
        const proposal = await api('plan', { root, inputs, lock: plan.lock, propose: true })
        close()
        notify('Submitted for review until ' + new Date(proposal.expires).toLocaleTimeString())
        return
      }
      const result = await api('apply', {
        root,
        inputs,
        review: plan.review,
        lock: plan.lock,
        prune: plan.changes.some((c) => c.operation === 'remove'),
      })
      setResults(result)
      setPaused(false)
      setLock(plan.lock)
      setUpgrade(false)
      if (result.revision) setVersion(result.revision)
      show('result')
    } catch (e) {
      setFailure(e.message)
    } finally {
      // Reuse the cancellable planning effect so a late reply cannot overwrite
      // a replacement draft or restore its predecessor's upgrade preference.
      setPlan(null)
      recheckPlan()
      setBusy(false)
    }
  }
  const hasRemoval = plan?.changes.some((c) => c.operation === 'remove')
  function openMenu(fn) {
    setMenu(false)
    fn()
  }
  const operations = modal === 'operations' && (
    <Modal key="operations" title="Workspace operations" close={close} busy={busy}>
      <Operations {...{ data, busy, setBusy, refresh }} />
    </Modal>
  )
  if (recoveryOnly)
    return (
      <div className="app">
        <OfflineRecovery data={data} hasRoot={!!root} open={() => show('operations')} />
        {operations}
      </div>
    )
  function review() {
    if (designOnly) return show('design')
    setDeferPlan(false)
    show('review')
  }
  return (
    <div className="app">
      <header>
        <div className="brand">
          <img src="/logo.svg" alt="" />
          OrgKit
        </div>
        <i />
        <div className="project">
          <button className="project-name" onClick={() => setMenu(!menu)}>
            <Workflow />
            <strong>{root.title}</strong>
            <ChevronDown />
          </button>
          {menu && (
            <>
              <div className="dismiss" onClick={() => setMenu(false)} />
              <div className="menu">
                <button onClick={() => openMenu(() => show('new'))}>
                  <FilePlus />
                  New blueprint
                </button>
                {data.canRecommend && can('plan') && (
                  <button onClick={() => openMenu(() => show('requirements'))}>
                    <SlidersHorizontal />
                    Design from requirements
                  </button>
                )}
                {data.canModel && can('plan') && (
                  <button onClick={() => openMenu(() => show('model'))}>
                    <Network />
                    Operating model
                  </button>
                )}
                <button onClick={() => openMenu(() => show('settings'))}>
                  <SlidersHorizontal />
                  Blueprint settings
                </button>
                {data.project && (
                  <button onClick={() => openMenu(() => show('workflows'))}>
                    <Workflow />
                    Event workflows
                  </button>
                )}
                <button onClick={() => openMenu(() => upload.current.click())}>
                  <Upload />
                  Open JSON file
                </button>
                <button
                  onClick={() => openMenu(() => download(root, root.name.split('/')[1] + '.json'))}
                >
                  <Download />
                  Download blueprint
                </button>
                {canReviewUpdate && !part && can('plan') && (
                  <button onClick={() => openMenu(() => show('updates'))}>
                    <GitCompareArrows />
                    Review updates
                  </button>
                )}
                {data.canPrepare && can('plan') && (
                  <button onClick={() => openMenu(() => show('prepare'))}>
                    <PackageCheck />
                    Prepare release
                  </button>
                )}
                {initial && (
                  <button
                    onClick={() =>
                      openMenu(() => {
                        replace(initial, true)
                        setInputs(data.inputs || {})
                      })
                    }
                  >
                    <RotateCcw />
                    Restore starting graph
                  </button>
                )}
                {can('status') && (
                  <button onClick={() => openMenu(status)}>
                    <History />
                    Deployment status
                  </button>
                )}
                {data.project && (
                  <>
                    <button onClick={() => openMenu(() => show('operations'))}>
                      <Activity />
                      Operations
                    </button>
                    <button onClick={() => location.reload()}>
                      <LogOut />
                      Sign out
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
        <input type="file" accept=".json" ref={upload} hidden onChange={importFile} />
        <div className="actions">
          {data.project ? (
            <button
              className="workspace-id"
              onClick={() => show('operations')}
              aria-label="Workspace operations"
            >
              <Activity />
              <span>
                {data.project} · #{version}
              </span>
            </button>
          ) : (
            <span className="save">
              <CloudCheck />
              {saved ? 'Saved locally' : 'Unsaved draft'}
            </span>
          )}
          {can('status') && (
            <Button title="Deployment status" onClick={status}>
              <History />
            </Button>
          )}
          <button className="secondary" title="Blueprint JSON" onClick={() => show('code')}>
            <SquareCode />
            <span>Code</span>
          </button>
          <button className="primary" disabled={!can('plan')} onClick={review}>
            {designOnly ? <PackageCheck /> : <Rocket />}
            {designOnly ? 'Prepare design' : propose ? 'Propose' : 'Deploy'}
          </button>
        </div>
      </header>
      {paused && (
        <div className="recovery-banner">
          <AlertTriangle />
          <span>
            Deployment paused.{' '}
            {can('history')
              ? 'Check Revisions before deploying a different plan.'
              : can('deploy')
                ? 'Check Proposals for a recovery plan.'
                : 'Ask a planner to review the interrupted attempt.'}
          </span>
          <button className="link" onClick={() => show('operations')}>
            Operations
          </button>
        </div>
      )}
      <div className={'work' + (library ? ' library-open' : '')}>
        {library && <div className="veil" onClick={() => setLibrary(false)} />}
        <Library
          catalog={catalog}
          add={add}
          sources={sources}
          onSources={() => show('sources')}
          close={() => setLibrary(false)}
        />
        <Canvas
          {...{
            root,
            catalog,
            selected: current,
            select,
            edit,
            fit,
            requestFit,
            connect,
            undo,
            redo,
            canUndo: !!past.length,
            canRedo: !!future.length,
            plan,
            error,
            authoring,
            part,
          }}
          review={can('plan') && !deferPlan ? review : undefined}
          operations={() => show('operations')}
          toggleLibrary={() => setLibrary(true)}
          toggleInspector={() => select(Object.keys(root.nodes)[0])}
          hasInspector={!!current}
        />
        {current && (
          <Inspector
            key={current}
            {...{ root, catalog, id: current, edit }}
            close={() => select(null)}
            details={show}
            transfer={
              !part &&
              can('plan') && {
                records,
                change: plan?.changes.find((c) => c.id === current),
                open: () => show('replace'),
              }
            }
            remove={() => {
              edit((r) => remove(r, current))
              select(null)
              requestFit()
            }}
            duplicate={() => add(lookup(catalog, root.nodes[current].use), root.nodes[current])}
          />
        )}
        {message && (
          <div className="toast" role="status">
            {message}
          </div>
        )}
      </div>
      {modal === 'code' && (
        <Code root={root} canDesign={canDesign} close={close} update={(r) => replace(r, true)} />
      )}
      {modal === 'replace' && current && (
        <Modal title="Replace component" close={close}>
          <TransferEditor
            id={current}
            source={lookup(catalog, root.nodes[current].use)}
            records={records}
            close={close}
            stage={(use, transfer) => {
              edit((next) => Object.assign(next.nodes[current], { use, transfer }))
              close()
            }}
          />
        </Modal>
      )}
      {modal === 'settings' && (
        <Modal title="Blueprint settings" close={close}>
          <BlueprintSettings
            root={root}
            inputs={inputs}
            save={(r, values) => {
              replace(r)
              setInputs(values)
              close()
            }}
          />
        </Modal>
      )}
      {operations}
      {modal === 'updates' && (
        <Modal title="Review updates" close={close} busy={busy}>
          <React.Suspense
            fallback={
              <p className="body" role="status">
                Loading update review…
              </p>
            }
          >
            <UpdateReview
              {...{ root, records, canPinUpdate, busy, setBusy, close }}
              stage={(draft) => {
                replace(draft)
                close()
                notify('Updates staged in the draft. Undo restores the previous versions.')
              }}
            />
          </React.Suspense>
        </Modal>
      )}
      {['prepare', 'design'].includes(modal) && (
        <Modal title="Prepare release" close={close}>
          <React.Suspense
            fallback={
              <p className="body" role="status">
                Loading release tools…
              </p>
            }
          >
            <Prepare
              {...{ root, inputs, upgrade, close, canDesign, canPlanChecks, canFindHarnesses, part }}
              startWithDesign={modal === 'design'}
            />
          </React.Suspense>
        </Modal>
      )}
      {modal === 'model' && (
        <Modal title="Operating model" close={close}>
          <React.Suspense
            fallback={
              <p className="body" role="status">
                Reading design…
              </p>
            }
          >
            <OperatingModel {...{ root, inputs, upgrade, close }} />
          </React.Suspense>
        </Modal>
      )}
      {modal === 'requirements' && (
        <Modal title="Design from requirements" close={close}>
          <React.Suspense
            fallback={
              <p className="body" role="status">
                Loading requirements…
              </p>
            }
          >
            <Requirements
              catalog={catalog}
              canSelectOutputs={data.canSelectOutputs}
              hub={!!data.project}
              accept={(blueprint) => {
                setInputs({})
                replace(blueprint, true)
                close()
              }}
            />
          </React.Suspense>
        </Modal>
      )}
      {modal === 'new' && (
        <Modal title="New blueprint" close={close}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const title = new FormData(e.target).get('title').trim()
              if (!title) return
              setInputs({})
              const slug = title
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .slice(0, 38)
              replace(
                {
                  apiVersion: 'orgkit/v1',
                  name: 'workspace/project-' + slug,
                  title,
                  kind: 'Blueprint',
                  version: '1.0.0',
                  nodes: {},
                },
                true,
              )
              close()
            }}
          >
            <div className="body">
              <label>
                Blueprint name
                <input name="title" maxLength="80" required placeholder="Finance workspace" />
              </label>
              <p>This replaces the local draft. Download it first to keep a separate copy.</p>
            </div>
            <footer>
              <button className="primary">Create blueprint</button>
            </footer>
          </form>
        </Modal>
      )}
      {modal === 'workflows' && (
        <WorkflowEditor root={root} catalog={catalog} edit={edit} close={close} />
      )}
      {modal === 'sources' && (
        <Modal title="Verified sources" close={close}>
          <div className="body">
            <DirectoryExplorer
              enabled={data.hasIndexes}
              records={records}
              inspect={show}
              add={(m) => {
                add(m)
                close()
              }}
            />
            <p>
              Each publisher has a separate signing key in your local policy. Select a release to inspect
              its manifest.
            </p>
            {sources.map((ns) => (
              <section className="registry" key={ns}>
                <h3>
                  <ShieldCheck />
                  {ns}
                </h3>
                {catalog
                  .filter((m) => m.name.startsWith(ns + '/'))
                  .map((m) => (
                    <button key={m.name + m.version} onClick={() => show(m)}>
                      <Tile item={m} />
                      <b>{m.title}</b>
                      <small>
                        {m.kind} · {m.version}
                      </small>
                      <ArrowRight />
                    </button>
                  ))}
              </section>
            ))}
          </div>
        </Modal>
      )}
      {typeof modal === 'object' && (
        <ManifestDialog manifest={modal} catalog={available} {...{ records, canDraftAdapter, close }} />
      )}
      {modal === 'review' && (
        <Modal title="Review deployment" close={close} busy={busy}>
          <div className="body">
            {(designPins ? activeLock?.selections : updates.length > 0) && (
              <section className="upgrade-panel">
                {designPins ? (
                  <>
                    <h3>Pinned dependencies</h3>
                    {conflicts.map(({ request, active, pinned }) => (
                      <div className="pin-conflict" key={request}>
                        <strong>{request}</strong> · Active {active} → Pinned {pinned}
                        {active === pinned && ' (digest changed)'}
                      </div>
                    ))}
                    <p>
                      Replan with the blueprint’s exact dependencies when they conflict with the active
                      lock. Review all changes before proceeding.
                    </p>
                  </>
                ) : (
                  <>
                    <h3>Release updates</h3>
                    {updates.map((u) => (
                      <div key={u.request}>
                        <strong>{u.request.split('@')[0]}</strong>
                        <small>
                          Active {u.active} · Draft {plan?.lock.selections[u.request]?.version || '—'} ·
                          Available {u.available}
                        </small>
                      </div>
                    ))}
                  </>
                )}
                <label>
                  <input
                    type="checkbox"
                    checked={upgrade}
                    disabled={busy}
                    onChange={(e) => {
                      setPlan(null)
                      setUpgrade(e.target.checked)
                    }}
                  />{' '}
                  {designPins ? 'Use pinned versions for this plan' : 'Upgrade compatible releases'}
                </label>
              </section>
            )}
            {error ? (
              <>
                <p className="error">
                  <AlertTriangle />
                  {error}
                </p>
                {canDesign && (!conflicts.length || upgrade) && Object.keys(root.nodes).length > 0 && (
                  <>
                    <p>To share this blueprint without provider grants, review its design separately.</p>
                    <button className="secondary" onClick={() => show('design')}>
                      <PackageCheck />
                      Prepare design only
                    </button>
                  </>
                )}
              </>
            ) : !plan ? (
              <p>Resolving packages…</p>
            ) : (
              <>
                <p>
                  {propose
                    ? 'An authorized operator must approve this proposal.'
                    : 'OrgKit will reconcile these resources in ' +
                      (data.project || 'the local deployment') +
                      '.'}{' '}
                  Nested blueprints are expanded below.
                </p>
                <BlueprintDigest sha256={plan.blueprintSha256} />
                <RecoveryReview plan={plan} />
                <DeliveryImpact plan={plan} refresh={recheckPlan} busy={busy} />
                <ActivationReview review={plan.activationReview} />
                {plan.changes.map((c, i) =>
                  c.operation === 'transfer' ? (
                    <TransferReview key={i} change={c} />
                  ) : (
                    <div className="row" key={i}>
                      <span>
                        <b>{c.id}</b>
                        <small>
                          {c.package} · v{c.version}
                          {c.from && ' · from ' + c.from}
                          {c.retained && ' · previous data retained'}
                        </small>
                        {c.destination && <small>Destination · {c.destination}</small>}
                      </span>
                      <em className={c.operation}>{c.operation}</em>
                    </div>
                  ),
                )}
                <details>
                  <summary>Inputs and resolved versions</summary>
                  <pre>{JSON.stringify(plan, null, 2)}</pre>
                </details>
                {hasRemoval && (
                  <p className="error">
                    Removing a resource can delete its data. Rows marked as retained keep their previous
                    storage.
                  </p>
                )}
              </>
            )}
            {failure && <p className="error">{failure}</p>}
          </div>
          <footer>
            <button className="secondary" onClick={close} disabled={busy}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={
                !plan ||
                busy ||
                transferBlocked(plan) ||
                (!propose && (deliveryBlocked(plan) || (hasRemoval && !can('prune'))))
              }
              onClick={deploy}
            >
              {busy ? <LoaderCircle className="spin" /> : <Rocket />}
              {busy
                ? 'Submitting…'
                : propose
                  ? 'Submit proposal'
                  : hasRemoval
                    ? 'Deploy and remove'
                    : 'Confirm deployment'}
            </button>
          </footer>
        </Modal>
      )}
      {['status', 'result'].includes(modal) && (
        <Modal
          title={modal === 'status' ? 'Deployment status' : 'Deployment complete'}
          close={close}
          busy={busy}
        >
          <div className="body">
            {busy && !results && <p>Checking resources…</p>}
            {failure && <p className="error">{failure}</p>}
            {results?.resources.length === 0 && <p>No resources deployed yet.</p>}
            {Object.entries(results?.outputs || {}).map(([port, value]) => (
              <OutputMetrics key={port} value={value} />
            ))}
            {results?.resources.map((r, i) => (
              <div className="row" key={i}>
                {r.healthy === false ? (
                  <AlertTriangle className="invalid" />
                ) : (
                  <CircleCheck className="valid" />
                )}
                <span>
                  <b>{r.id}</b>
                  <small>{String(r.summary || r.error || r.phase || r.status)}</small>
                </span>
              </div>
            ))}
            {results?.outputs && (
              <>
                <h3>Blueprint outputs</h3>
                <pre>{JSON.stringify(results.outputs, null, 2)}</pre>
              </>
            )}
          </div>
          <footer>
            {results && (
              <button className="secondary" onClick={() => download(results, 'deployment.json')}>
                <FileJson />
                Save report
              </button>
            )}
            <button disabled={busy} className="primary" onClick={close}>
              <Check />
              Done
            </button>
          </footer>
        </Modal>
      )}
    </div>
  )
}
const mount = createRoot(document.getElementById('root'))
async function load(data) {
  data.catalog = data.packages
    .map((p) => p.manifest)
    .sort((a, b) => semver.rcompare(a.version, b.version))
  if (!data.project) data.storage = 'orgkit-v1:' + data.root.name
  try {
    const saved = !data.project && localStorage.getItem(data.storage)
    if (saved) data.draft = await api('check', { root: JSON.parse(saved) })
  } catch {
    /* Always retain access to a valid starting blueprint. */
  }
  mount.render(
    <ReactFlowProvider>
      <App data={data} />
    </ReactFlowProvider>,
  )
}
async function start() {
  const data = await api('workspace')
  if (data.hub) mount.render(<SignIn load={load} />)
  else await load(data)
}
start().catch((e) => mount.render(<div className="error">Could not load workspace. {e.message}</div>))
