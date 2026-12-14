import React, { useEffect, useState } from 'react'
import {
  ReactFlow,
  Background,
  Handle,
  Position,
  BaseEdge,
  getBezierPath,
  getViewportForBounds,
  Panel,
  useReactFlow,
  useViewport,
  MiniMap,
  useUpdateNodeInternals,
} from '@xyflow/react'
import {
  Box,
  Database,
  Layers,
  Mail,
  Sheet,
  Filter,
  Users,
  Workflow,
  Plus,
  Minus,
  Maximize,
  Map as MapIcon,
  Undo2,
  Redo2,
  Network,
  SlidersHorizontal,
  PencilRuler,
  CircleCheck,
  AlertTriangle,
  ChevronUp,
  LoaderCircle,
  PanelLeft,
  ChevronRight,
} from 'lucide-react'
import { makeGraph, layout } from './model'

const icons = {
  database: [Database, 'plum'],
  users: [Users, 'rose'],
  filter: [Filter, 'blue'],
  layers: [Layers, 'purple'],
  mail: [Mail, 'orange'],
  table: [Sheet, 'green'],
  workflow: [Workflow, 'purple'],
}
export function Tile({ item, bright = false }) {
  const [Icon, hue] = Object.hasOwn(icons, item?.icon) ? icons[item.icon] : [Box, 'purple']
  return (
    <span className={'tile ' + hue + (bright ? ' bright' : '')}>
      <Icon size={20} strokeWidth={2} />
    </span>
  )
}
export function Button({ title, children, ...props }) {
  return (
    <button type="button" className="icon" aria-label={title} title={title} {...props}>
      {children}
    </button>
  )
}
export function NodeId({ id }) {
  return (
    <span className="node-id" title={'Node ID · ' + id}>
      {id}
    </span>
  )
}
function Card({ id, data: { m, n, narrow, cancelFit }, selected }) {
  const inputs = Object.keys(m?.requires || {}),
    outputs = Object.keys(m?.provides || {})
  const measure = useUpdateNodeInternals()
  useEffect(() => {
    measure(id)
  }, [id, narrow, m, measure])
  const count = Math.max(1, inputs.length, outputs.length)
  const spacing = (ports, i) =>
    narrow ? { left: (100 * (i + 1)) / (ports.length + 1) + '%' } : undefined
  return (
    <div className={'node-card' + (selected ? ' selected' : '') + (narrow ? ' narrow' : '')}>
      <div className="node-head">
        <Tile item={m} bright />
        <div className="short">
          <NodeId id={id} />
          <strong title={m?.title || n.use}>{m?.title || n.use}</strong>
          <small>
            {m?.name.split('/')[0]} {m ? ' · v' + m.version : 'Missing package'}
          </small>
        </div>
      </div>
      <div className="ports" onPointerDownCapture={cancelFit}>
        {Array.from({ length: count }, (_, i) => (
          <div className="port-row" key={i}>
            {inputs[i] && (
              <>
                <Handle
                  type="target"
                  position={narrow ? Position.Top : Position.Left}
                  style={spacing(inputs, i)}
                  id={'in-' + inputs[i]}
                  title={m.requires[inputs[i]]}
                  className={n.bindings?.[inputs[i]] ? 'linked' : ''}
                />
                <span>{inputs[i]}</span>
              </>
            )}
            {!inputs[i] && i === 0 && m?.kind === 'Blueprint' && (
              <span className="subtle">
                <Layers size={13} />
                Blueprint
              </span>
            )}
            {outputs[i] && (
              <>
                <span className="out">{outputs[i]}</span>
                <Handle
                  type="source"
                  position={narrow ? Position.Bottom : Position.Right}
                  style={spacing(outputs, i)}
                  id={'out-' + outputs[i]}
                  title={m.provides[outputs[i]]}
                />
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
function Wire(p) {
  const [path] = getBezierPath({ ...p, curvature: 0.46 })
  return <BaseEdge id={p.id} path={path} style={{ stroke: '#9280ec', strokeWidth: 2.4 }} />
}
const nodeTypes = { card: Card },
  edgeTypes = { wire: Wire }
const fitOpts = { padding: 0.14, maxZoom: 1.15, minZoom: 0.12 }
// Keep the first and last ports clear of the mobile toolbar and zoom controls.
const stackFitOpts = { ...fitOpts, padding: { x: 0.14, y: '66px' } }
function independentInstances(nodes) {
  const items = Object.values(nodes)
  const name = items[0]?.use.split('@')[0]
  return (
    items.length > 1 &&
    items.every(({ use, bindings }) => use.split('@')[0] === name && !Object.keys(bindings || {}).length)
  )
}
export function Canvas({
  root,
  catalog,
  selected,
  select,
  edit,
  fit,
  requestFit,
  connect,
  undo,
  redo,
  canUndo,
  canRedo,
  plan,
  error,
  authoring,
  part,
  review,
  operations,
  toggleLibrary,
  toggleInspector,
  hasInspector,
}) {
  const { getNodes, getNodesBounds, getViewport, setViewport, zoomIn, zoomOut } = useReactFlow()
  const surface = React.useRef(null)
  const pendingFit = React.useRef(null)
  // A port press or manual zoom takes priority over an automatic fit. Stop
  // before the first drag movement so its destination stays under the pointer.
  function cancelFit() {
    const job = pendingFit.current
    if (!job) return
    pendingFit.current = null
    clearTimeout(job.timer)
    if (job.started) void setViewport(getViewport(), { duration: 0 })
  }
  function zoomBy(action) {
    cancelFit()
    void action({ duration: 150 })
  }
  const { zoom } = useViewport()
  const [map, setMap] = useState(false)
  const [drag, setDrag] = useState(null)
  // React Flow expects controlled nodes to retain their measurements when
  // history, validation or zoom rebuilds the graph. Keep them out of manifests.
  const [sizes, setSizes] = useState(() => new Map())
  function rememberSizes(changes) {
    const measured = changes.filter((c) => c.type === 'dimensions' && c.dimensions)
    if (!measured.length) return
    setSizes((previous) => {
      const next = new Map()
      for (const id of Object.keys(root.nodes)) {
        if (previous.has(id)) next.set(id, previous.get(id))
      }
      let changed = next.size !== previous.size
      for (const { id, dimensions } of measured) {
        if (!Object.hasOwn(root.nodes, id)) continue
        const old = next.get(id)
        if (old?.width === dimensions.width && old?.height === dimensions.height) continue
        next.set(id, dimensions)
        changed = true
      }
      return changed ? next : previous
    })
  }
  const [narrow, setNarrow] = useState(window.innerWidth <= 620)
  useEffect(() => {
    function resize() {
      setNarrow(window.innerWidth <= 620)
      requestFit()
    }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [requestFit])
  // Fit independent instances of one package down the phone screen. Fitting
  // them side by side would shrink their local names to a few pixels.
  const stack = narrow && independentInstances(root.nodes)
  const fitOptions = stack ? stackFitOpts : fitOpts
  const { nodes, edges } = makeGraph(
    narrow ? layout(structuredClone(root), catalog, !stack) : root,
    catalog,
    selected,
  )
  for (const node of nodes) {
    node.data.cancelFit = cancelFit
    node.ariaLabel = node.id + ' · ' + (node.data.m?.title || node.data.n.use)
    if (sizes.has(node.id)) node.measured = sizes.get(node.id)
    if (narrow) node.data.narrow = true
  }
  if (drag) for (const n of nodes) if (n.id === drag.id) n.position = drag.position
  useEffect(() => {
    const job = {}
    pendingFit.current = job
    job.timer = setTimeout(async () => {
      if (pendingFit.current !== job) return
      // Start the transition directly. fitView queues a later graph update,
      // which could start moving the viewport after the user takes control.
      const area = surface.current
      const visible = getNodes().filter((n) => !n.hidden && n.measured?.width && n.measured?.height)
      if (!area || !visible.length) {
        pendingFit.current = null
        return
      }
      const viewport = getViewportForBounds(
        getNodesBounds(visible),
        area.clientWidth,
        area.clientHeight,
        fitOptions.minZoom,
        fitOptions.maxZoom,
        fitOptions.padding,
      )
      job.started = true
      await setViewport(viewport, { duration: 200 })
      if (pendingFit.current === job) pendingFit.current = null
    }, 90)
    return () => {
      clearTimeout(job.timer)
      if (pendingFit.current === job) pendingFit.current = null
    }
  }, [fit, getNodes, getNodesBounds, setViewport, hasInspector, narrow, fitOptions])
  return (
    <main onWheelCapture={cancelFit}>
      <ReactFlow
        ref={surface}
        nodes={nodes}
        onNodesChange={rememberSizes}
        edges={edges}
        fitView
        fitViewOptions={fitOptions}
        minZoom={0.12}
        maxZoom={2.2}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodesConnectable
        nodesDraggable={!narrow}
        onConnect={connect}
        onNodeClick={(_, n) => select(n.id)}
        onPaneClick={() => select(null)}
        onNodeDragStart={cancelFit}
        onNodeDrag={(_, n) => setDrag({ id: n.id, position: n.position })}
        onNodeDragStop={(_, n) => {
          setDrag(null)
          edit((r) => {
            r.nodes[n.id].position = { x: Math.round(n.position.x), y: Math.round(n.position.y) }
          })
        }}
        onEdgeDoubleClick={(_, e) =>
          edit((r) => {
            delete r.nodes[e.target].bindings[e.data.slot]
          })
        }
        deleteKeyCode={null}
        multiSelectionKeyCode={null}
        connectionLineStyle={{ stroke: '#7258e8', strokeWidth: 2 }}
      >
        <Background color="#d5d4e2" gap={21} size={1.15} />
        <Panel position="top-left" className="bar">
          <Button title="Component library" className="icon library-toggle" onClick={toggleLibrary}>
            <PanelLeft />
          </Button>
          <Button title="Undo" disabled={!canUndo} onClick={undo}>
            <Undo2 />
          </Button>
          <Button title="Redo" disabled={!canRedo} onClick={redo}>
            <Redo2 />
          </Button>
          {!narrow && (
            <>
              <i />
              <Button
                title="Auto arrange"
                onClick={() => {
                  edit((r) => layout(r, catalog))
                  requestFit()
                }}
              >
                <Network />
              </Button>
            </>
          )}
        </Panel>
        {!hasInspector && (
          <Panel position="top-right" className="bar">
            <Button title="Open inspector" onClick={toggleInspector}>
              <SlidersHorizontal />
            </Button>
          </Panel>
        )}
        <Panel position="bottom-left" className="bar">
          <Button title="Zoom out" onClick={() => zoomBy(zoomOut)}>
            <Minus />
          </Button>
          <button className="zoom" onClick={requestFit} title="Fit to view">
            {Math.round(zoom * 100)}%
          </button>
          <Button title="Zoom in" onClick={() => zoomBy(zoomIn)}>
            <Plus />
          </Button>
          <i />
          <Button title="Fit canvas" onClick={requestFit}>
            <Maximize />
          </Button>
          <Button title="Toggle minimap" aria-pressed={map} onClick={() => setMap((m) => !m)}>
            <MapIcon />
          </Button>
        </Panel>
        {map && (
          <MiniMap
            pannable
            zoomable
            nodeColor="#9885ef"
            maskColor="#f1effa99"
            style={{ width: 144, height: 98 }}
          />
        )}
      </ReactFlow>
      {!nodes.length && (
        <div className="empty">
          <Layers size={36} />
          <h3>Start with a component</h3>
          <p>Choose a package from the library to add it here.</p>
          <button className="primary mobile-action" onClick={toggleLibrary}>
            Browse library <ChevronRight />
          </button>
        </div>
      )}
      <div className="statusbar">
        {!review ? (
          <button onClick={operations} title="Open project operations">
            <SlidersHorizontal /> Project operations <ChevronUp />
          </button>
        ) : authoring || part ? (
          <div className="design-status">
            <button onClick={review} title="Prepare a design for review">
              <PencilRuler /> Design only <ChevronUp />
            </button>
            <span>{part ? 'Requires a parent blueprint.' : 'No execution providers configured.'}</span>
          </div>
        ) : (
          <button
            onClick={review}
            className={error ? 'invalid' : 'valid'}
            title={error || 'Inspect the resolved plan'}
          >
            {error ? <AlertTriangle /> : plan ? <CircleCheck /> : <LoaderCircle className="spin" />}
            {error ? 'Review issue' : plan ? 'Blueprint valid' : 'Checking'}
            <ChevronUp />
          </button>
        )}
        <span>
          {nodes.length} {nodes.length === 1 ? 'node' : 'nodes'} <b>·</b> {edges.length}{' '}
          {edges.length === 1 ? 'connection' : 'connections'}
        </span>
      </div>
    </main>
  )
}
