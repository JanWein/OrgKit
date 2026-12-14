// The catalog resolver has already matched the contract, release and physical
// port. Keep the operator's ordering when several blueprints test one output.
const key = (item) => item.component + '#' + item.port
export function checkCoverage(checklist, candidates) {
  const matches = new Map()
  for (const { ref, tests } of candidates) {
    for (const test of tests) {
      const output = key(test)
      if (!matches.has(output)) matches.set(output, [])
      matches.get(output).push({ ref, test })
    }
  }
  const assignments = [],
    gaps = [],
    overlaps = [],
    used = new Set()
  for (const row of checklist.outputs) {
    const { component, port, contract, status } = row
    const options = (matches.get(key(row)) || []).filter(({ test }) => test.contract === contract)
    if (status !== 'pending' || !options.length) {
      gaps.push({ component, port, reason: status === 'pending' ? 'no-match' : status })
      continue
    }
    const [{ ref, test }, ...others] = options
    used.add(ref)
    assignments.push({ ref, component, port, export: test.export })
    if (others.length)
      overlaps.push({ component, port, chosen: ref, alternatives: others.map((entry) => entry.ref) })
  }
  const { expected, untestable } = checklist
  return {
    expected,
    covered: assignments.length,
    complete: assignments.length > 0 && assignments.length === expected && !untestable.length,
    untestable,
    gaps,
    assignments,
    overlaps,
    unused: candidates.map((item) => item.ref).filter((ref) => !used.has(ref)),
  }
}
