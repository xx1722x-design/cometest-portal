// shared-hub.ts — adapted from the standalone db.cometest.com tool's
// shared-hub.js. Renders the cross-tool hub grid from /data/tools.json
// (served as a static asset from public/data/tools.json). `lang` is now
// passed in explicitly instead of read from document.documentElement, so
// this module has no dependency on global DOM state outside its container.

const CURRENT_TOOL_ID = 'db'

export async function renderHub(containerId: string, lang: string, comingSoonLabel: string) {
  const container = document.getElementById(containerId)
  if (!container) return

  let data: any
  try {
    const res = await fetch('/data/tools.json', { cache: 'force-cache' })
    data = await res.json()
  } catch {
    return // hub is decorative; fail silently if offline
  }

  container.innerHTML = ''

  data.tools
    .filter((tool: any) => tool.id !== CURRENT_TOOL_ID)
    .forEach((tool: any) => {
      const card = document.createElement(tool.status === 'live' ? 'a' : 'div')
      card.className = 'hub-card' + (tool.status === 'soon' ? ' hub-card-soon' : '')
      if (tool.status === 'live') {
        ;(card as HTMLAnchorElement).href = tool.url
        card.setAttribute('rel', 'noopener')
      }
      const name = tool.name[lang] || tool.name.en
      const desc = tool.desc[lang] || tool.desc.en
      card.innerHTML = `
        <span class="hub-icon">${tool.icon}</span>
        <span class="hub-name">${name}</span>
        <span class="hub-desc">${desc}</span>
        ${tool.status === 'soon' ? `<span class="hub-badge">${comingSoonLabel}</span>` : ''}
      `
      container.appendChild(card)
    })
}
