export const REPORT_CSS = `
/* P02-W58 A0816：parchment/ink-blue 版式取自 ElementCatalog export.rs REPORT_CSS；
   字体改本机衬线 fallback 栈（离线单文件零外部请求）。 */
* { box-sizing: border-box; margin: 0; padding: 0; }
:root {
  --parchment: #f5f4ed; --ivory: #faf9f5; --sand: #e8e6dc; --border: #e8e6dc; --border-soft: #e5e3d8;
  --brand: #1B365D; --brand-tint: #EEF2F7; --brand-tint-2: #E4ECF5;
  --near-black: #141413; --dark-warm: #3d3d3a; --charcoal: #4d4c48; --olive: #504e49; --stone: #6b6a64;
  --serif: "Source Han Serif SC", "Noto Serif CJK SC", "Songti SC", "STSong", "SimSun", Georgia, serif;
  --sans: var(--serif); --shadow-soft: 0 8px 32px rgba(20, 20, 19, 0.06);
}
@page { size: A4; margin: 20mm 22mm 22mm 22mm; background: var(--parchment); }
@page:first { margin: 0; }
html, body { background: var(--parchment); color: var(--near-black); font-family: var(--serif); font-size: 10.5pt; line-height: 1.65; letter-spacing: 0.3pt; -webkit-font-smoothing: antialiased; widows: 3; orphans: 3; }
@media screen { body { max-width: 210mm; margin: 0 auto; padding: 16mm 22mm 22mm 22mm; background: var(--ivory); box-shadow: var(--shadow-soft); min-height: 100vh; } }
.cover { min-height: 250mm; padding: 36mm 0 0 0; display: flex; flex-direction: column; break-after: page; }
.cover-eyebrow { font-size: 10pt; color: var(--brand); letter-spacing: 1.5pt; font-weight: 500; margin-bottom: 18pt; }
.cover-title { font-family: var(--serif); font-size: 32pt; font-weight: 500; color: var(--near-black); line-height: 1.18; letter-spacing: 0.3pt; margin-bottom: 12pt; }
.cover-sub { font-size: 13pt; color: var(--olive); margin-bottom: 28pt; }
.cover-meta { font-size: 10.5pt; color: var(--stone); line-height: 1.9; margin-bottom: 24pt; }
.cover-meta-row { display: flex; gap: 14pt; align-items: baseline; }
.cover-meta-row strong { display: inline-block; min-width: 60pt; color: var(--dark-warm); font-weight: 500; letter-spacing: 0.5pt; }
.cover-meta-row span { color: var(--charcoal); white-space: pre-wrap; overflow-wrap: anywhere; }
.cover-summary { margin-top: 12pt; padding: 14pt 18pt; background: var(--brand-tint); border-left: 2.5pt solid var(--brand); border-radius: 0 2pt 2pt 0; max-width: 90%; }
.cover-summary-label { display: block; font-size: 9.5pt; letter-spacing: 1.2pt; color: var(--brand); font-weight: 500; margin-bottom: 6pt; }
.cover-summary p { font-size: 11pt; color: var(--near-black); line-height: 1.7; white-space: pre-wrap; }
.cover-foot { margin-top: auto; padding-top: 24pt; font-size: 9pt; color: var(--stone); letter-spacing: 0.6pt; }
.toc { break-after: page; padding-top: 8mm; }
.toc-h { font-size: 22pt; font-weight: 500; margin-bottom: 16pt; border-left: 2.5pt solid var(--brand); padding-left: 8pt; color: var(--near-black); }
.toc-item { display: flex; align-items: baseline; gap: 12pt; padding: 7pt 0; border-bottom: 0.3pt dotted var(--border); font-size: 11pt; text-decoration: none; color: var(--near-black); }
.toc-item:last-of-type { border-bottom: none; }
.toc-num { color: var(--brand); font-weight: 500; min-width: 30pt; font-variant-numeric: tabular-nums; }
.toc-title { flex: 1; color: var(--near-black); }
.toc-item:hover { background: var(--brand-tint); }
.report-body h2 { font-family: var(--serif); font-size: 16pt; font-weight: 500; line-height: 1.25; margin: 22pt 0 8pt; color: var(--near-black); border-left: 2.5pt solid var(--brand); border-radius: 1.5pt; padding-left: 8pt; break-after: avoid; }
.report-body h2:first-child { margin-top: 0; }
.report-body h3 { font-size: 12pt; font-weight: 500; color: var(--near-black); margin: 14pt 0 6pt; break-after: avoid; }
.report-body p { margin: 6pt 0; color: var(--dark-warm); line-height: 1.7; text-align: justify; }
.report-body strong { color: var(--near-black); font-weight: 500; }
.report-body ul, .report-body ol { margin: 8pt 0 8pt 18pt; color: var(--dark-warm); }
.report-body li { margin: 4pt 0; line-height: 1.7; }
.report-body li::marker { color: var(--brand); }
.report-body blockquote { margin: 12pt 0; padding: 10pt 16pt; border-left: 2.5pt solid var(--brand); background: var(--brand-tint); border-radius: 0 2pt 2pt 0; color: var(--near-black); font-style: normal; }
.report-body code { background: var(--sand); padding: 1pt 6pt; border-radius: 2pt; font-family: "SF Mono", "JetBrains Mono", Consolas, monospace; font-size: 9.5pt; color: var(--brand); }
.report-body pre { background: var(--near-black); color: var(--sand); padding: 12pt 16pt; border-radius: 4pt; overflow-x: auto; margin: 12pt 0; font-family: "SF Mono", "JetBrains Mono", Consolas, monospace; font-size: 9pt; line-height: 1.5; }
.report-body pre code { background: transparent; border: 0; color: inherit; padding: 0; }
.report-body table { border-collapse: collapse; width: 100%; margin: 12pt 0; font-size: 10pt; }
.report-body th, .report-body td { border: 0.5pt solid var(--border); padding: 7pt 10pt; text-align: left; vertical-align: top; }
.report-body th { background: var(--brand-tint); font-weight: 500; color: var(--near-black); font-size: 9.5pt; letter-spacing: 0.3pt; border-bottom: 1pt solid var(--brand); }
.report-body hr { margin: 20pt 0; border: 0; height: 0.5pt; background: var(--border); }
.report-body a { color: var(--brand); text-decoration: none; border-bottom: 0.5pt solid var(--brand-tint-2); }
.report-body a:hover { border-bottom-color: var(--brand); }
.report-offline-image { display: inline-block; padding: 1pt 6pt; border: 0.5pt dashed var(--border); border-radius: 2pt; color: var(--stone); font-size: 9.5pt; }
.report-inline-image { max-width: 100%; }
.report-footer { margin-top: 36pt; padding-top: 12pt; border-top: 0.5pt solid var(--border); display: flex; flex-direction: column; gap: 4pt; font-size: 9pt; color: var(--stone); letter-spacing: 0.3pt; }
.footer-note { font-style: italic; }
@media print {
  body { background: white; padding: 0; max-width: 100%; box-shadow: none; }
  .cover, .toc { break-after: page; page-break-after: always; }
  .report-body h2, .report-body h3 { break-after: avoid; page-break-after: avoid; }
  .toc-item { page-break-inside: avoid; }
  .report-body table { page-break-inside: auto; }
  .report-body blockquote, .report-body pre { page-break-inside: avoid; }
}
`
