// Chromium can leave open connections without a complete HTTP request. Give the
// fixture time to drain, then release those sockets. An unfinished response or
// a fixture that still fails to stop must fail the test.
export function browserShutdown(server, name, stop, grace = 5000) {
  let pending = 0
  server.on('request', (_, response) => {
    pending++
    response.once('close', () => pending--)
  })
  return async () => {
    let interrupted
    const force = setTimeout(() => {
      if (pending) interrupted = new Error(`${name} shutdown interrupted ${pending} response(s)`)
      console.warn(`[ui] ${name} still closing after ${grace}ms, pending responses=${pending}`)
      server.closeAllConnections()
    }, grace)
    let deadline
    try {
      const timeout = new Promise((_, reject) => {
        deadline = setTimeout(() => reject(new Error(`${name} shutdown timed out`)), grace * 2)
      })
      const close =
        stop || (() => new Promise((ok, fail) => server.close((err) => (err ? fail(err) : ok()))))
      await Promise.race([close(), timeout])
      if (interrupted) throw interrupted
    } finally {
      clearTimeout(force)
      clearTimeout(deadline)
    }
  }
}
