// SPDX-License-Identifier: MIT
// Only IDs and project codes from the operator configuration belong in a release.
import { readFileSync } from 'node:fs'

const manifest = (name) => JSON.parse(readFileSync(new URL(name + '.json', import.meta.url), 'utf8'))
const status = 'forge/commit-status@1.0.0'

export function designs(teams) {
  const desk = manifest('./blueprints/triage')
  desk.name = 'forge/live-desk'
  desk.title = 'Gitea and Matrix'
  desk.nodes.tracker.use = 'forge/gitea-issues@1.0.0'
  desk.nodes.team.use = 'forge/matrix@1.0.0'
  const project = manifest('./blueprints/engineering')
  project.name = 'forge/checked-project'
  project.title = 'Project delivery after CI'
  project.description = 'Check the observed commit before requesting a ticket and a team notice.'
  project.inputs = {
    type: 'object',
    properties: { project: { type: 'string', minLength: 1, maxLength: 48 } },
    required: ['project'],
    additionalProperties: false,
  }
  project.nodes.repo = { use: 'forge/gitea@1.0.0', inputs: { project: { $input: 'project' } } }
  project.nodes.check = { use: 'forge/gitea-status@1.0.0', bindings: { head: 'repo.head' } }
  project.nodes.desk.use = desk.name + '@1.0.0'
  project.provides.result = status
  project.exports.result = 'check.result'
  project.workflows.review.on = 'check.result.passed'

  const portfolio = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'forge/live-portfolio',
    version: '1.0.0',
    title: 'IT project portfolio',
    description: 'Separate Git projects, checks, issue trackers and team rooms.',
    icon: 'layers',
    nodes: {},
    provides: {},
    exports: {},
  }
  for (const { id, project: code } of [...teams].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  )) {
    portfolio.nodes[id] = { use: project.name + '@1.0.0', inputs: { project: code } }
    portfolio.provides[id] = status
    portfolio.exports[id] = id + '.result'
  }
  return [
    ...['revision', 'queue', 'channel'].map((name) => manifest('./catalog/' + name)),
    manifest('./status/commit-status'),
    ...['gitea', 'gitea-issues', 'matrix'].map((name) => manifest('./catalog/' + name)),
    manifest('./status/gitea-status'),
    desk,
    project,
    portfolio,
  ]
}
