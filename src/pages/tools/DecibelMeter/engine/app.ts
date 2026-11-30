// app.ts — adapted from the standalone db.cometest.com tool's app.js.
// Owns measurement only; UI chrome lives in DecibelMeter.tsx/css, i18n
// strings in i18n.ts, image export in report-card.ts.
//
// Adaptation from the original static-site version: everything that used
// to run once at module-eval time (DOM lookups, the Three.js visualizer,
// mutable state) now lives inside initDecibelMeter(), and `lang` / the
// theme attribute target are passed in explicitly instead of read from
// document.documentElement — so this module is safe to init/destroy
// every time the React route for /db mounts and unmounts, not just once
// per full page load like the original.

import { t, initI18n } from './i18n'
import { renderHub } from './shared-hub'
import { downloadReportCard } from './report-card'
import { createVisualizer } from './visualizer'

const CALIB_KEY = 'cometest_db_calib'
const DAYNIGHT_KEY = 'cometest_db_daynight'
const HISTORY_SECONDS = 30
const SAMPLE_INTERVAL_MS = 100

// KR floor-noise standard (환경부 층간소음 기준), dB
const KR_LIMITS = {
  day: { leq: 39, lmax: 57 },
  night: { leq: 34, lmax: 52 }
}

// WHO/OSHA-style bands with everyday analogies, used for every non-KR
// language. Keys resolve through t() so the analogy text matches the
// current page's language.
const WHO_BANDS = [
  { max: 40, level: 'quiet', analogyKey: 'analogyLibrary' },
  { max: 60, level: 'moderate', analogyKey: 'analogyConversation' },
  { max: 85, level: 'loud', analogyKey: 'analogyVacuum' },
  { max: 999, level: 'risk', analogyKey: 'analogyJet' }
]

// How a single 100ms sample may pull the displayed/graphed dB down, in dB.
// Chrome's getUserMedia occasionally hands back a near-silent "dropout"
// frame even with noiseSuppression/autoGainControl disabled; without this
// floor, a single glitch frame snaps the graph straight down to 0.
const MAX_DROP_PER_TICK = 18
// Exponential smoothing factor approximating a sound-level meter's "Fast"
// (~125ms) time-weighted response at a 100ms sample interval.
const DB_EMA_ALPHA = 0.45

function dbLevelFromValue(db: number) {
  for (const band of WHO_BANDS) {
    if (db < band.max) return band
  }
  return WHO_BANDS[WHO_BANDS.length - 1]
}

export function initDecibelMeter(lang: string, rootEl: HTMLElement) {
  const el = (id: string) => document.getElementById(id)

  const dom = {
    startBtn: el('startBtn') as HTMLButtonElement,
    pauseBtn: el('pauseBtn') as HTMLButtonElement,
    resetBtn: el('resetBtn') as HTMLButtonElement,
    currentDb: el('currentDb') as HTMLElement,
    statCurrent: el('statCurrent') as HTMLElement,
    statMin: el('statMin') as HTMLElement,
    statAvg: el('statAvg') as HTMLElement,
    statMax: el('statMax') as HTMLElement,
    statusBadge: el('statusBadge') as HTMLElement,
    analogy: el('analogy') as HTMLElement,
    graphCanvas: el('graphCanvas') as HTMLCanvasElement,
    calibSlider: el('calibSlider') as HTMLInputElement,
    calibValue: el('calibValue') as HTMLElement,
    dayNightToggle: el('dayNightToggle') as HTMLElement | null,
    saveReportBtn: el('saveReportBtn') as HTMLButtonElement,
    micMessage: el('micMessage') as HTMLElement,
    themeToggle: el('themeToggle') as HTMLButtonElement,
    objCanvas: el('objCanvas') as HTMLCanvasElement,
    objPills: el('objPills') as HTMLElement,
    glassRestoreBtn: el('glassRestoreBtn') as HTMLButtonElement
  }

  const visualizer = createVisualizer(dom.objCanvas, {
    onGlassShatter: (shattered: boolean) => {
      dom.glassRestoreBtn.hidden = !shattered
    }
  })

  const state = {
    audioCtx: null as AudioContext | null,
    analyser: null as AnalyserNode | null,
    stream: null as MediaStream | null,
    dataArray: null as Float32Array | null,
    rafId: null as number | null,
    sampleTimer: null as ReturnType<typeof setInterval> | null,
    running: false,
    paused: false,
    calibOffset: parseInt(localStorage.getItem(CALIB_KEY) || '0', 10),
    dayNight: localStorage.getItem(DAYNIGHT_KEY) || 'day',
    history: [] as { t: number; db: number }[],
    min: Infinity,
    max: -Infinity,
    sum: 0,
    count: 0,
    current: 0,
    startedAt: null as number | null,
    freqArray: null as Uint8Array | null,
    smoothedDb: null as number | null
  }

  function classifyKR(avg: number, max: number) {
    const limits = KR_LIMITS[state.dayNight as 'day' | 'night']
    const over = avg > limits.leq || max > limits.lmax
    return {
      level: over ? 'over' : 'ok',
      text: over ? t('statusOver') : t('statusOk'),
      limits
    }
  }

  function classifyWHO(current: number) {
    const band = dbLevelFromValue(current)
    return {
      level: band.level,
      text: t(`status${band.level[0].toUpperCase()}${band.level.slice(1)}`),
      analogy: t(band.analogyKey)
    }
  }

  function updateCalibUI() {
    dom.calibSlider.value = String(state.calibOffset)
    dom.calibValue.textContent = state.calibOffset > 0 ? `+${state.calibOffset}` : String(state.calibOffset)
  }

  function setupCalibration() {
    updateCalibUI()
    dom.calibSlider.addEventListener('input', () => {
      state.calibOffset = parseInt(dom.calibSlider.value, 10)
      dom.calibValue.textContent = state.calibOffset > 0 ? `+${state.calibOffset}` : String(state.calibOffset)
      localStorage.setItem(CALIB_KEY, String(state.calibOffset))
    })
  }

  function setupDayNight() {
    if (!dom.dayNightToggle) return // only rendered on the ko page (KR-standard only)
    const buttons = dom.dayNightToggle.querySelectorAll('button')
    buttons.forEach((btn) => {
      btn.classList.toggle('active', (btn as HTMLElement).dataset.mode === state.dayNight)
      btn.addEventListener('click', () => {
        state.dayNight = (btn as HTMLElement).dataset.mode || 'day'
        localStorage.setItem(DAYNIGHT_KEY, state.dayNight)
        buttons.forEach((b) => b.classList.toggle('active', b === btn))
        renderStatus()
      })
    })
  }

  async function startMeasuring() {
    try {
      dom.micMessage.textContent = ''
      state.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } as any
      })
    } catch {
      dom.micMessage.textContent = t('micDenied')
      return
    }

    const audioCtx: AudioContext = new ((window as any).AudioContext || (window as any).webkitAudioContext)()
    const source = audioCtx.createMediaStreamSource(state.stream!)
    const analyser = audioCtx.createAnalyser()
    analyser.fftSize = 2048
    source.connect(analyser)
    state.audioCtx = audioCtx
    state.analyser = analyser
    state.dataArray = new Float32Array(analyser.fftSize)
    state.freqArray = new Uint8Array(analyser.frequencyBinCount)

    state.running = true
    state.paused = false
    state.startedAt = state.startedAt || Date.now()

    dom.startBtn.disabled = true
    dom.pauseBtn.disabled = false
    dom.pauseBtn.textContent = t('pause')

    state.sampleTimer = setInterval(sampleLoop, SAMPLE_INTERVAL_MS)
    drawLoop()
  }

  function pauseMeasuring() {
    if (!state.running) return
    state.paused = !state.paused
    dom.pauseBtn.textContent = state.paused ? t('resume') : t('pause')
  }

  function stopStream() {
    if (state.stream) {
      state.stream.getTracks().forEach((track) => track.stop())
      state.stream = null
    }
    if (state.audioCtx) {
      state.audioCtx.close()
      state.audioCtx = null
    }
    if (state.sampleTimer) clearInterval(state.sampleTimer)
    if (state.rafId) cancelAnimationFrame(state.rafId)
  }

  function resetMeasuring() {
    stopStream()
    state.running = false
    state.paused = false
    state.history = []
    state.min = Infinity
    state.max = -Infinity
    state.sum = 0
    state.count = 0
    state.current = 0
    state.startedAt = null

    dom.startBtn.disabled = false
    dom.pauseBtn.disabled = true
    dom.pauseBtn.textContent = t('pause')
    dom.currentDb.textContent = '--'
    dom.statCurrent.textContent = '--'
    dom.statMin.textContent = '--'
    dom.statAvg.textContent = '--'
    dom.statMax.textContent = '--'
    dom.statusBadge.textContent = t('statusIdle')
    dom.statusBadge.dataset.level = 'idle'
    dom.analogy.textContent = ''
    clearCanvas()
    visualizer.setLevel(0, null)
    visualizer.reset()
    state.smoothedDb = null
  }

  function sampleLoop() {
    if (!state.analyser || state.paused) return
    state.analyser.getFloatTimeDomainData(state.dataArray as any)
    state.analyser.getByteFrequencyData(state.freqArray as any)

    let sumSquares = 0
    for (let i = 0; i < state.dataArray!.length; i++) {
      sumSquares += state.dataArray![i] * state.dataArray![i]
    }
    const rms = Math.sqrt(sumSquares / state.dataArray!.length)
    const dbfs = 20 * Math.log10(rms || 1e-10)
    // Approximate real-world SPL from dBFS; calibration slider corrects per-device mic gain.
    let rawDb = dbfs + 100 + state.calibOffset
    rawDb = Math.max(0, Math.min(140, rawDb))

    // Smooth + floor-protect the raw reading so a single dropout frame can't
    // snap the displayed/graphed value straight down to 0 (see MAX_DROP_PER_TICK).
    if (state.smoothedDb === null) {
      state.smoothedDb = rawDb
    } else {
      const flooredTarget = Math.max(rawDb, state.smoothedDb - MAX_DROP_PER_TICK)
      state.smoothedDb += (flooredTarget - state.smoothedDb) * DB_EMA_ALPHA
    }
    const db = state.smoothedDb

    state.current = db

    // Skip the very first ~300ms of samples unless a real signal already shows up
    // (getUserMedia often emits near-silent warm-up frames that would otherwise
    // permanently pin Min at 0).
    const elapsed = Date.now() - state.startedAt!
    if (elapsed >= 300 || db > 5) {
      state.min = Math.min(state.min, db)
      state.max = Math.max(state.max, db)
      state.sum += db
      state.count += 1
    }

    const now = Date.now()
    state.history.push({ t: now, db })
    const cutoff = now - HISTORY_SECONDS * 1000
    while (state.history.length && state.history[0].t < cutoff) state.history.shift()

    visualizer.setLevel(db, state.freqArray)
    renderStats()
    renderStatus()
  }

  function avgDb() {
    return state.count ? state.sum / state.count : 0
  }

  function renderStats() {
    const avg = avgDb()
    dom.currentDb.textContent = String(Math.round(state.current))
    dom.statCurrent.textContent = String(Math.round(state.current))
    dom.statMin.textContent = state.min === Infinity ? '--' : String(Math.round(state.min))
    dom.statAvg.textContent = String(Math.round(avg))
    dom.statMax.textContent = state.max === -Infinity ? '--' : String(Math.round(state.max))
  }

  function renderStatus() {
    const avg = avgDb()

    if (lang === 'ko') {
      const result = classifyKR(avg, state.max === -Infinity ? 0 : state.max)
      dom.statusBadge.textContent = result.text
      dom.statusBadge.dataset.level = result.level
      dom.analogy.textContent = `${t(state.dayNight)} · Leq ${result.limits.leq}dB / Lmax ${result.limits.lmax}dB`
    } else {
      const result = classifyWHO(state.current)
      dom.statusBadge.textContent = result.text
      dom.statusBadge.dataset.level = result.level
      dom.analogy.textContent = result.analogy
    }
  }

  function clearCanvas() {
    const ctx = dom.graphCanvas.getContext('2d')!
    const { width, height } = dom.graphCanvas
    ctx.clearRect(0, 0, width, height)
  }

  function resizeCanvas() {
    const canvas = dom.graphCanvas
    const ratio = window.devicePixelRatio || 1
    const displayWidth = canvas.clientWidth
    const displayHeight = canvas.clientHeight
    canvas.width = displayWidth * ratio
    canvas.height = displayHeight * ratio
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  }

  function drawLoop() {
    const canvas = dom.graphCanvas
    const ctx = canvas.getContext('2d')!
    const w = canvas.clientWidth
    const h = canvas.clientHeight

    ctx.clearRect(0, 0, w, h)

    // gridlines at 0/40/80/120 dB
    ctx.strokeStyle = 'rgba(148,163,184,0.18)'
    ctx.lineWidth = 1
    ;[0, 40, 80, 120].forEach((mark) => {
      const y = h - (mark / 120) * h
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(w, y)
      ctx.stroke()
    })

    if (state.history.length > 1) {
      const now = Date.now()
      const cs = getComputedStyle(rootEl)
      ctx.strokeStyle = cs.getPropertyValue('--accent').trim() || '#38bdf8'
      ctx.lineWidth = 2.5
      ctx.beginPath()
      state.history.forEach((point, i) => {
        const x = w - ((now - point.t) / (HISTORY_SECONDS * 1000)) * w
        const y = h - (Math.min(120, point.db) / 120) * h
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      })
      ctx.stroke()

      ctx.lineTo(w, h)
      ctx.lineTo(w - ((now - state.history[0].t) / (HISTORY_SECONDS * 1000)) * w, h)
      ctx.closePath()
      ctx.fillStyle = (cs.getPropertyValue('--accent').trim() || '#38bdf8') + '22'
      ctx.fill()
    }

    if (state.running) {
      state.rafId = requestAnimationFrame(drawLoop)
    }
  }

  function setupControls() {
    dom.startBtn.addEventListener('click', startMeasuring)
    dom.pauseBtn.addEventListener('click', pauseMeasuring)
    dom.resetBtn.addEventListener('click', resetMeasuring)

    dom.saveReportBtn.addEventListener('click', () => {
      const avg = avgDb()
      let verdictLevel: string, verdictText: string
      if (lang === 'ko') {
        const result = classifyKR(avg, state.max === -Infinity ? 0 : state.max)
        verdictLevel = result.level
        verdictText = result.text
      } else {
        const result = classifyWHO(state.current || avg)
        verdictLevel = result.level
        verdictText = result.text
      }
      const format = (document.querySelector('input[name="reportFormat"]:checked') as HTMLInputElement | null)?.value || '9:16'
      const durationSec = state.startedAt ? (Date.now() - state.startedAt) / 1000 : 0

      downloadReportCard({
        format,
        lang,
        avg,
        min: state.min === Infinity ? 0 : state.min,
        max: state.max === -Infinity ? 0 : state.max,
        durationSec,
        verdictLevel,
        verdictText
      })
    })
  }

  function setupTheme() {
    const THEME_KEY = 'cometest_db_theme'
    const saved = localStorage.getItem(THEME_KEY)
    if (saved) rootEl.dataset.theme = saved

    dom.themeToggle.addEventListener('click', () => {
      const current = rootEl.dataset.theme || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      const next = current === 'dark' ? 'light' : 'dark'
      rootEl.dataset.theme = next
      localStorage.setItem(THEME_KEY, next)
    })
  }

  function setupVisualizerPills() {
    const buttons = dom.objPills.querySelectorAll('button[data-mode]')
    const activate = (mode: string) => buttons.forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.mode === mode))
    activate(visualizer.getMode())

    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = (btn as HTMLElement).dataset.mode!
        visualizer.setMode(mode)
        activate(mode)
      })
    })

    dom.glassRestoreBtn.addEventListener('click', () => visualizer.restoreGlass())
  }

  function setupFAQ() {
    rootEl.querySelectorAll('.faq-item').forEach((item) => {
      const question = item.querySelector('.faq-question')!
      question.addEventListener('click', () => {
        item.classList.toggle('open')
      })
    })
  }

  const onWindowResize = () => resizeCanvas()
  const onBeforeUnload = () => stopStream()

  initI18n(lang)
  setupTheme()
  setupCalibration()
  setupDayNight()
  setupControls()
  setupVisualizerPills()
  setupFAQ()
  resizeCanvas()
  renderStatus()
  renderHub('hubGrid', lang, t('hubComingSoon'))

  window.addEventListener('resize', onWindowResize)
  window.addEventListener('beforeunload', onBeforeUnload)

  return {
    destroy() {
      stopStream()
      window.removeEventListener('resize', onWindowResize)
      window.removeEventListener('beforeunload', onBeforeUnload)
      visualizer.destroy()
    }
  }
}
