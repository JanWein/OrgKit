// Dedicated server for the synthetic load trial. Never run on a live installation.
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { hub } from '../core/hub.js'

const server = await hub(process.argv[2])
const lag = monitorEventLoopDelay()
const mib = (bytes) => Math.round(bytes / 1048576)
let start, timer, period, first, peak
const windows = []
function sample() {
  const { rss, heapUsed, heapTotal, external } = process.memoryUsage()
  peak = Math.max(peak, rss)
  const elapsed = performance.now() - start
  const index = Math.min(11, Math.floor(elapsed / period))
  let w = windows.at(-1)
  if (!w || w.index !== index) {
    w = {
      index,
      fromSec: Math.round(elapsed / 1000),
      samples: 0,
      rssLowMiB: mib(rss),
      rssHighMiB: mib(rss),
      heapLowMiB: mib(heapUsed),
      heapHighMiB: mib(heapUsed),
    }
    windows.push(w)
  }
  w.samples++
  w.toSec = Math.round(elapsed / 1000)
  w.rssLowMiB = Math.min(w.rssLowMiB, mib(rss))
  w.rssHighMiB = Math.max(w.rssHighMiB, mib(rss))
  w.heapLowMiB = Math.min(w.heapLowMiB, mib(heapUsed))
  w.heapHighMiB = Math.max(w.heapHighMiB, mib(heapUsed))
  w.heapCapacityEndMiB = mib(heapTotal)
  w.externalEndMiB = mib(external)
  return rss
}
process.on('message', (message) => {
  if (message.op === 'start' && !timer) {
    period = (message.seconds * 1000) / 12
    start = performance.now()
    peak = 0
    first = sample()
    lag.enable()
    timer = setInterval(sample, 250)
    process.send({ op: 'started' })
  } else if (message.op === 'report' && timer) {
    clearInterval(timer)
    lag.disable()
    const last = sample()
    process.send({
      op: 'report',
      metrics: {
        initialRssMiB: mib(first),
        peakRssMiB: mib(peak),
        finalRssMiB: mib(last),
        loopDelayP99Ms: Math.round(lag.percentile(99) / 1e6),
        memory: { scope: 'hub-only', intervalMs: 250, windows },
      },
    })
  } else throw Error('Unexpected load monitor command')
})
process.once('disconnect', () => {
  clearInterval(timer)
  lag.disable()
  server.close()
  server.closeAllConnections()
})
process.send({ op: 'listening', port: server.address().port })
