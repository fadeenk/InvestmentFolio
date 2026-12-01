// Video stage: camera on the real app root, captions, fake cursor. Everything is a pure function of t.
;(() => {
  const VAULT_SVG =
    '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"><rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/><path d="m7.9 7.9l2.7 2.7"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/><path d="m13.4 10.6l2.7-2.7"/><circle cx="7.5" cy="16.5" r=".5" fill="currentColor"/><path d="m7.9 16.1l2.7-2.7"/><circle cx="16.5" cy="16.5" r=".5" fill="currentColor"/><path d="m13.4 13.4l2.7 2.7"/><circle cx="12" cy="12" r="2"/></g></svg>'

  const css = `
  html { background-color: #07090c !important;
    background-image:
      radial-gradient(900px 520px at 50% 58%, rgba(0, 200, 83, 0.10), transparent 70%),
      radial-gradient(1400px 700px at 50% 120%, rgba(64, 196, 255, 0.05), transparent 70%),
      linear-gradient(rgba(255,255,255,0.022) 1px, transparent 1px),
      linear-gradient(90deg, rgba(255,255,255,0.022) 1px, transparent 1px) !important;
    background-size: auto, auto, 48px 48px, 48px 48px !important;
    background-position: 0 0, 0 0, 12px 30px, 12px 30px !important; }
  body { background: transparent !important; overflow: hidden !important; }
  #__nuxt { position: fixed !important; left: 0; top: 0; width: 1440px; height: 810px; transform-origin: 0 0;
    overflow: hidden; background: var(--color-bg); }
  #vue-tracer-overlay, nuxt-devtools-inspect-panel, #nuxt-devtools-container, #nuxt-devtools-anchor { display: none !important; }
  .apexcharts-toolbar { display: none !important; }
  .apexcharts-bar-series .apexcharts-datalabels, .apexcharts-bar-series .apexcharts-bar-stacked-total, .apexcharts-bar-series text { display: none !important; }
  input { caret-color: transparent !important; }
  .page-leave-active { transition: none !important; opacity: 0 !important; }
  .page-enter-active, .page-enter-from { transition: none !important; opacity: 1 !important; transform: none !important; }
  #brag { position: fixed; inset: 0; z-index: 2147483000; pointer-events: none; color: #e8eaed;
    font-family: 'Public Sans', sans-serif; -webkit-font-smoothing: antialiased; }
  #brag .ln { position: absolute; left: 0; top: 0; white-space: nowrap; will-change: opacity, transform; }
  #brag em { font-style: normal; color: #00e676; }
  .hero { font-weight: 600; font-size: 52px; line-height: 1.08; letter-spacing: -0.025em; }
  .kick { font-family: 'JetBrains Mono', monospace; font-size: 13px; font-weight: 500; letter-spacing: 0.04em; color: #00e676; }
  .kick b { color: #9aa0a6; font-weight: 500; }
  .cap { font-weight: 600; font-size: 31px; letter-spacing: -0.018em; }
  .brand { display: flex; align-items: center; gap: 18px; font-weight: 700; font-size: 84px; letter-spacing: -0.035em; }
  .brand svg { width: 70px; height: 70px; color: #00e676; }
  .tag { font-size: 25px; line-height: 1.38; color: #9aa0a6; font-weight: 400; letter-spacing: -0.005em; }
  .url { font-family: 'JetBrains Mono', monospace; font-weight: 500; font-size: 22px; color: #00e676; letter-spacing: 0.01em; }
  .url b { color: #5f6368; font-weight: 500; }
  #b-dip { position: absolute; inset: 0; background: #0f1117; opacity: 0; }
  #b-cursor { position: absolute; left: 0; top: 0; width: 26px; height: 26px; opacity: 0; filter: drop-shadow(0 3px 6px rgba(0,0,0,.55)); }
  #b-ripple { position: absolute; left: 0; top: 0; width: 40px; height: 40px; margin: -20px 0 0 -20px; border-radius: 50%;
    border: 2px solid #00e676; opacity: 0; }
  `
  const style = document.createElement('style')
  style.id = 'brag-style'
  style.textContent = css
  document.head.appendChild(style)

  const root = document.createElement('div')
  root.id = 'brag'
  root.innerHTML = `
    <div class="ln hero" id="h1">A portfolio tracker</div>
    <div class="ln hero" id="h2">that <em>can’t see</em></div>
    <div class="ln hero" id="h3">your portfolio.</div>

    <div class="ln kick" id="k1"><b>$</b> open ~/dashboard</div>
    <div class="ln cap" id="c1">Every account. One encrypted vault.</div>
    <div class="ln kick" id="k2"><b>$</b> open ~/positions</div>
    <div class="ln cap" id="c2">Gains, losses and holding periods for every position.</div>
    <div class="ln kick" id="k3"><b>$</b> open ~/transactions</div>
    <div class="ln cap" id="c3">Years of trades. Filter them as you type.</div>
    <div class="ln kick" id="k4"><b>$</b> open ~/income</div>
    <div class="ln cap" id="c4">Every dividend and interest payment, by month.</div>

    <div class="ln hero" id="l1">Lock it.</div>
    <div class="ln hero" id="l2"><em>Gone</em> from memory.</div>

    <div class="ln brand" id="e1">${VAULT_SVG}<span>iFolio</span></div>
    <div class="ln tag" id="e2">Private portfolio tracker —<br>all data encrypted at rest.</div>
    <div class="ln url" id="e3"><b>→</b> ifolio.mrkannah.com</div>

    <div id="b-dip"></div>
    <div id="b-ripple"></div>
    <div id="b-cursor"><svg viewBox="0 0 26 26" width="26" height="26"><path d="M4 2.5 L4 21 L8.9 16.6 L12.2 24 L15.6 22.5 L12.4 15.3 L19 15.3 Z" fill="#ffffff" stroke="#0b0d12" stroke-width="1.4" stroke-linejoin="round"/></svg></div>
  `
  document.body.appendChild(root)
  const $ = (id) => root.querySelector('#' + id)
  const app = document.getElementById('__nuxt')

  // ── math ──
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
  const lerp = (a, b, u) => a + (b - a) * u
  const prog = (t, t0, t1) => clamp((t - t0) / (t1 - t0))
  const easeInOut = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2)
  const easeOut = (u) => 1 - Math.pow(1 - u, 3)
  const easeOutQuint = (u) => 1 - Math.pow(1 - u, 5)
  const easeIn = (u) => u * u * u

  // ── camera ──
  const HERO = { s: 1.5, cx: 1030, cy: 418, w: 0 } // card centre (720,405) lands at (cx,cy)
  const camHero = (s) => ({ s, x: HERO.cx - 720 * s, y: HERO.cy - 405 * s, w: 0 })
  const FULL = { s: 1, x: 0, y: 0, w: 0 }
  const WS = 0.85
  const WIN = { s: WS, x: (1440 - 1440 * WS) / 2, y: 108, w: 1 }
  const mix = (a, b, u) => ({ s: lerp(a.s, b.s, u), x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), w: lerp(a.w, b.w, u) })

  const T = (window.__T = {
    reveal: 4.0,
    toFull: 5.0,
    toWin0: 5.3,
    toWin1: 6.1,
    lock: 17.5,
  })

  function camera(t) {
    if (t < T.reveal) return camHero(lerp(1.5, 1.58, easeInOut(prog(t, 0, T.reveal))))
    if (t < T.toWin0) return mix(camHero(1.58), FULL, easeOutQuint(prog(t, T.reveal, T.toFull + 0.15)))
    if (t < T.lock + 0.2) {
      const u = easeInOut(prog(t, T.toWin0, T.toWin1))
      return mix(FULL, WIN, u)
    }
    return camHero(lerp(1.5, 1.56, easeInOut(prog(t, T.lock + 0.2, 23.5))))
  }

  // ── text in/out ──
  function textState(t, tin, tout, opts = {}) {
    const dur = opts.dur ?? 0.45
    const outDur = opts.outDur ?? 0.22
    const a = easeOutQuint(prog(t, tin, tin + dur))
    const b = easeIn(prog(t, tout, tout + outDur))
    return { o: a * (1 - b), y: (1 - a) * (opts.dy ?? 18) - b * 10, blur: (1 - a) * 8 + b * 4 }
  }
  function place(el, x, y, st) {
    el.style.opacity = st.o.toFixed(4)
    el.style.transform = `translate(${x}px, ${(y + st.y).toFixed(2)}px)`
    el.style.filter = st.blur > 0.05 ? `blur(${st.blur.toFixed(2)}px)` : 'none'
  }

  function captions(t) {
    // Hook
    const hx = 96
    const hy = 418 - 30 - 58
    place($('h1'), hx, hy, textState(t, 0.1, 3.55))
    place($('h2'), hx, hy + 58, textState(t, 0.22, 3.6))
    place($('h3'), hx, hy + 116, textState(t, 0.34, 3.65))
    // Window captions
    const cx = WIN.x
    const caps = [
      [1, 5.85, 7.84],
      [2, 8.1, 11.34],
      [3, 11.62, 14.84],
      [4, 15.1, 17.42],
    ]
    for (const [i, tin, tout] of caps) {
      place($('k' + i), cx, 34, textState(t, tin, tout, { dy: 10 }))
      place($('c' + i), cx, 54, textState(t, tin + 0.08, tout, { dy: 14 }))
    }
    // Lock + end card
    place($('l1'), hx, 418 - 59, textState(t, 17.78, 19.6))
    place($('l2'), hx, 418 - 1, textState(t, 17.92, 19.64))
    place($('e1'), hx - 4, 282, textState(t, 19.88, 99, { dur: 0.55 }))
    place($('e2'), hx, 400, textState(t, 20.03, 99))
    place($('e3'), hx, 500, textState(t, 20.18, 99))
    // Dip through background at the lock
    const dip = easeOut(prog(t, T.lock - 0.075, T.lock - 0.005)) * (1 - easeInOut(prog(t, T.lock + 0.25, T.lock + 0.5)))
    $('b-dip').style.opacity = dip.toFixed(4)
  }

  // ── scroll the app's content column per page ──
  const scrollPlan = {
    Dashboard: (t) => 470 * easeInOut(prog(t, 6.25, 7.45)),
    Positions: (t) => 300 * easeInOut(prog(t, 8.7, 10.75)),
    Transactions: () => 0,
    Income: (t, max) => max * easeInOut(prog(t, 15.4, 16.65)),
  }
  function scroll(t) {
    const sc = app.querySelector('.min-h-0.flex-1.overflow-y-auto')
    if (!sc) return
    const name = app.querySelector('main h1.sr-only')?.textContent?.trim()
    const fn = scrollPlan[name]
    if (!fn) return
    const max = Math.max(0, sc.scrollHeight - sc.clientHeight)
    sc.scrollTop = Math.round(Math.min(max, fn(t, max)))
  }

  function render(t) {
    const c = camera(t)
    app.style.transform = `translate(${c.x.toFixed(3)}px, ${c.y.toFixed(3)}px) scale(${c.s.toFixed(5)})`
    const r = (c.w * 7) / c.s
    app.style.borderRadius = r > 0.05 ? `${r.toFixed(2)}px` : '0px'
    app.style.boxShadow =
      c.w > 0.001
        ? `0 0 0 ${(1 / c.s).toFixed(3)}px rgba(255,255,255,${(0.09 * c.w).toFixed(3)}), 0 ${(40 * c.w).toFixed(1)}px ${(120 * c.w).toFixed(1)}px rgba(0,0,0,${(0.6 * c.w).toFixed(3)}), 0 0 ${(90 * c.w).toFixed(1)}px rgba(0,200,83,${(0.07 * c.w).toFixed(3)})`
        : 'none'
    captions(t)
    scroll(t)
    return c
  }

  function cursor({ x, y, o, press, ripple }) {
    const cur = $('b-cursor')
    cur.style.opacity = o.toFixed(3)
    cur.style.transform = `translate(${(x - 4).toFixed(2)}px, ${(y - 2.5).toFixed(2)}px) scale(${(1 - 0.12 * press).toFixed(3)})`
    cur.style.transformOrigin = '4px 2.5px'
    const rp = $('b-ripple')
    if (ripple >= 0 && ripple <= 1) {
      rp.style.opacity = ((1 - ripple) * 0.9).toFixed(3)
      rp.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${(0.25 + easeOut(ripple) * 0.85).toFixed(3)})`
    } else rp.style.opacity = '0'
  }

  function rect(sel) {
    let el
    if (sel.startsWith('text:')) {
      const [, tag, txt] = sel.split(':')
      el = [...document.querySelectorAll(tag)].find((e) => e.textContent.trim() === txt)
    } else el = document.querySelector(sel)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, left: r.left }
  }

  // ── cursor choreography: targets are live element rects, so it tracks the camera ──
  let plan = { moves: [], opacity: [], clicks: [] }
  function resolve(target, cam) {
    if (target.sel) {
      const r = rect(target.sel)
      if (!r) return null
      const x = target.ax != null ? r.left + target.ax * cam.s : r.x + (target.dx ?? 0) * cam.s
      return { x, y: r.y + (target.dy ?? 0) * cam.s }
    }
    return { x: target.x, y: target.y }
  }
  function cursorAt(t, cam) {
    const moves = plan.moves.filter((m) => m.t0 <= t)
    if (!moves.length) return { x: 1300, y: 700 }
    const m = moves[moves.length - 1]
    const to = resolve(m.to, cam)
    if (!to) return { x: 1300, y: 700 }
    if (t >= m.t1 || m.t1 <= m.t0) return to
    const prev = moves.length > 1 ? resolve(moves[moves.length - 2].to, cam) ?? to : to
    const u = easeInOut(prog(t, m.t0, m.t1))
    // slight arc so moves feel hand-made
    const ax = -(to.y - prev.y) * 0.08 * Math.sin(Math.PI * u)
    const ay = (to.x - prev.x) * 0.08 * Math.sin(Math.PI * u)
    return { x: lerp(prev.x, to.x, u) + ax, y: lerp(prev.y, to.y, u) + ay }
  }
  function opacityAt(t) {
    const k = plan.opacity
    if (!k.length) return 0
    if (t <= k[0][0]) return k[0][1]
    for (let i = 1; i < k.length; i++) if (t <= k[i][0]) return lerp(k[i - 1][1], k[i][1], prog(t, k[i - 1][0], k[i][0]))
    return k[k.length - 1][1]
  }
  function frame(t) {
    const cam = render(t)
    const p = cursorAt(t, cam)
    const o = opacityAt(t)
    let press = 0
    let ripple = -1
    for (const c of plan.clicks) {
      if (t >= c - 0.06 && t <= c + 0.14) press = t < c ? prog(t, c - 0.06, c) : 1 - prog(t, c, c + 0.14)
      if (t >= c && t <= c + 0.42) ripple = prog(t, c, c + 0.42)
    }
    cursor({ x: p.x, y: p.y, o, press, ripple })
    const name = app.querySelector('main h1.sr-only')?.textContent?.trim() ?? document.querySelector('h1.sr-only')?.textContent?.trim()
    return { x: p.x, y: p.y, o, name, path: location.pathname }
  }

  window.__stage = { render, cursor, rect, camera, frame, setPlan: (p) => (plan = p) }
})()
