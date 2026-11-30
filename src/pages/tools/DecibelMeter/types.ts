export interface LangSeo {
  title: string
  description: string
  keywords: string
  ogTitle: string
  ogDescription: string
  twitterTitle: string
  twitterDescription: string
}

export interface LangAffiliateItem {
  icon: string
  name: string
  searchBase: string
  query: string
}

export interface LangFaqItem {
  q: string
  a: string
}

export interface LangGuide {
  h2: string
  p: string[]
  tableH3: string
  tableHead: string[]
  table: string[][]
  faqH3: string
  faq: LangFaqItem[]
  disclaimerFull: string
}

export interface LangUi {
  heroTitle: string
  heroSubtitle: string
  start: string
  pause: string
  resume: string
  reset: string
  current: string
  min: string
  avg: string
  max: string
  unit: string
  calibLabel: string
  day: string
  night: string
  saveReport: string
  format916: string
  format11: string
  micDenied: string
  statusIdle: string
  statusOk: string
  statusOver: string
  statusQuiet: string
  statusModerate: string
  statusLoud: string
  statusRisk: string
  analogyLibrary: string
  analogyConversation: string
  analogyVacuum: string
  analogyJet: string
  affiliateTitle: string
  hubTitle: string
  hubComingSoon: string
  disclaimer: string
  objWater: string
  objFlame: string
  objBeads: string
  objTree: string
  objGlass: string
  objFerro: string
  glassRestore: string
}

export interface LangData {
  lang: string
  htmlLang: string
  path: string
  label: string
  ogLocale: string
  order: number
  seo: LangSeo
  ui: LangUi
  affiliate: LangAffiliateItem[]
  guide: LangGuide
}
