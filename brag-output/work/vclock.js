// Virtual clock injected before any page script. Date, performance.now, timers and rAF all
// follow a virtual time line. In "auto" mode a real interval pumps it in real time (page load);
// in "manual" mode only the driver advances it, so every captured frame is a pure function of time.
;(() => {
  if (window.__vclock) return
  const cfg = window.__VCLOCK_CFG__ || {}
  const EPOCH = cfg.epoch ?? Date.UTC(2026, 9, 20, 21, 30, 0)
  const RealDate = Date
  const realPerfNow = performance.now.bind(performance)
  const realSetInterval = window.setInterval.bind(window)
  const realClearInterval = window.clearInterval.bind(window)
  const perfOffset = realPerfNow()

  let vt = 0
  let nextTimerId = 1
  const timers = new Map()
  let nextRafId = 1
  let rafCbs = new Map()

  class VDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(EPOCH + vt)
      else super(...args)
    }
    static now() {
      return EPOCH + vt
    }
  }
  VDate.parse = RealDate.parse
  VDate.UTC = RealDate.UTC
  window.Date = VDate

  performance.now = () => perfOffset + vt

  window.setTimeout = (fn, ms, ...args) => {
    const id = nextTimerId++
    timers.set(id, { fn, args, due: vt + Math.max(0, Number(ms) || 0), interval: 0 })
    return id
  }
  window.setInterval = (fn, ms, ...args) => {
    const id = nextTimerId++
    const iv = Math.max(4, Number(ms) || 0)
    timers.set(id, { fn, args, due: vt + iv, interval: iv })
    return id
  }
  window.clearTimeout = (id) => void timers.delete(id)
  window.clearInterval = (id) => void timers.delete(id)
  window.requestAnimationFrame = (cb) => {
    const id = nextRafId++
    rafCbs.set(id, cb)
    return id
  }
  window.cancelAnimationFrame = (id) => void rafCbs.delete(id)

  const channel = new MessageChannel()
  const waiting = []
  channel.port1.onmessage = () => waiting.shift()?.()
  const yieldTask = () =>
    new Promise((r) => {
      waiting.push(r)
      channel.port2.postMessage(0)
    })

  function runTimer(id, t) {
    if (t.interval) t.due = vt + t.interval
    else timers.delete(id)
    try {
      typeof t.fn === 'function' ? t.fn(...t.args) : eval(String(t.fn))
    } catch (e) {
      console.error('[vclock timer]', e)
    }
  }
  function nextDue(limit) {
    let best = null
    let bestId = 0
    for (const [id, t] of timers) {
      if (t.due <= limit && (!best || t.due < best.due || (t.due === best.due && id < bestId))) {
        best = t
        bestId = id
      }
    }
    return best ? [bestId, best] : null
  }
  function runRaf() {
    const cbs = [...rafCbs.values()]
    rafCbs = new Map()
    const ts = perfOffset + vt
    for (const cb of cbs) {
      try {
        cb(ts)
      } catch (e) {
        console.error('[vclock raf]', e)
      }
    }
  }

  // ── CSS animations / transitions follow virtual time in manual mode ──
  const tracked = new WeakMap()
  function syncAnimations() {
    for (const a of document.getAnimations()) {
      let rec = tracked.get(a)
      if (!rec) {
        rec = { v0: vt, ct0: manual ? 0 : Number(a.currentTime) || 0 }
        tracked.set(a, rec)
        try {
          a.pause()
        } catch {}
      }
      try {
        a.currentTime = rec.ct0 + (vt - rec.v0)
      } catch {}
    }
  }

  let manual = false
  let pump = 0
  let lastReal = realPerfNow()
  let busy = false

  async function stepTo(target) {
    for (let guard = 0; guard < 20000; guard++) {
      const next = nextDue(target)
      if (!next) break
      vt = Math.max(vt, next[1].due)
      runTimer(next[0], next[1])
      await yieldTask()
    }
    vt = target
    runRaf()
    await yieldTask()
  }
  // 60 Hz sub-steps: rAF fires twice per 30 fps video frame, like a real display.
  async function advance(ms) {
    const end = vt + ms
    while (vt < end - 1e-9) await stepTo(Math.min(end, vt + 1000 / 60))
    if (manual) syncAnimations()
  }

  function startPump() {
    lastReal = realPerfNow()
    pump = realSetInterval(async () => {
      if (busy) return
      busy = true
      const now = realPerfNow()
      const dt = now - lastReal
      lastReal = now
      try {
        await advance(dt)
      } finally {
        busy = false
      }
    }, 16)
  }
  startPump()

  window.__vclock = {
    get vt() {
      return vt
    },
    get manual() {
      return manual
    },
    async freeze() {
      realClearInterval(pump)
      while (busy) await new Promise((r) => channel.port2 && yieldTask().then(r))
      manual = true
      syncAnimations()
    },
    advance,
    sync: () => syncAnimations(),
    pendingTimers: () => timers.size,
  }
})()
