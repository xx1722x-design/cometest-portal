// i18n.ts — adapted from the standalone db.cometest.com tool's i18n.js.
// Reads window.__I18N__ live on every call (instead of caching it once at
// module-eval time) so this module stays correct if the React route for
// /db is mounted more than once in the same tab (SPA back/forward nav),
// each time with a different language's dictionary assigned to
// window.__I18N__ right before init. Language switching itself still does
// a full navigation (see initI18n below) — same as the original site,
// where each language was its own pre-rendered URL.

export function t(key: string): string {
  const dict = (typeof window !== 'undefined' && (window as any).__I18N__) || {}
  return dict[key] ?? key
}

export function initI18n(lang: string): string {
  const select = document.getElementById('langSelect') as HTMLSelectElement | null
  if (select) {
    select.addEventListener('change', () => {
      if (select.value) window.location.href = select.value
    })
  }

  return lang
}
