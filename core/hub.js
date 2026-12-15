import { mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { dirname, resolve } from 'node:path'
import { checkedDocument, digest, ensure, exclusive, read } from './io.js'
import { hubSchema, identityVerifier, approvalPin } from './identity.js'
import { ledger } from './ledger.js'
import { listen, jsonBody } from './http.js'
import { openCatalog, cacheSelections } from './registry.js'
import { validateManifest } from './schema.js'
import { separateBaseline } from './baseline.js'
import { checkActivationLock, checkActivationRoot, projectPolicy } from './activation-pin.js'
import { compose } from './compose.js'
import { recommend } from './recommend.js'
import { plannedActions, runtime } from './runtime.js'
import { asset, reviewDraftUpdate } from './studio.js'
import { jobs, allowRoutes, activateRoutes, reviewDeliveries } from './workflows.js'
import { routeBindings } from './delivery.js'
import { inspectDirectory, publicCatalog } from './ecosystem.js'
import { browse } from './market.js'

const permissions = {
  workspace: 'catalog',
  discover: 'catalog',
  search: 'catalog',
  check: 'plan',
  plan: 'plan',
  recommend: 'plan',
  model: 'plan',
  prepare: 'plan',
  design: 'plan',
  reviewupdate: 'plan',
  draftadapter: 'plan',
  apply: 'deploy',
  proposals: 'deploy',
  status: 'status',
  events: 'events',
  audit: 'audit',
  metrics: 'metrics',
  history: 'history',
  reconcile: 'reconcile',
  actions: 'actions',
  invoke: 'actions',
  reject: 'deploy',
  deliveries: 'deliveries',
  deliverypage: 'deliveries',
  decide: 'deliveries',
  dispatch: 'deliveries',
}
const actionKey = ({ id, port, action }) => [id, port, action].join('.')
const allowed = (scope, role) =>
  role === 'actions' ? scope.actions.length > 0 : scope.permissions.includes(role)

function projectService(project, options, base, storage, log, principal) {
  const { activation } = options
  const policy = resolve(base, options.policy),
    initial = resolve(base, options.root)
  const state = resolve(storage, 'project-' + project)
  const tickets = new Map()
  const current = () => log.latest(project)
  const serial = (fn) => exclusive(resolve(state, 'control.lock'), fn)
  // Keep the OS locks for cross-process exclusion. A request to a busy
  // project waits in order instead of racing the scheduler for its files.
  let tail = Promise.resolve(),
    depth = 0,
    peak = 0,
    completed = 0,
    waitMs = 0
  function enqueue(fn) {
    ensure(depth < 64, 'Project queue full. Retry later.')
    const queuedAt = Date.now()
    peak = Math.max(peak, ++depth)
    const task = tail.then(() => {
      waitMs += Date.now() - queuedAt
      return fn()
    })
    tail = task
      .catch(() => {})
      .finally(() => {
        --depth
        completed++
      })
    return task
  }
  const cache = resolve(state, 'verified')
  // Operator configuration, never request data, selects the approved binding.
  // Inputs and Hub role/route decisions still go through normal proposal review.
  function checkDeployment(desired) {
    if (!activation || !desired) return
    checkActivationRoot(activation, desired.root)
    checkActivationLock(activation, desired.lock)
    ensure(
      desired.activation === activation.review,
      'Project activation changed. Review and apply a new revision.',
    )
  }
  let activationActions
  async function composeProject(catalog, root, inputs, lock, preferred) {
    checkActivationRoot(activation, root)
    const plan = await compose(catalog, root, inputs, lock, activation ? undefined : preferred)
    checkActivationLock(activation, plan.lock)
    // The pinned policy, draft and selections are invariant over this
    // project's lifetime. Never cache or reuse the caller's action scope.
    if (activation) activationActions ??= plannedActions(catalog, plan.steps)
    return plan
  }
  function visibleActivation(scope, ticket) {
    if (!activation || ticket.destroy) return {}
    const actions = []
    let truncated = false
    for (const key of [...new Set(scope.actions)].sort()) {
      const effect = activationActions.get(key)
      if (!effect) continue
      if (actions.length === 100) {
        truncated = true
        break
      }
      actions.push({ key, effect, direct: effect === 'read' || allowed(scope, 'write') })
    }
    return { activationReview: { actions, truncated } }
  }
  async function load(offline = false, lock) {
    if (lock) checkActivationLock(activation, lock)
    if (offline && activation) checkDeployment(log.recovery(project)?.desired ?? current()?.body)
    const catalog = offline
      ? { base: dirname(policy), policy: await projectPolicy(policy, activation) }
      : await openCatalog(policy, lock, cache, activation)
    if (!options.trustedLocal)
      for (const grant of Object.values(catalog.policy.providers))
        ensure(
          ['remote', 'wasm'].includes(grant.runner),
          'This project prohibits native adapters. Use remote workers or Wasm.',
        )
    return { catalog, engine: runtime(catalog, state, current()?.body?.workflows || []) }
  }
  async function audit(actor, op, target, fn, commit) {
    const started = Date.now()
    log.audit(project, actor, op, 'started', 0, target)
    const success = () => log.audit(project, actor, op, 'succeeded', Date.now() - started, target)
    let result
    try {
      result = await fn()
      if (commit) return commit(result, success)
    } catch (e) {
      log.audit(project, actor, op, 'failed', Date.now() - started, target)
      throw e
    }
    success()
    return result
  }
  async function activePlan(catalog, desired) {
    checkDeployment(desired)
    const plan = await composeProject(catalog, desired.root, desired.inputs, desired.lock)
    allowRoutes(plan.workflows, options.routes)
    ensure(
      digest(plan.workflows) === digest(desired.workflows || []),
      'Workflow changed. Review and apply the project again.',
    )
    if (plan.workflows.length)
      activateRoutes(state, routeBindings(plan, catalog), {
        verify: true,
        firstRevision: current()?.n === 1 ? plan.workflows : [],
      })
    return plan
  }
  function reconcile(actor) {
    return serial(() =>
      audit(actor, 'reconcile', '', async () => {
        ensure(!log.paused(project), 'Automatic reconciliation paused. Review and apply a revision.')
        const desired = current()?.body
        ensure(desired, 'No active deployment')
        const { catalog, engine } = await load(false, desired.lock)
        const plan = await activePlan(catalog, desired)
        const result = await engine.apply(plan, { reconcile: true })
        return { resources: result.resources.map(({ id, status }) => ({ id, status })) }
      }),
    )
  }
  function expire() {
    for (const [id, ticket] of tickets) if (ticket.expires <= Date.now()) tickets.delete(id)
  }
  function deliveryReview(preview, catalog, interrupted) {
    // A transfer can already be on disk even though committing the revision
    // failed. Its routes can have jobs that the last saved revision never saw.
    const legacy = !interrupted && log.paused(project)
    let block
    if (preview) {
      if (legacy || interrupted?.desired) block = 'recovery'
      else if (preview.changes.some((change) => change.operation === 'transfer')) block = 'transfer'
    }
    return reviewDeliveries(
      state,
      current()?.body?.workflows || [],
      routeBindings(preview, catalog),
      legacy ? null : interrupted?.desired?.workflows,
      block,
    )
  }
  function visibleDeliveries(scope, { impact }) {
    // Proposer and operator can have different action grants. Filter on each
    // read, never on creation of the ticket or during the apply check.
    const deliveryImpact = allowed(scope, 'deliveries')
      ? impact.filter(({ target }) => scope.actions.includes(target))
      : []
    return {
      ...(options.protectDeliveries ? { protectDeliveries: true } : {}),
      ...(deliveryImpact.length ? { deliveryImpact } : {}),
    }
  }
  function visibleContext(scope, context) {
    if (!context.recovery || allowed(scope, 'history')) return context
    // Reviewers must know whether this replaces the interrupted design. Only
    // history readers get its identifier, timestamp and original transfers.
    return { recovery: { operation: context.recovery.operation }, resuming: context.resuming }
  }
  async function review(actor, scope, data) {
    expire()
    const previous = current()
    const revision = previous?.n || 0
    const interrupted = log.recovery(project)
    const resume = Object.hasOwn(data, 'recovery')
    const restore = data.revision !== undefined
    const bound = Object.hasOwn(data, 'expectedHistoryReview')
    if (bound)
      ensure(
        resume !== restore &&
          data.propose === true &&
          Object.keys(data).length === 3 &&
          typeof data.expectedHistoryReview === 'string' &&
          /^[a-f0-9]{64}$/.test(data.expectedHistoryReview),
        'Expected a history target, propose and a review digest',
      )
    if (resume) {
      ensure(allowed(scope, 'history'), 'History permission required for recovery')
      ensure(
        Object.keys(data).every(
          (key) => key === 'recovery' || key === 'propose' || key === 'expectedHistoryReview',
        ) &&
          (data.propose === undefined || typeof data.propose === 'boolean'),
        'Use the recovery identifier alone, optionally with propose',
      )
      ensure(interrupted && data.recovery === interrupted.summary.id, 'Unknown or stale recovery')
      ensure(interrupted.desired, 'Interrupted destroy requires a new explicit destroy review')
    }
    const destroy = data.destroy === true
    if (data.revision !== undefined)
      ensure(
        allowed(scope, 'history') && Number.isSafeInteger(data.revision),
        'History permission and revision number required',
      )
    const { catalog, engine } = await load(
      destroy,
      resume
        ? interrupted.desired.lock
        : data.revision !== undefined
          ? log.latest(project, data.revision)?.body?.lock
          : data.lock,
    )
    let desired, preview
    if (destroy) {
      ensure(allowed(scope, 'destroy'), 'Destroy permission required')
      const resources = await engine.status()
      preview = {
        changes: resources.map((r) => ({ id: r.id, operation: 'remove', version: r.version })),
        review: digest(resources),
      }
    } else {
      let { root, inputs = {}, lock } = resume ? interrupted.desired : data
      if (data.revision !== undefined) {
        const historic = log.latest(project, data.revision)?.body
        ensure(historic, 'Unknown or retired revision')
        ;({ root, inputs, lock } = historic)
      }
      const plan = await composeProject(
        catalog,
        root,
        inputs,
        lock,
        data.upgrade ? undefined : previous?.body?.lock,
      )
      allowRoutes(plan.workflows, options.routes)
      preview = await engine.plan(plan)
      preview.upgrades = Object.entries(plan.lock.selections).flatMap(([request, pin]) => {
        const old = previous?.body?.lock.selections[request]
        return old && old.version !== pin.version
          ? [{ request, from: old.version, to: pin.version }]
          : []
      })
      desired = { root, inputs, lock: plan.lock, workflows: plan.workflows }
      if (activation) desired.activation = activation.review
      if (resume) {
        checkDeployment(interrupted.desired)
        ensure(digest(desired) === digest(interrupted.desired), 'Stored recovery design changed')
      }
      if (resume || restore) {
        preview.root = root
        preview.inputs = inputs
      }
    }
    const deliveries = deliveryReview(destroy ? null : preview, catalog, interrupted)
    const resuming = !!(
      interrupted?.desired &&
      desired &&
      digest(desired) === digest(interrupted.desired)
    )
    const context = interrupted
      ? {
          recovery: interrupted.summary,
          resuming,
          originalTransfers: interrupted.originalTransfers,
        }
      : {}
    const policy = digest(catalog.policy)
    // A private historical preview can be checked again before it becomes
    // actionable. Exclude ticket identity, expiry and the act of sharing.
    const history = {}
    if (!destroy && (resume || restore)) {
      if (restore) history.restoreRevision = data.revision
      history.historyReview = digest([
        'orgkit/history-review/v1',
        project,
        actor,
        scope,
        options.dualControl,
        options.protectDeliveries,
        revision,
        previous?.fingerprint,
        resume ? ['recovery', data.recovery] : ['revision', data.revision],
        desired,
        preview.review,
        policy,
        context,
        deliveries,
      ])
      history.historyBound = bound
    }
    if (bound)
      ensure(
        data.expectedHistoryReview === history.historyReview,
        'History review changed. Review again.',
      )
    const token = randomUUID(),
      expires = Date.now() + 5 * 60000
    const ticket = {
      actor,
      revision,
      review: preview.review,
      destroy,
      expires,
      desired,
      proposed: data.propose === true,
      changes: preview.changes,
      blueprintSha256: preview.blueprintSha256,
      policy,
      history,
      deliveries,
      context,
    }
    const mine = [...tickets].filter(([, t]) => !t.proposed && t.actor === actor)
    if (mine.length >= 8) tickets.delete(mine[0][0])
    ensure(tickets.size < 256, 'Too many pending proposals')
    if (ticket.proposed) log.audit(project, actor, 'propose', 'succeeded', 0, token)
    if (resume) log.audit(project, actor, 'reviewRecovery', 'succeeded', 0, interrupted.summary.id)
    tickets.set(token, ticket)
    return {
      ...preview,
      ...history,
      ...visibleActivation(scope, ticket),
      ...visibleDeliveries(scope, deliveries),
      ...visibleContext(scope, context),
      review: token,
      expires,
      revision,
      proposed: ticket.proposed,
      dualControl: options.dualControl,
    }
  }
  function apply(actor, scope, data) {
    return serial(async () => {
      expire()
      const ticket = tickets.get(data.review)
      ensure(ticket, 'Unknown, expired or consumed review')
      const { desired, destroy, revision } = ticket
      ensure(ticket.actor === actor || ticket.proposed, 'Review belongs to another identity')
      if (options.dualControl)
        ensure(
          ticket.proposed && ticket.actor !== actor,
          'A different operator must approve this proposal',
        )
      ensure((current()?.n || 0) === revision, 'Deployment revision changed')
      const interrupted = log.recovery(project)
      ensure(
        interrupted?.summary.id === ticket.context.recovery?.id,
        'Recovery changed. Review the deployment again.',
      )
      if (data.root !== undefined)
        ensure(digest(data.root) === digest(desired?.root), 'Blueprint changed after review')
      if (data.inputs !== undefined)
        ensure(digest(data.inputs) === digest(desired?.inputs), 'Inputs changed after review')
      const { catalog, engine } = await load(destroy, desired?.lock)
      ensure(ticket.policy === digest(catalog.policy), 'Project policy changed after review')
      const prune = data.prune === true
      if (destroy) {
        ensure(
          allowed(scope, 'destroy') && data.confirm === project,
          'Destroy permission and project confirmation required',
        )
        ensure(digest(await engine.status()) === ticket.review, 'Deployment changed. Review again.')
      } else if (ticket.changes.some((c) => c.operation === 'remove'))
        ensure(prune && allowed(scope, 'prune'), 'Prune permission and explicit approval required')
      const plan = destroy
        ? null
        : await composeProject(catalog, desired.root, desired.inputs, desired.lock)
      const preview = plan && (await engine.plan(plan))
      if (preview) ensure(preview.review === ticket.review, 'Deployment changed. Review again.')
      // Reconciliation and delivery decisions can change the queue without a
      // new project revision. Recheck even a previously empty set on destroy.
      const deliveries = deliveryReview(preview, catalog, interrupted)
      ensure(
        deliveries.fingerprint === ticket.deliveries.fingerprint,
        'Deliveries changed. Review again.',
      )
      ensure(
        !options.protectDeliveries || !deliveries.impact.length,
        'Resolve or reject outstanding deliveries on changing workflow routes before applying. Review again.',
      )
      if (plan) await cacheSelections(catalog, plan.lock, cache)
      ensure(
        tickets.get(data.review) === ticket && ticket.expires > Date.now(),
        'Proposal expired or was rejected',
      )
      tickets.delete(data.review)
      const target =
        ticket.actor +
        '@' +
        data.review +
        (interrupted
          ? (ticket.context.resuming ? ' resume ' : ' supersede ') + interrupted.summary.id
          : '')
      return audit(
        actor,
        destroy ? 'destroy' : 'apply',
        target,
        async () => {
          // Pause only after local authorization, before any changes can be partially applied.
          const begin = () => {
            log.pause(project, 'Deployment interrupted or incomplete', {
              revision,
              desired,
              originalTransfers: ticket.context.resuming
                ? ticket.context.originalTransfers
                : ticket.changes.filter((change) => change.operation === 'transfer'),
            })
            activateRoutes(state, routeBindings(plan, catalog))
          }
          let result
          if (destroy) result = { removed: await engine.destroy({ beforeRemove: begin }) }
          else result = await engine.apply(plan, { review: ticket.review, prune, beforeApply: begin })
          if (result.resources) result.resources = result.resources.map(({ directory, ...r }) => r)
          return result
        },
        (result, success) => ({
          ...result,
          revision: log.save(project, actor, desired || null, success),
        }),
      )
    })
  }
  async function dispatch(actor, scope, route, data) {
    return serial(async () => {
      const active = current()?.body
      const queue = jobs(state, principal)
      try {
        const rules = active?.workflows || []
        if (route === 'deliveries' || route === 'deliverypage') {
          const pending = log.recovery(project)?.desired?.workflows || []
          const visible = [...rules, ...pending]
          return route === 'deliveries' ? queue.list(scope, visible) : queue.page(scope, visible, data)
        }
        if (route === 'decide') {
          return await audit(
            actor,
            ['approve', 'retry', 'reject'].includes(data.decision)
              ? data.decision + 'Delivery'
              : 'deliveryDecision',
            String(data.id).slice(0, 64),
            async () => {
              if (data.decision !== 'reject') {
                ensure(active && !log.paused(project), 'No active workflow deployment')
                allowRoutes(rules, options.routes)
                const { catalog } = await load(false, active.lock)
                await activePlan(catalog, active)
              }
              return queue.decide(data.id, data.decision, actor, scope, rules)
            },
          )
        }
        ensure(active && !log.paused(project), 'No active workflow deployment')
        checkDeployment(active)
        allowRoutes(rules, options.routes)
        // Check the locked catalog before claiming work. A long batch must
        // also pick up policy changes before each subsequent adapter call.
        let first = await load(false, active.lock)
        const checked = {
          async invoke(...args) {
            const { catalog, engine } = first || (await load(false, active.lock))
            first = null
            await activePlan(catalog, active)
            return engine.invoke(...args)
          },
        }
        return await queue.deliver(
          rules,
          checked,
          (id, status) => log.audit(project, actor, 'delivery', status, 0, id),
          scope,
        )
      } finally {
        queue.close()
      }
    })
  }
  async function handle(actor, scope, route, data) {
    switch (route) {
      case 'search':
        return browse(options.indexes && resolve(base, options.indexes), data)
      case 'discover':
        return inspectDirectory(data.profiles, data.query)
      case 'deliveries':
      case 'deliverypage':
      case 'dispatch':
      case 'decide':
        return dispatch(actor, scope, route, data)
      case 'workspace': {
        const paused = log.paused(project)
        let recoveryOnly = false
        const { catalog } = await load().catch(async (error) => {
          const lock = paused && log.recovery(project)?.desired?.lock
          if (!lock) throw error
          recoveryOnly = true
          return load(false, lock)
        })
        const previous = current()
        let root = previous?.body?.root
        if (!root) {
          try {
            root = validateManifest(activation ? await checkedDocument(initial) : await read(initial))
            checkActivationRoot(activation, root)
          } catch (error) {
            if (error.code !== 'ENOENT' || !paused || !log.recovery(project)?.desired) throw error
            // The initial template lives outside the backup. Never substitute
            // the interrupted draft for the visible workspace definition.
            root = null
            recoveryOnly = true
          }
        }
        return {
          root,
          ...(paused ? { paused: true } : {}),
          ...(recoveryOnly ? { recoveryOnly: true } : {}),
          packages: publicCatalog(catalog),
          sources: Object.keys(catalog.policy.sources),
          hasIndexes: !!options.indexes,
          canRecommend: allowed(scope, 'plan'),
          canSelectOutputs: allowed(scope, 'plan'),
          canModel: allowed(scope, 'plan'),
          canPrepare: allowed(scope, 'plan'),
          canDesign: allowed(scope, 'plan') && allowed(scope, 'catalog'),
          canDesignPart: allowed(scope, 'plan') && allowed(scope, 'catalog'),
          canPlanChecks: allowed(scope, 'plan') && allowed(scope, 'catalog'),
          canFindHarnesses: allowed(scope, 'plan') && allowed(scope, 'catalog'),
          canReviewUpdate: allowed(scope, 'plan') && allowed(scope, 'catalog'),
          canPinUpdate: allowed(scope, 'plan') && allowed(scope, 'catalog'),
          authoring:
            !paused &&
            !previous &&
            allowed(scope, 'plan') &&
            !Object.keys(catalog.policy.providers).length,
          canDraftAdapter: allowed(scope, 'plan') && allowed(scope, 'catalog'),
          project,
          actor,
          permissions: scope.permissions,
          dualControl: options.dualControl,
          revision: previous?.n || 0,
          lock: previous?.body?.lock,
          inputs: previous?.body?.inputs || {},
          canInvoke: scope.actions.length > 0,
        }
      }
      case 'check': {
        ensure(data.root?.kind === 'Blueprint', 'Choose a Blueprint')
        return validateManifest(data.root)
      }
      case 'history':
        return {
          paused: log.paused(project),
          revisions: log.history(project),
          recovery: log.recovery(project)?.summary,
        }
      case 'audit':
        return log.trail(project, data.after)
      case 'metrics': {
        await mkdir(state, { recursive: true, mode: 0o700 })
        const queue = jobs(state)
        try {
          return {
            operations: log.metrics(project),
            queue: { depth, peak, completed, waitMs },
            deliveries: queue.counts(),
            revision: current()?.n || 0,
            paused: !!log.paused(project),
          }
        } finally {
          queue.close()
        }
      }
      case 'proposals': {
        expire()
        const interrupted = log.recovery(project)?.summary.id
        const revision = current()?.n || 0
        return [...tickets]
          .filter(
            ([, t]) => t.proposed && t.revision === revision && t.context.recovery?.id === interrupted,
          )
          .map(([review, t]) => ({
            review,
            actor: t.actor,
            destroy: t.destroy,
            revision: t.revision,
            expires: t.expires,
            changes: t.changes,
            blueprintSha256: t.blueprintSha256,
            ...visibleActivation(scope, t),
            ...visibleDeliveries(scope, t.deliveries),
            ...visibleContext(scope, t.context),
            ...(allowed(scope, 'history') && t.history),
            ...(t.desired && {
              root: t.desired.root,
              inputs: t.desired.inputs,
              lock: t.desired.lock,
              workflows: t.desired.workflows,
            }),
          }))
      }
      case 'reject': {
        ensure(tickets.get(data.review)?.proposed, 'Proposal not found')
        tickets.delete(data.review)
        log.audit(project, actor, 'reject', 'succeeded', 0, data.review)
        return { rejected: true }
      }
      case 'plan':
        return review(actor, scope, data)
      case 'reviewupdate':
        return audit(actor, route, digest(data), () => reviewDraftUpdate(policy, data, activation))
      case 'design': {
        ensure(allowed(scope, 'catalog'), 'Catalog permission required')
        return audit(actor, route, digest(data), async () => {
          const { designBlueprint } = await import('./closure.js')
          return designBlueprint(await openCatalog(policy, undefined, undefined, activation), data)
        })
      }
      case 'draftadapter': {
        ensure(allowed(scope, 'catalog'), 'Catalog permission required')
        return audit(actor, route, digest(data), async () => {
          const { catalog } = await load()
          const { draftAdapter } = await import('./adapter-starter.js')
          return draftAdapter(catalog, data)
        })
      }
      case 'prepare':
      case 'model': {
        ensure(allowed(scope, 'catalog'), 'Catalog permission required')
        return audit(actor, route, digest(data), async () => {
          const { catalog } = await load(false, data.lock)
          const plan = await composeProject(
            catalog,
            data.root,
            data.inputs || {},
            data.lock,
            data.upgrade ? undefined : current()?.body?.lock,
          )
          allowRoutes(plan.workflows, options.routes)
          if (route === 'prepare') {
            const { prepareRelease } = await import('./pins.js')
            return prepareRelease(catalog, data.root, plan)
          }
          const { operatingModel } = await import('./semantics.js')
          return operatingModel(catalog, data.root, plan)
        })
      }
      case 'recommend': {
        ensure(allowed(scope, 'catalog'), 'Catalog permission required')
        return audit(actor, 'recommend', digest(data), async () =>
          recommend((await load()).catalog, data, {
            preferred: current()?.body?.lock,
            check: (plan) => allowRoutes(plan.workflows, options.routes),
          }),
        )
      }
      case 'apply':
        return apply(actor, scope, data)
      case 'reconcile':
        return reconcile(actor)
      case 'events':
        return (await load(true)).engine.events(data.after)
      case 'status':
        return (await load(true)).engine.status()
      case 'actions': {
        const desired = (activation && log.recovery(project)?.desired) ?? current()?.body
        checkDeployment(desired)
        return (await (await load(false, desired?.lock)).engine.actions()).filter((op) =>
          scope.actions.includes(actionKey(op)),
        )
      }
      case 'invoke': {
        ensure(
          [data.id, data.port, data.action].every((k) => typeof k === 'string' && !k.includes('.')) &&
            scope.actions.includes(actionKey(data)),
          'Action denied',
        )
        return serial(() =>
          audit(actor, 'invoke', actionKey(data), async () => {
            ensure(!log.paused(project), 'Project paused')
            const active = current()?.body
            checkDeployment(active)
            const { catalog, engine } = await load(false, active?.lock)
            if (active?.workflows?.length) await activePlan(catalog, active)
            const operation = (await engine.actions()).find((op) => actionKey(op) === actionKey(data))
            ensure(
              operation?.effect === 'read' ||
                (allowed(scope, 'write') && data.confirm === actionKey(data)),
              'Write permission and explicit action confirmation required',
            )
            return { output: await engine.invoke(data.id, data.port, data.action, data.input) }
          }),
        )
      }
    }
  }
  const background = new Set()
  function track(fn) {
    const task = fn()
    background.add(task)
    task.finally(() => background.delete(task)).catch(() => {})
  }
  let timer,
    stopped = false,
    failures = 0
  function schedule() {
    if (!options.reconcileSeconds || stopped) return
    timer = setTimeout(
      () =>
        track(async () => {
          try {
            if (current()?.body && !log.paused(project)) await enqueue(() => reconcile('controller'))
            failures = 0
          } catch {
            failures = Math.min(failures + 1, 5)
          }
          schedule()
        }),
      options.reconcileSeconds * 1000 * 2 ** failures,
    )
    timer.unref()
  }
  schedule()
  let deliveryTimer
  function drain() {
    if (stopped || !options.deliverySeconds) return
    deliveryTimer = setTimeout(
      () =>
        track(async () => {
          try {
            if (!log.paused(project) && current()?.body?.workflows?.length)
              await enqueue(() => dispatch('controller', null, 'dispatch', {}))
          } catch {
            if (!stopped) log.audit(project, 'controller', 'dispatch', 'failed')
          }
          drain()
        }),
      options.deliverySeconds * 1000,
    )
    deliveryTimer.unref()
  }
  drain()
  return {
    handle(actor, scope, route, data) {
      const request = () => handle(actor, scope, route, data)
      return ['history', 'audit', 'metrics', 'discover', 'search', 'check'].includes(route)
        ? request()
        : enqueue(request)
    },
    stop() {
      stopped = true
      clearTimeout(timer)
      clearTimeout(deliveryTimer)
      return depth ? [...background, tail] : [...background]
    },
  }
}

// SQLite releases this local writer lock on process exit. Never put this
// database on a network share or rely on it for cross-host election.
async function acquire(storage, standby, signal, onWaiting) {
  const db = new DatabaseSync(resolve(storage, 'leader.sqlite'))
  try {
    db.exec('PRAGMA busy_timeout=0')
    for (;;) {
      signal?.throwIfAborted()
      try {
        db.exec('BEGIN EXCLUSIVE')
        return db
      } catch (e) {
        if (e.errcode !== 5) throw e
        ensure(standby, 'Another Hub is active for this storage')
        onWaiting?.()
        await delay(500, undefined, { signal })
      }
    }
  } catch (e) {
    db.close()
    throw e
  }
}
export async function hub(file, { standby = false, signal, onWaiting } = {}) {
  const config = hubSchema.parse(await read(file))
  const base = dirname(resolve(file))
  const authenticate = await identityVerifier(config, base)
  const storage = resolve(base, config.storage)
  await separateBaseline([storage], true)
  await mkdir(storage, { recursive: true, mode: 0o700 })
  const leader = await acquire(storage, standby, signal, onWaiting)
  let log
  try {
    log = ledger(resolve(storage, 'control.sqlite'))
  } catch (e) {
    leader.close()
    throw e
  }
  const projects = new Map(
    Object.entries(config.projects).map(([id, options]) => [
      id,
      projectService(id, options, base, storage, log, (actor, target) =>
        approvalPin(config, id, actor, target),
      ),
    ]),
  )
  const shutdown = () => {
    const tasks = [...projects.values()].flatMap((p) => p.stop())
    const finish = () => {
      log.close()
      leader.close()
    }
    if (tasks.length) Promise.allSettled(tasks).then(finish)
    else finish()
  }
  try {
    const server = await listen({ ...config, base }, async (req, res, send) => {
      if (req.method === 'GET' && req.url === '/api/workspace') return send(200, { hub: true })
      if (req.method === 'GET' && (await asset(req.url, res))) return
      const account = await authenticate(req)
      if (!account) return send(401, { error: 'Valid access token required' })
      if (req.url === '/v1/projects' && req.method === 'GET')
        return send(200, {
          actor: account.id,
          deliveryPages: true,
          canReviewDeliveries: true,
          canDesign: true,
          canDesignPart: true,
          canPlanChecks: true,
          canFindHarnesses: true,
          canReviewUpdate: true,
          canPinUpdate: true,
          projects: Object.keys(account.projects),
          searchable: Object.keys(account.projects).filter(
            (id) => config.projects[id].indexes && allowed(account.projects[id], 'catalog'),
          ),
          grants: account.projects,
        })
      const match = /^\/v1\/projects\/([a-z][a-z0-9-]{0,47})\/([a-z]+)$/.exec(req.url)
      if (!match || !Object.hasOwn(permissions, match[2])) return send(404, { error: 'Unknown route' })
      const [, id, route] = match
      const scope = account.projects[id]
      if (
        !scope ||
        !allowed(scope, permissions[route]) ||
        (route === 'reviewupdate' && !allowed(scope, 'catalog'))
      ) {
        if (projects.has(id)) log.audit(id, account.id, route, 'denied')
        return send(403, { error: 'Insufficient permission' })
      }
      if (
        req.method === 'GET' &&
        ![
          'workspace',
          'actions',
          'history',
          'status',
          'proposals',
          'metrics',
          'audit',
          'events',
          'deliveries',
        ].includes(route)
      )
        return send(405, { error: 'POST required' })
      const payload = req.method === 'POST' ? await jsonBody(req) : {}
      ensure(payload && typeof payload === 'object' && !Array.isArray(payload), 'Object body required')
      const result = await projects.get(id).handle(account.id, scope, route, payload)
      send(200, result)
    })
    server.once('close', shutdown)
    return server
  } catch (e) {
    shutdown()
    throw e
  }
}
