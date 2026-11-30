// @ts-nocheck
// report-card.ts — ported verbatim from the standalone db.cometest.com tool.
// Renders a shareable PNG result card via Canvas 2D.
// Pure function of the stats passed in; no DOM/measurement knowledge.

const LEVEL_COLORS = {
  ok: ["#10b981", "#059669"],
  quiet: ["#10b981", "#059669"],
  moderate: ["#f59e0b", "#d97706"],
  over: ["#f97316", "#ea580c"],
  loud: ["#f97316", "#ea580c"],
  risk: ["#ef4444", "#b91c1c"],
  idle: ["#64748b", "#475569"]
};

// System font stack covering Latin + CJK scripts across Windows/macOS/
// Linux/Android, so the card renders correctly for all 8 site languages
// without fetching any web font.
const FONT_STACK =
  "'Segoe UI', system-ui, -apple-system, 'Noto Sans', 'Malgun Gothic', 'Apple SD Gothic Neo', " +
  "'Hiragino Sans', 'Yu Gothic', 'Microsoft YaHei', 'PingFang SC', 'PingFang TC', " +
  "'Noto Sans CJK KR', 'Noto Sans CJK JP', 'Noto Sans CJK SC', 'Noto Sans CJK TC', Arial, sans-serif";
function font(weight, px) {
  return `${weight} ${px}px ${FONT_STACK}`;
}

// Short labels for the report card chrome. Falls back to English for any
// language not listed (keeps this file self-contained per the project's
// "no cross-module dependency" rule — the big UI dictionary lives in
// data/i18n/, this is just the handful of strings this canvas needs).
const LABELS = {
  en: { title: "Noise Measurement Report", min: "MIN", max: "MAX", duration: "DURATION", avgUnit: "dB AVG", disclaimer: "Reference measurement only — not valid as legal evidence.", locale: "en-US", durationFmt: (m, s) => `${m}m ${s}s` },
  ko: { title: "소음 측정 결과", min: "최소", max: "최고", duration: "측정시간", avgUnit: "dB 평균", disclaimer: "참고용 측정 결과이며 법적 증거 효력이 없습니다.", locale: "ko-KR", durationFmt: (m, s) => `${m}분 ${s}초` },
  ja: { title: "騒音測定結果", min: "最小", max: "最大", duration: "測定時間", avgUnit: "dB 平均", disclaimer: "参考用の測定結果であり、法的証拠にはなりません。", locale: "ja-JP", durationFmt: (m, s) => `${m}分${s}秒` },
  de: { title: "Lärmmessung – Ergebnis", min: "MIN", max: "MAX", duration: "DAUER", avgUnit: "dB Ø", disclaimer: "Nur eine Referenzmessung — kein rechtsgültiger Nachweis.", locale: "de-DE", durationFmt: (m, s) => `${m}m ${s}s` },
  fr: { title: "Résultat de mesure du bruit", min: "MIN", max: "MAX", duration: "DURÉE", avgUnit: "dB MOY", disclaimer: "Mesure indicative uniquement — non valable comme preuve légale.", locale: "fr-FR", durationFmt: (m, s) => `${m}m ${s}s` },
  es: { title: "Resultado de medición de ruido", min: "MÍN", max: "MÁX", duration: "DURACIÓN", avgUnit: "dB PROM", disclaimer: "Medición solo de referencia — no válida como prueba legal.", locale: "es-ES", durationFmt: (m, s) => `${m}m ${s}s` },
  "zh-tw": { title: "噪音測量結果", min: "最小", max: "最大", duration: "測量時長", avgUnit: "dB 平均", disclaimer: "僅供參考，不具法律證據效力。", locale: "zh-TW", durationFmt: (m, s) => `${m}分${s}秒` },
  "zh-cn": { title: "噪音测量结果", min: "最小", max: "最大", duration: "测量时长", avgUnit: "dB 平均", disclaimer: "仅供参考，不具法律证据效力。", locale: "zh-CN", durationFmt: (m, s) => `${m}分${s}秒` }
};
function labelsFor(lang) {
  return LABELS[lang] || LABELS.en;
}

// CJK text wraps cleanly at any character boundary (no spaces between
// words); Latin-script languages need to break on spaces instead.
const CJK_LANGS = new Set(["ko", "ja", "zh-tw", "zh-cn"]);

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Real multi-line wrapping (canvas fillText's maxWidth only squishes a
// single line, it never breaks to a new one) — needed because the
// disclaimer text is noticeably longer in German/French/Spanish than in
// English or Korean.
function wrapLines(ctx, text, maxWidth, lang) {
  const units = CJK_LANGS.has(lang) ? Array.from(text) : text.split(" ");
  const sep = CJK_LANGS.has(lang) ? "" : " ";
  const lines = [];
  let line = "";
  for (const unit of units) {
    const candidate = line ? line + sep + unit : unit;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = unit;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function formatDuration(sec, lang) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return labelsFor(lang).durationFmt(m, s);
}

export function generateReportCard(opts) {
  const {
    format = "9:16",
    lang = "en",
    avg = 0,
    min = 0,
    max = 0,
    durationSec = 0,
    verdictLevel = "idle",
    verdictText = "",
    measuredAt = new Date()
  } = opts;

  const W = format === "1:1" ? 1080 : 1080;
  const H = format === "1:1" ? 1080 : 1920;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const [c1, c2] = LEVEL_COLORS[verdictLevel] || LEVEL_COLORS.idle;
  const L = labelsFor(lang);

  // background
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#0f172a");
  bg.addColorStop(1, "#1e293b");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const pad = W * 0.08;
  let y = H * (format === "1:1" ? 0.09 : 0.08);

  // header label
  ctx.fillStyle = "#94a3b8";
  ctx.font = font(600, 34);
  ctx.textAlign = "left";
  ctx.fillText(L.title, pad, y);

  y += 70;
  ctx.fillStyle = "#64748b";
  ctx.font = font(400, 28);
  const dateStr = measuredAt.toLocaleString(L.locale);
  ctx.fillText(dateStr, pad, y);

  // big avg dB circle
  const circleCY = format === "1:1" ? H * 0.42 : H * 0.34;
  const circleR = W * 0.28;
  const grad = ctx.createLinearGradient(W / 2 - circleR, circleCY - circleR, W / 2 + circleR, circleCY + circleR);
  grad.addColorStop(0, c1);
  grad.addColorStop(1, c2);
  ctx.beginPath();
  ctx.arc(W / 2, circleCY, circleR, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.font = font(800, 190);
  ctx.fillText(Math.round(avg).toString(), W / 2, circleCY + 55);
  ctx.font = font(600, 44);
  ctx.fillText(L.avgUnit, W / 2, circleCY + circleR * 0.62);

  // verdict chip — width auto-fits the translated text, clamped so very
  // long phrases (e.g. German) shrink to fit the card instead of overflowing.
  const chipY = circleCY + circleR + 70;
  const chipMaxW = W - pad * 2;
  let chipFontPx = 36;
  ctx.font = font(700, chipFontPx);
  while (ctx.measureText(verdictText).width > chipMaxW - 80 && chipFontPx > 22) {
    chipFontPx -= 2;
    ctx.font = font(700, chipFontPx);
  }
  const chipW = Math.min(chipMaxW, ctx.measureText(verdictText).width + 80);
  roundRect(ctx, W / 2 - chipW / 2, chipY, chipW, 72, 36);
  ctx.fillStyle = c1;
  ctx.fill();
  ctx.fillStyle = "#0f172a";
  ctx.fillText(verdictText, W / 2, chipY + 48);

  // stat row
  const statY = chipY + 160;
  const stats = [
    [L.min, Math.round(min)],
    [L.max, Math.round(max)],
    [L.duration, formatDuration(durationSec, lang)]
  ];
  const colW = (W - pad * 2) / 3;
  stats.forEach(([label, value], i) => {
    const cx = pad + colW * i + colW / 2;
    ctx.fillStyle = "#94a3b8";
    ctx.font = font(600, 28);
    ctx.fillText(label, cx, statY);
    ctx.fillStyle = "#f1f5f9";
    ctx.font = font(700, 48);
    ctx.fillText(String(value), cx, statY + 58);
  });

  // divider
  ctx.strokeStyle = "rgba(148,163,184,0.25)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, statY + 110);
  ctx.lineTo(W - pad, statY + 110);
  ctx.stroke();

  // disclaimer — real multi-line wrap, since fillText's maxWidth only
  // squishes a single line rather than breaking it.
  ctx.fillStyle = "#64748b";
  ctx.font = font(400, 24);
  const disclaimerLines = wrapLines(ctx, L.disclaimer, W - pad * 2, lang);
  disclaimerLines.forEach((line, i) => {
    ctx.fillText(line, W / 2, statY + 165 + i * 32);
  });

  // watermark footer
  ctx.fillStyle = "#334155";
  ctx.fillRect(0, H - 130, W, 130);
  ctx.fillStyle = "#e2e8f0";
  ctx.font = font(800, 44);
  ctx.fillText("cometest.com/db", W / 2, H - 60);

  return canvas;
}

export function downloadReportCard(opts) {
  const canvas = generateReportCard(opts);
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    a.href = url;
    a.download = `db-cometest-report-${stamp}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }, "image/png");
}
