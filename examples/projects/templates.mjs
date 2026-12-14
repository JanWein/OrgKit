// SPDX-License-Identifier: MIT
import { ensure, read } from '../../core/io.js'

const layouts = ['engineering', 'project']
const sources = ['git', 'git-cursor', 'gitea', 'gitea-ci']
const channels = ['channel-log', 'matrix']
export const variants = layouts.flatMap((layout) =>
  sources.flatMap((source) => channels.map((channel) => ({ layout, source, channel }))),
)

const asset = (name) => read(new URL('./' + name + '.json', import.meta.url))

// Keep credentials, paths and operator-selected CI rules out of the signed definitions.
export async function projectTemplates({ layout, source, channel }) {
  ensure(
    layouts.includes(layout) && sources.includes(source) && channels.includes(channel),
    'Unknown project variant',
  )
  const hosted = source === 'gitea' || source === 'gitea-ci'
  const tracker = hosted ? 'gitea-issues' : 'tickets'
  const root = await asset('blueprints/' + layout)
  root.name = 'forge/' + layout + '-' + source + '-' + channel
  root.nodes.repo.use = 'forge/' + (hosted ? 'gitea' : source) + '@1.0.0'
  const desk = layout === 'engineering' ? await asset('blueprints/triage') : undefined
  const nodes = (desk ?? root).nodes
  nodes.tracker.use = 'forge/' + tracker + '@1.0.0'
  nodes.team.use = 'forge/' + channel + '@1.0.0'
  if (desk) {
    if (hosted || channel === 'matrix') desk.name = 'forge/desk-' + tracker + '-' + channel
    root.nodes.desk.use = desk.name + '@' + desk.version
  } else {
    root.metadata['orgkit.domains'] = await asset('domains')
  }
  if (source === 'git-cursor') {
    root.title = 'Ordered Git reviews'
    root.description = 'Review the initial commit, then one first-parent commit at a time.'
  }
  if (source === 'gitea-ci') {
    root.nodes.check = { use: 'forge/gitea-status@1.0.0', bindings: { head: 'repo.head' } }
    root.workflows.review.on = 'check.result.passed'
    root.provides.result = 'forge/commit-status@1.0.0'
    root.exports.result = 'check.result'
    root.title = 'Project delivery after CI'
    root.description = 'Check the observed commit before requesting a ticket and team notice.'
  }
  return desk ? { root, desk } : { root }
}

// A parent supplies its own project code. The publisher pins dependencies later
// against the reviewed catalog, leaving the original 1.0.0 manifests unchanged.
export async function reusableTemplates(variant) {
  const templates = await projectTemplates(variant)
  const { root, desk } = templates
  root.version = '1.1.0'
  if (desk) {
    desk.version = root.version
    root.nodes.desk.use = desk.name + '@' + desk.version
  }
  root.inputs = {
    type: 'object',
    properties: {
      project: {
        type: 'string',
        title: 'Project code',
        description:
          'Start with an ASCII letter or digit. Then use letters, digits, periods, underscores or hyphens.',
        minLength: 1,
        maxLength: 48,
      },
    },
    required: ['project'],
    additionalProperties: false,
  }
  root.nodes.repo.inputs = { project: { $input: 'project' } }
  return templates
}
