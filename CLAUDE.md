# Cometest Portal - Development Guidelines

## Project Overview
Cometest Portal is an interactive 3D web platform for educational simulations and games built with React, Three.js, and Vite. The portal provides users with immersive learning experiences through 3D visualizations.

## Architecture

### Data Structure
- **Games**: Located in `src/config/gamesData.ts` - Web games with specific IDs
- **Simulations**: Located in `src/config/simulationsData.ts` - Educational 3D simulations with category assignments

### Routing Structure
```
/                           → Home/Index page
/game                       → Generic games/labs list (Web Games tab only)
/game/:gameId              → Specific game renderer
/simulation/:simulationId  → Specific simulation renderer
/chemistry                 → Dedicated Chemistry category page
/category/:categoryId      → Other category pages
```

### Category Organization
Categories are STRICTLY divided:
- **Web Games**: Only games appear on `/game` route
- **Category Pages**: Each specialized category gets a dedicated route:
  - `/chemistry` → Physics & Chemistry simulations (physics_chemistry category)
  - Future: Biology, Earth Science, etc.

## CATEGORY & ROUTING STRICT RULE 🚨

### MANDATORY REQUIREMENTS FOR ALL SIMULATIONS:
1. **EVERY simulation MUST have a `category` property** in `simulationsData.ts`
   - Example: `category: 'physics_chemistry'` for chemistry simulations
   
2. **NEVER append simulations to generic lists**
   - Physics & Chemistry simulations MUST ONLY appear on `/chemistry` page
   - MUST be removed from the generic `/game` Educational Labs tab
   
3. **Strict User Flow**:
   ```
   Home → Click Category (Chemistry) → See filtered simulations → Click simulation card → Enter 3D canvas
   ```

4. **No Hardcoded Dummy Data**
   - NEVER hardcode "Sample Simulation 1", "Sample 2", etc.
   - ALWAYS use `.filter()` on the central SIMULATIONS_DATA array
   - ALWAYS use the `getSimulationsByCategory()` helper function

5. **Back Button Navigation**
   - Chemistry simulations MUST have smart back button that returns to `/chemistry`
   - Implemented in `Simulation.tsx` with category-aware logic

### Implementation Checklist for New Simulations:
- [ ] Add simulation object to `SIMULATIONS_DATA` with proper `category` field
- [ ] Create component in `src/components/simulations/`
- [ ] Add lazy import to `Simulation.tsx`
- [ ] Add case to renderSimulation switch statement
- [ ] Update `Simulation.tsx` handleBackClick to recognize new category
- [ ] Test routing: click category → see simulation in list → click card → load simulation → click back → return to category page
- [ ] Do NOT add to generic `/game` route

## Key Files & Responsibilities

| File | Purpose | Strict Rule |
|------|---------|------------|
| `src/config/simulationsData.ts` | Central simulation registry | MUST have category for every sim |
| `src/pages/ChemistryPage.tsx` | Chemistry category page | ONLY shows physics_chemistry sims via filter |
| `src/pages/GameList.tsx` | Generic game/lab list | MUST NOT show physics_chemistry sims |
| `src/pages/Simulation.tsx` | Universal sim renderer | MUST have smart back button logic |
| `src/components/SimulationCard.tsx` | Card UI component | Reusable, no hardcoded data |

## Common Pitfalls to Avoid

❌ **DO NOT:**
- Mix simulations into the generic `/game` route
- Hardcode simulation cards in category pages
- Create simulations without a category assignment
- Show same simulation in multiple category pages

✅ **DO:**
- Use `.filter()` and `getSimulationsByCategory()` for filtering
- Assign ONE category per simulation
- Use dedicated category pages for grouped simulations
- Test the full routing flow before committing

## Testing Checklist
Before deploying any simulation or category changes:
1. [ ] Navigate to `/chemistry` - verify only physics_chemistry sims appear
2. [ ] Navigate to `/game` Educational Labs - verify NO physics_chemistry sims
3. [ ] Click chemistry simulation card - verify it loads
4. [ ] Click back button - verify returns to `/chemistry` (not `/game`)
5. [ ] Inspect browser console - no routing errors
6. [ ] Test TypeScript build: `npm run build`
7. [ ] Test dev server: `npm run dev`

---

## `/db` — Decibel Meter tool

`src/pages/tools/DecibelMeter/` (component: `DecibelMeter.tsx`, mounted
at route `/db` and `/db/:lang`) is a React/TS **port** of a separate,
standalone project: `D:\WebTools\db-cometest` (deployed independently at
`db.cometest.com` on Cloudflare, not Vercel). Same file-naming
convention on both sides (`app.ts`↔`app.js`, `visualizer.ts`↔
`visualizer.js`, `i18n.ts`↔`i18n.js`, `report-card.ts`↔
`report-card.js`, same 8 `i18n/*.json` languages: en/ko/ja/de/fr/es/
zh-tw/zh-cn) but **the two do not sync automatically** — a fix on one
side must be re-applied by hand on the other if it should apply to
both. If a report mentions `db.cometest.com` specifically (not
`cometest.com/db`), that's the *other* repo — see its `CLAUDE.md`.

Key files:
- `src/pages/tools/DecibelMeter/DecibelMeter.tsx` — the page component.
  Renders the portal's shared `<Header />` **and then its own second
  `<header className="site-header">`** (logo + theme toggle + language
  `<select>`) copied verbatim from the standalone site's markup — this
  is a known duplicate-header issue (see "Known issues" below).
- `decibel-meter.css` — scoped entirely under `.db-tool-page` (adapted
  from the standalone site's `style.css`, which wrote unscoped `:root`/
  `body` rules; here everything is prefixed so it can't leak into the
  rest of the portal). Defines its own `--bg`/`--text`/`--accent` etc.
  CSS variable set independent of the portal's own theme tokens — this
  is the root cause of the hero-title contrast bug (see below).
- `engine/*.ts` — the measurement/visualizer/report-card logic, ported
  near-verbatim from the standalone project's `js/*.js`.
- `i18n/*.json` — same 8-language content as the standalone project's
  `data/i18n/*.json`.

### Known issues (reported 2026-11-30, fix in progress / not yet applied)

1. **Hero title unreadable**: `.hero h1` in `decibel-meter.css` doesn't
   set an explicit `color`, so it inherits `.db-tool-page`'s own
   `--text` variable — which may not have enough contrast against
   whatever background is actually painted behind it once this page is
   nested inside the portal's layout/theme (as opposed to being its own
   standalone page with full control of `<body>` background).
2. **Duplicate header bar**: portal's `<Header />` renders, then
   `DecibelMeter.tsx` renders a second full header row (Cometest logo +
   🌓 theme toggle + language dropdown) right below it. Needs
   reconciling — likely either drop the page's own header entirely and
   wire theme/language controls into the portal's shared `<Header />`,
   or visually merge them.
3. **Start button / 3D stage styling** needs to be brought in line with
   the portal's actual design tokens (not just the standalone site's
   own `--accent` etc., which were never designed to coexist with the
   portal's look).

Diagnosis was in progress (reading `decibel-meter.css`, `Header.tsx`,
portal `theme.ts`/`src/styles/portal.css` to find the actual portal
color tokens to align to) when work was paused — not yet fixed as of
this note. Whoever picks this up next: start by reading
`src/components/Header.tsx` and `src/theme.ts` / `src/styles/portal.css`
for the portal's real tokens, then reconcile `decibel-meter.css`'s
independent `--bg`/`--text`/`--accent` set against them rather than
hardcoding new colors.

Deploy for this project is `npm run build` + git commit/push + Vercel
(this repo has `.vercel/` already configured) — **different from** the
standalone project's Cloudflare/Wrangler deploy.
