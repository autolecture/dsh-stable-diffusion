// One stable-diffusion.cpp server, reachable from this computer only. It is started when needed and ended when idle,
// because it holds several gigabytes of memory; pictures and videos need different models, so one use at a time.
import { createServer } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { SdError } from './install.js'

const freePort = () => new Promise((ok, no) => {
  const s = createServer().on('error', no).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)) })
})

export class Engine {
  #start; #idleMs; #running; #last = Promise.resolve(); #timer

  /** @param start - (use, port) => a DSH subprocess handle of a server that is starting up */
  constructor(start, { idleMs = 5 * 60_000 } = {}) { this.#start = start; this.#idleMs = idleMs }

  /** Make one thing; calls wait for each other. @returns the file's bytes. */
  make(use, body, signal) {
    const mine = this.#last.then(async () => {
      signal.throwIfAborted()
      clearTimeout(this.#timer)
      try { return await this.#one(use, body, signal) } finally {
        this.#timer = setTimeout(() => void this.stop(), this.#idleMs)
        this.#timer.unref()
      }
    })
    this.#last = mine.catch(() => {}) // the caller gets the error; the next call only needs to know it is over
    return mine
  }

  async stop() {
    clearTimeout(this.#timer)
    const { child } = this.#running ?? {}
    this.#running = undefined
    child?.terminate()
    await child?.done.catch(() => {}) // it was told to end; how it ended says nothing
  }

  async #up(use, signal) {
    if (this.#running?.use === use && !this.#running.ended) return this.#running
    await this.stop()
    const port = await freePort(), child = this.#start(use, port), me = this.#running = { use, child, ended: false, base: `http://127.0.0.1:${port}/sdcpp/v1` }
    const over = () => { me.ended = true }
    child.done.then(over, over)
    // Loading 7 GB from a slow disk takes minutes.
    for (const end = Date.now() + 10 * 60_000; !me.ended && Date.now() < end; await sleep(250, undefined, { signal })) {
      if (await fetch(`${me.base}/capabilities`, { signal }).then(r => r.ok, () => false)) return me
      signal.throwIfAborted()
    }
    throw this.#died(me, 'did not start')
  }

  #died(me, what) {
    const log = ['stdout', 'stderr'].map(s => me.child.collected?.[s]?.readFrom(0).text ?? '').join('\n').trim().slice(-1500)
    void this.stop()
    return new SdError(`The local engine ${what}. ${/out of memory|failed to allocate|ErrorOutOfDeviceMemory/i.test(log) ? 'The graphics card ran out of memory: tell the user to close other programs that use it, or make it smaller.' : ''} Its last words:\n${log || '(none)'}`, 'SD_ENGINE_FAILED')
  }

  async #one(use, body, signal) {
    const me = await this.#up(use, signal)
    const ask = async (path, init) => {
      const res = await fetch(me.base + path, init).catch((cause) => { throw Object.assign(this.#died(me, 'stopped while working'), { cause }) })
      return { ok: res.ok, status: res.status, body: await res.json().catch(() => ({})) }
    }
    const sent = await ask(use === 'video' ? '/vid_gen' : '/img_gen', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!sent.body.id) throw new SdError(`The local engine refused the request: ${sent.body.error?.message ?? sent.body.error ?? sent.status}`, 'SD_GENERATION_FAILED')
    try {
      for (;;) {
        const { body: job } = await ask(`/jobs/${sent.body.id}`)
        if (job.status === 'completed') {
          const data = job.result?.images?.[0]?.b64_json ?? job.result?.b64_json
          if (data) return Buffer.from(data, 'base64')
        }
        if (['completed', 'failed', 'cancelled'].includes(job.status)) throw new SdError(`Nothing came out: ${job.error?.message ?? job.status}`, 'SD_GENERATION_FAILED')
        await sleep(500, undefined, { signal })
      }
    } catch (error) {
      // Stopped by the user: free the graphics card now. If the engine does not answer, end it.
      if (signal.aborted) await fetch(`${me.base}/jobs/${sent.body.id}/cancel`, { method: 'POST', signal: AbortSignal.timeout(3000) }).catch(() => this.stop())
      throw error
    }
  }
}
