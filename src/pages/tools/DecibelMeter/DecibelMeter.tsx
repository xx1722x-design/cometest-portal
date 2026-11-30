import { useEffect, useMemo, useRef } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Header } from '../../../components/Header'
import { SiteFooter } from '../../../components/SiteFooter'
import { initDecibelMeter } from './engine/app'
import type { LangData } from './types'
import './decibel-meter.css'

import enData from './i18n/en.json'
import koData from './i18n/ko.json'
import jaData from './i18n/ja.json'
import deData from './i18n/de.json'
import frData from './i18n/fr.json'
import esData from './i18n/es.json'
import zhCnData from './i18n/zh-cn.json'
import zhTwData from './i18n/zh-tw.json'

const LANGS: LangData[] = [enData, koData, jaData, deData, frData, esData, zhTwData, zhCnData].sort(
  (a, b) => a.order - b.order
)

const SITE_ORIGIN = 'https://cometest.com'

function internalPath(lang: LangData): string {
  return lang.lang === 'en' ? '/db' : `/db/${lang.lang}`
}

function getLangData(code: string | undefined): LangData {
  if (!code) return enData
  return LANGS.find((l) => l.lang === code) || enData
}

// Updates (or creates) a <meta>/<link> tag and returns a function that
// restores the document to how it looked before this component mounted —
// so navigating away from /db via client-side routing doesn't leave this
// page's SEO tags behind on the rest of the portal.
function upsertHeadTag(
  tagName: 'meta' | 'link',
  matchAttr: string,
  matchValue: string,
  valueAttr: string,
  value: string
): () => void {
  const selector = `${tagName}[${matchAttr}="${matchValue}"]`
  const existing = document.head.querySelector<HTMLElement>(selector)
  if (existing) {
    const prev = existing.getAttribute(valueAttr)
    existing.setAttribute(valueAttr, value)
    return () => {
      if (prev === null) existing.removeAttribute(valueAttr)
      else existing.setAttribute(valueAttr, prev)
    }
  }
  const el = document.createElement(tagName)
  el.setAttribute(matchAttr, matchValue)
  el.setAttribute(valueAttr, value)
  document.head.appendChild(el)
  return () => el.remove()
}

function appendHeadTag(tagName: string, attrs: Record<string, string>, text?: string): () => void {
  const el = document.createElement(tagName)
  Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v))
  if (text !== undefined) el.textContent = text
  document.head.appendChild(el)
  return () => el.remove()
}

export function DecibelMeter() {
  const { lang: langParam } = useParams<{ lang?: string }>()
  const current = useMemo(() => getLangData(langParam), [langParam])
  const rootRef = useRef<HTMLDivElement>(null)

  // SEO: title, description, canonical, hreflang alternates, OG/Twitter, JSON-LD.
  useEffect(() => {
    const cleanups: (() => void)[] = []
    const prevTitle = document.title
    document.title = current.seo.title
    cleanups.push(() => {
      document.title = prevTitle
    })

    const prevHtmlLang = document.documentElement.lang
    document.documentElement.lang = current.htmlLang
    cleanups.push(() => {
      document.documentElement.lang = prevHtmlLang
    })

    const canonical = `${SITE_ORIGIN}${internalPath(current)}`

    cleanups.push(upsertHeadTag('meta', 'name', 'description', 'content', current.seo.description))
    cleanups.push(upsertHeadTag('meta', 'name', 'keywords', 'content', current.seo.keywords))
    cleanups.push(upsertHeadTag('meta', 'property', 'og:url', 'content', canonical))
    cleanups.push(upsertHeadTag('meta', 'property', 'og:title', 'content', current.seo.ogTitle))
    cleanups.push(upsertHeadTag('meta', 'property', 'og:description', 'content', current.seo.ogDescription))
    cleanups.push(upsertHeadTag('meta', 'property', 'twitter:url', 'content', canonical))
    cleanups.push(upsertHeadTag('meta', 'property', 'twitter:title', 'content', current.seo.twitterTitle))
    cleanups.push(upsertHeadTag('meta', 'property', 'twitter:description', 'content', current.seo.twitterDescription))

    cleanups.push(appendHeadTag('meta', { property: 'og:locale', content: current.ogLocale }))
    cleanups.push(appendHeadTag('link', { rel: 'canonical', href: canonical }))

    LANGS.forEach((l) => {
      cleanups.push(
        appendHeadTag('link', {
          rel: 'alternate',
          hreflang: l.htmlLang,
          href: `${SITE_ORIGIN}${internalPath(l)}`
        })
      )
    })
    cleanups.push(appendHeadTag('link', { rel: 'alternate', hreflang: 'x-default', href: `${SITE_ORIGIN}/db` }))

    const webAppJsonLd = {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'cometest.com/db - Real-Time Decibel Meter',
      url: `${SITE_ORIGIN}/db`,
      applicationCategory: 'UtilitiesApplication',
      operatingSystem: 'Any (Web Browser)',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      description:
        'A free, browser-based real-time decibel and floor-noise meter using the Web Audio API, with a Three.js 3D visualizer, noise-standard verdicts, and shareable PNG report cards.',
      inLanguage: LANGS.map((l) => l.htmlLang),
      isPartOf: { '@type': 'WebSite', name: 'Cometest', url: `${SITE_ORIGIN}/` }
    }
    cleanups.push(appendHeadTag('script', { type: 'application/ld+json' }, JSON.stringify(webAppJsonLd, null, 2)))

    const faqJsonLd = {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: current.guide.faq.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: { '@type': 'Answer', text: item.a }
      }))
    }
    cleanups.push(appendHeadTag('script', { type: 'application/ld+json' }, JSON.stringify(faqJsonLd, null, 2)))

    return () => cleanups.forEach((fn) => fn())
  }, [current])

  // Mount the vanilla measurement engine once the DOM for this language is painted.
  useEffect(() => {
    if (!rootRef.current) return
    ;(window as any).__I18N__ = current.ui
    const instance = initDecibelMeter(current.lang, rootRef.current)
    return () => instance.destroy()
  }, [current])

  return (
    <div className="portal-bg" style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      <Header />

      <div className="db-tool-page" ref={rootRef} id="dbToolRoot">
        <header className="site-header">
          <div className="container header-inner">
            <Link to="/" id="hubHomeLink" className="hub-logo">
              Cometest
            </Link>
            <div className="header-actions">
              <button id="themeToggle" className="icon-btn" aria-label="Toggle dark mode" type="button">
                🌓
              </button>
              <select id="langSelect" className="lang-select" aria-label="Language" defaultValue={internalPath(current)}>
                {LANGS.map((l) => (
                  <option key={l.lang} value={internalPath(l)}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </header>

        <main>
          <section className="hero container">
            <h1>{current.ui.heroTitle}</h1>
            <p className="subtitle">{current.ui.heroSubtitle}</p>
          </section>

          <section className="tool-card container" id="toolSection">
            <p id="micMessage" className="mic-message" role="alert"></p>

            <div className="stage-wrap" id="stageWrap">
              <canvas id="objCanvas" className="stage-canvas"></canvas>
              <div className="stage-hud-top">
                <span id="currentDb">--</span>
                <small>{current.ui.unit}</small>
              </div>
              <div className="stage-hud-bottom">
                <span className="badge" id="statusBadge" data-level="idle">
                  {current.ui.statusIdle}
                </span>
                <span className="analogy" id="analogy"></span>
              </div>
              <button id="glassRestoreBtn" className="stage-restore-btn" type="button" hidden>
                {current.ui.glassRestore}
              </button>
            </div>
            <div className="obj-pills" id="objPills">
              <button type="button" data-mode="water" aria-label={current.ui.objWater} title={current.ui.objWater}>
                💧
              </button>
              <button type="button" data-mode="flame" aria-label={current.ui.objFlame} title={current.ui.objFlame}>
                🔥
              </button>
              <button type="button" data-mode="beads" aria-label={current.ui.objBeads} title={current.ui.objBeads}>
                ⚪
              </button>
              <button type="button" data-mode="tree" aria-label={current.ui.objTree} title={current.ui.objTree}>
                🌳
              </button>
              <button type="button" data-mode="glass" aria-label={current.ui.objGlass} title={current.ui.objGlass}>
                🍷
              </button>
              <button type="button" data-mode="ferro" aria-label={current.ui.objFerro} title={current.ui.objFerro}>
                🫧
              </button>
            </div>

            <div className="controls">
              <button id="startBtn" className="btn btn-primary" type="button">
                {current.ui.start}
              </button>
              <button id="pauseBtn" className="btn" type="button" disabled>
                {current.ui.pause}
              </button>
              <button id="resetBtn" className="btn btn-ghost" type="button">
                {current.ui.reset}
              </button>
            </div>

            <div className="stats-grid">
              <div className="stat-card">
                <span className="stat-label">{current.ui.current}</span>
                <span className="stat-value" id="statCurrent">--</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">{current.ui.min}</span>
                <span className="stat-value" id="statMin">--</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">{current.ui.avg}</span>
                <span className="stat-value" id="statAvg">--</span>
              </div>
              <div className="stat-card">
                <span className="stat-label">{current.ui.max}</span>
                <span className="stat-value" id="statMax">--</span>
              </div>
            </div>

            <canvas id="graphCanvas" className="graph-canvas" height={160}></canvas>

            <div className="settings-row">
              <div className="calibration">
                <label htmlFor="calibSlider">
                  <span>{current.ui.calibLabel}</span> <span id="calibValue">0</span> dB
                </label>
                <input type="range" id="calibSlider" min={-20} max={20} defaultValue={0} step={1} />
              </div>

              {current.lang === 'ko' && (
                <div className="daynight-toggle" id="dayNightToggle">
                  <button type="button" data-mode="day" className="active">
                    {current.ui.day}
                  </button>
                  <button type="button" data-mode="night">
                    {current.ui.night}
                  </button>
                </div>
              )}
            </div>

            <button id="saveReportBtn" className="btn btn-secondary full-width" type="button">
              {current.ui.saveReport}
            </button>
            <div className="report-format">
              <label>
                <input type="radio" name="reportFormat" value="9:16" defaultChecked /> <span>{current.ui.format916}</span>
              </label>
              <label>
                <input type="radio" name="reportFormat" value="1:1" /> <span>{current.ui.format11}</span>
              </label>
            </div>
          </section>

          {/* AdSense slot 1: fixed-height placeholder to avoid CLS. */}
          <div className="ad-slot container" aria-hidden="true">
            <span className="ad-slot-label">AD</span>
          </div>

          <section className="affiliate container">
            <h2>{current.ui.affiliateTitle}</h2>
            <div className="affiliate-grid">
              {current.affiliate.map((item) => {
                const href = item.searchBase + encodeURIComponent(item.query).replace(/%20/g, '+')
                return (
                  <a key={item.name} className="affiliate-card" href={href} target="_blank" rel="nofollow sponsored noopener">
                    <span className="affiliate-icon">{item.icon}</span>
                    <span>{item.name}</span>
                  </a>
                )
              })}
            </div>
          </section>

          <section className="guide container">
            <h2>{current.guide.h2}</h2>
            {current.guide.p.map((p, i) => (
              <p key={i}>{p}</p>
            ))}
            <h3>{current.guide.tableH3}</h3>
            <div className="table-wrap">
              <table className="db-table">
                <thead>
                  <tr>
                    {current.guide.tableHead.map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {current.guide.table.map((row, i) => (
                    <tr key={i}>
                      {row.map((cell, j) => (
                        <td key={j}>{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <h3>{current.guide.faqH3}</h3>
            <div className="faq-list">
              {current.guide.faq.map((item, i) => (
                <div className="faq-item" key={i}>
                  <button className="faq-question" type="button">
                    {item.q}
                  </button>
                  <div className="faq-answer">
                    <p>{item.a}</p>
                  </div>
                </div>
              ))}
            </div>

            <p className="disclaimer">{current.guide.disclaimerFull}</p>
          </section>

          {/* AdSense slot 2: fixed-height placeholder to avoid CLS. */}
          <div className="ad-slot container" aria-hidden="true">
            <span className="ad-slot-label">AD</span>
          </div>

          <section className="hub-section container">
            <h2>{current.ui.hubTitle}</h2>
            <div className="hub-grid" id="hubGrid"></div>
          </section>
        </main>
      </div>

      <SiteFooter />
    </div>
  )
}
