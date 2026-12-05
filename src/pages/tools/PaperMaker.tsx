import { useState } from 'react'
import { PDFDocument, rgb } from 'pdf-lib'
import { Download } from 'lucide-react'
import ToolShell from '../../components/layout/ToolShell'
import { SectionLabel, OptionRow } from '../../components/ui/index'
import { PAGE_SIZES, downloadBlob, hexToRgb01, mmToPt } from '../../lib/pdfCore'

type PaperPattern = 'lined' | 'graph' | 'dot' | 'isometric' | 'cornell' | 'music' | 'handwriting'

export default function PaperMaker() {
  const [pattern, setPattern] = useState<PaperPattern>('lined')
  const [paperSize, setPaperSize] = useState<keyof typeof PAGE_SIZES>('A4')
  const [pageCount, setPageCount] = useState(5)
  const [spacingMm, setSpacingMm] = useState(7)
  const [lineColor, setLineColor] = useState('#93C5FD')
  const [showMargin, setShowMargin] = useState(true)

  const generatePdf = async () => {
    const doc = await PDFDocument.create()
    const [w, h] = PAGE_SIZES[paperSize]
    const { r, g, b } = hexToRgb01(lineColor)
    const col = rgb(r, g, b)
    const step = mmToPt(spacingMm)

    for (let p = 0; p < Math.max(1, Math.min(100, pageCount)); p++) {
      const page = doc.addPage([w, h])
      const m = mmToPt(14)

      if (pattern === 'lined') {
        for (let y = h - m * 2; y >= m; y -= step) {
          page.drawLine({ start: { x: 0, y }, end: { x: w, y }, thickness: 0.6, color: col })
        }
        if (showMargin) {
          page.drawLine({ start: { x: mmToPt(28), y: 0 }, end: { x: mmToPt(28), y: h }, thickness: 0.9, color: rgb(0.95, 0.45, 0.45) })
        }
      } else if (pattern === 'graph') {
        for (let x = m; x <= w - m; x += step) {
          page.drawLine({ start: { x, y: m }, end: { x, y: h - m }, thickness: 0.5, color: col })
        }
        for (let y = m; y <= h - m; y += step) {
          page.drawLine({ start: { x: m, y }, end: { x: w - m, y }, thickness: 0.5, color: col })
        }
      } else if (pattern === 'dot') {
        for (let x = m; x <= w - m; x += step) {
          for (let y = m; y <= h - m; y += step) {
            page.drawCircle({ x, y, size: 0.9, color: col })
          }
        }
      } else if (pattern === 'isometric') {
        const dx = step * Math.cos(Math.PI / 6)
        for (let x = -h; x <= w + h; x += dx * 2) {
          page.drawLine({ start: { x, y: 0 }, end: { x: x + h * Math.tan(Math.PI / 3), y: h }, thickness: 0.45, color: col })
          page.drawLine({ start: { x, y: 0 }, end: { x: x - h * Math.tan(Math.PI / 3), y: h }, thickness: 0.45, color: col })
        }
        for (let x = m; x <= w - m; x += dx) {
          page.drawLine({ start: { x, y: 0 }, end: { x, y: h }, thickness: 0.45, color: col })
        }
      } else if (pattern === 'cornell') {
        const cueX = w * 0.28
        const sumY = h * 0.18
        page.drawLine({ start: { x: cueX, y: sumY }, end: { x: cueX, y: h - m * 2 }, thickness: 1, color: rgb(0.8, 0.3, 0.3) })
        page.drawLine({ start: { x: m, y: sumY }, end: { x: w - m, y: sumY }, thickness: 1, color: rgb(0.8, 0.3, 0.3) })
        page.drawLine({ start: { x: m, y: h - m * 2 }, end: { x: w - m, y: h - m * 2 }, thickness: 1, color: rgb(0.8, 0.3, 0.3) })
        for (let y = h - m * 2 - step; y >= sumY + step; y -= step) {
          page.drawLine({ start: { x: cueX + 6, y }, end: { x: w - m, y }, thickness: 0.5, color: col })
        }
      } else if (pattern === 'music') {
        const staffGap = 6
        const groupGap = 44
        for (let topY = h - m * 2; topY >= m + 30; topY -= groupGap + staffGap * 4) {
          for (let i = 0; i < 5; i++) {
            const y = topY - i * staffGap
            page.drawLine({ start: { x: m, y }, end: { x: w - m, y }, thickness: 0.7, color: col })
          }
        }
      } else if (pattern === 'handwriting') {
        const rowH = mmToPt(12)
        for (let topY = h - m * 2; topY >= m + rowH; topY -= rowH + mmToPt(6)) {
          page.drawLine({ start: { x: m, y: topY }, end: { x: w - m, y: topY }, thickness: 0.8, color: col })
          page.drawLine({ start: { x: m, y: topY - rowH / 2 }, end: { x: w - m, y: topY - rowH / 2 }, thickness: 0.6, color: col, dashArray: [4, 4] })
          page.drawLine({ start: { x: m, y: topY - rowH }, end: { x: w - m, y: topY - rowH }, thickness: 0.8, color: rgb(0.9, 0.4, 0.4) })
        }
      }
    }

    const bytes = await doc.save()
    downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${pattern}_paper_${paperSize}.pdf`)
  }

  const options = (
    <div className="flex flex-col gap-3">
      <SectionLabel>Paper Type</SectionLabel>
      {([
        ['lined', 'Lined / Ruled Notebook'],
        ['graph', 'Graph / Square Grid'],
        ['dot', 'Dot Grid (Bullet Journal)'],
        ['isometric', 'Isometric 3D Grid'],
        ['cornell', 'Cornell Notes'],
        ['music', 'Music Staff Sheet'],
        ['handwriting', 'Handwriting 4-Line Guide'],
      ] as [PaperPattern, string][]).map(([k, lbl]) => (
        <button key={k} onClick={() => setPattern(k)} className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold"
          style={{
            background: pattern === k ? 'var(--accent-dim)' : 'var(--bg-card)',
            color: pattern === k ? 'var(--accent)' : 'var(--text-2)',
            border: pattern === k ? '1.5px solid var(--accent)' : '1px solid var(--border)',
          }}>
          {lbl}
        </button>
      ))}

      <OptionRow label="Page Size">
        <select value={paperSize} onChange={e => setPaperSize(e.target.value as any)} className="w-full px-2.5 py-1.5 rounded text-xs" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}>
          {Object.keys(PAGE_SIZES).map(s => <option key={s} value={s}>{s}</option>)}
        </select>
      </OptionRow>
      <OptionRow label={`Spacing: ${spacingMm} mm`}>
        <input type="range" min={3} max={15} step={0.5} value={spacingMm} onChange={e => setSpacingMm(Number(e.target.value))} />
      </OptionRow>
      <OptionRow label="Pages">
        <input type="number" min={1} max={100} value={pageCount} onChange={e => setPageCount(Number(e.target.value) || 1)} className="w-full px-2.5 py-1.5 rounded text-xs font-mono" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }} />
      </OptionRow>
      <OptionRow label="Line Colour">
        <input type="color" value={lineColor} onChange={e => setLineColor(e.target.value)} className="w-full h-8 rounded cursor-pointer" />
      </OptionRow>
      {pattern === 'lined' && (
        <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-2)' }}>
          <input type="checkbox" checked={showMargin} onChange={e => setShowMargin(e.target.checked)} />
          Include pink left margin line
        </label>
      )}
    </div>
  )

  return (
    <ToolShell title="Lined, Graph & Dot Paper" subtitle="Generate crisp printable ruled, graph, dot-grid, isometric, Cornell & music paper PDFs" slug="paper-maker" options={options}>
      <div className="flex flex-col gap-4 max-w-2xl">
        <div className="card-glass rounded-2xl p-6 flex flex-col items-center gap-4">
          <div className="w-64 h-80 bg-white rounded-lg shadow-md p-4 overflow-hidden relative" style={{ border: '1px solid var(--border)' }}>
            <svg viewBox="0 0 210 297" className="w-full h-full">
              {pattern === 'lined' && Array.from({ length: 30 }, (_, i) => (
                <line key={i} x1={0} y1={24 + i * spacingMm} x2={210} y2={24 + i * spacingMm} stroke={lineColor} strokeWidth={0.5} />
              ))}
              {pattern === 'lined' && showMargin && <line x1={28} y1={0} x2={28} y2={297} stroke="#FCA5A5" strokeWidth={0.8} />}
              {pattern === 'graph' && (
                <>
                  {Array.from({ length: 35 }, (_, i) => <line key={`x${i}`} x1={14 + i * spacingMm} y1={14} x2={14 + i * spacingMm} y2={283} stroke={lineColor} strokeWidth={0.4} />)}
                  {Array.from({ length: 45 }, (_, i) => <line key={`y${i}`} x1={14} y1={14 + i * spacingMm} x2={196} y2={14 + i * spacingMm} stroke={lineColor} strokeWidth={0.4} />)}
                </>
              )}
              {pattern === 'dot' && Array.from({ length: 24 }, (_, x) =>
                Array.from({ length: 32 }, (_, y) => <circle key={`${x}-${y}`} cx={14 + x * spacingMm} cy={14 + y * spacingMm} r={0.7} fill={lineColor} />)
              )}
              {pattern === 'cornell' && (
                <>
                  <line x1={58} y1={24} x2={58} y2={245} stroke="#DC2626" strokeWidth={0.8} />
                  <line x1={14} y1={245} x2={196} y2={245} stroke="#DC2626" strokeWidth={0.8} />
                  <line x1={14} y1={24} x2={196} y2={24} stroke="#DC2626" strokeWidth={0.8} />
                </>
              )}
              {pattern === 'music' && Array.from({ length: 8 }, (_, s) =>
                Array.from({ length: 5 }, (_, l) => <line key={`${s}-${l}`} x1={14} y1={24 + s * 32 + l * 3} x2={196} y2={24 + s * 32 + l * 3} stroke={lineColor} strokeWidth={0.5} />)
              )}
              {pattern === 'handwriting' && Array.from({ length: 14 }, (_, r) => (
                <g key={r}>
                  <line x1={14} y1={24 + r * 18} x2={196} y2={24 + r * 18} stroke={lineColor} strokeWidth={0.6} />
                  <line x1={14} y1={24 + r * 18 + 6} x2={196} y2={24 + r * 18 + 6} stroke={lineColor} strokeWidth={0.5} strokeDasharray="3,3" />
                  <line x1={14} y1={24 + r * 18 + 12} x2={196} y2={24 + r * 18 + 12} stroke="#EF4444" strokeWidth={0.6} />
                </g>
              ))}
              {pattern === 'isometric' && Array.from({ length: 25 }, (_, i) => (
                <line key={i} x1={i * 10} y1={0} x2={i * 10} y2={297} stroke={lineColor} strokeWidth={0.4} />
              ))}
            </svg>
          </div>
          <button onClick={generatePdf} className="btn-primary px-5 py-2.5 text-sm gap-2">
            <Download size={15} /> Download {pageCount}-Page {paperSize} PDF
          </button>
        </div>
      </div>
    </ToolShell>
  )
}
