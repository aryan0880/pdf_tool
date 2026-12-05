import { useState, useRef } from 'react'
import * as XLSX from 'xlsx'
import { Download } from 'lucide-react'
import ToolShell from '../../components/layout/ToolShell'
import FileDropzone from '../../components/ui/FileDropzone'
import { SectionLabel, OptionRow } from '../../components/ui/index'
import { downloadBlob, downloadText } from '../../lib/pdfCore'

type ChartType = 'bar' | 'stacked' | 'line' | 'pie' | 'donut'

const PALETTE = ['#F59E0B', '#3B82F6', '#10B981', '#EC4899', '#8B5CF6', '#06B6D4', '#EF4444', '#84CC16']

export default function ChartMaker() {
  const [chartType, setChartType] = useState<ChartType>('bar')
  const [title, setTitle] = useState('Quarterly Revenue (₹ Lakhs)')
  const [csvText, setCsvText] = useState('Quarter,Product A,Product B\nQ1,42,28\nQ2,58,36\nQ3,65,44\nQ4,84,52')
  const svgRef = useRef<SVGSVGElement>(null)

  const handleFile = async (files: File[]) => {
    const f = files[0]; if (!f) return
    if (f.name.toLowerCase().endsWith('.csv')) {
      setCsvText(await f.text())
    } else {
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' })
      const csv = XLSX.utils.sheet_to_csv(wb.Sheets[wb.SheetNames[0]])
      setCsvText(csv)
    }
  }

  // Parse CSV into labels + series
  const rows = csvText.trim().split('\n').map(l => l.split(',').map(c => c.trim())).filter(r => r.length >= 2)
  const headers = rows[0] ?? ['Label', 'Value']
  const dataRows = rows.slice(1)
  const labels = dataRows.map(r => r[0])
  const seriesNames = headers.slice(1)
  const seriesData = seriesNames.map((_, si) => dataRows.map(r => parseFloat(r[si + 1]) || 0))

  const W = 720, H = 420
  const padL = 62, padR = 24, padT = 54, padB = 64
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const maxVal = chartType === 'stacked'
    ? Math.max(1, ...labels.map((_, ri) => seriesData.reduce((s, ser) => s + (ser[ri] || 0), 0)))
    : Math.max(1, ...seriesData.flat())

  const exportSvg = () => {
    if (!svgRef.current) return
    const xml = new XMLSerializer().serializeToString(svgRef.current)
    downloadText(xml, 'chart.svg', 'image/svg+xml;charset=utf-8')
  }

  const exportPng = () => {
    if (!svgRef.current) return
    const xml = new XMLSerializer().serializeToString(svgRef.current)
    const img = new Image()
    img.onload = () => {
      const c = document.createElement('canvas')
      c.width = W * 2; c.height = H * 2
      const ctx = c.getContext('2d')!
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.drawImage(img, 0, 0, c.width, c.height)
      c.toBlob(b => { if (b) downloadBlob(b, 'chart.png') }, 'image/png')
    }
    img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(xml)))
  }

  const options = (
    <div className="flex flex-col gap-3">
      <SectionLabel>Chart Type</SectionLabel>
      {([
        ['bar', 'Bar Chart'],
        ['stacked', 'Stacked Bar Chart'],
        ['line', 'Line Chart'],
        ['pie', 'Pie Chart'],
        ['donut', 'Donut Chart'],
      ] as [ChartType, string][]).map(([t, lbl]) => (
        <button key={t} onClick={() => setChartType(t)} className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold"
          style={{
            background: chartType === t ? 'var(--accent-dim)' : 'var(--bg-card)',
            color: chartType === t ? 'var(--accent)' : 'var(--text-2)',
            border: chartType === t ? '1.5px solid var(--accent)' : '1px solid var(--border)',
          }}>
          {lbl}
        </button>
      ))}
      <OptionRow label="Chart Title">
        <input value={title} onChange={e => setTitle(e.target.value)} className="w-full px-2.5 py-1.5 rounded text-xs" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }} />
      </OptionRow>
    </div>
  )

  const pieVals = seriesData[0] ?? []
  const pieTotal = Math.max(1, pieVals.reduce((a, b) => a + Math.max(0, b), 0))

  return (
    <ToolShell title="Chart Maker" subtitle="Create Bar, Stacked Bar, Line, Pie & Donut charts from CSV or Excel — export PNG & SVG" slug="chart-maker" options={options}>
      <div className="flex flex-col gap-4 max-w-4xl">
        <FileDropzone accept=".csv,.xlsx,.xls" onFiles={handleFile} label="Drop a CSV or Excel file (or edit CSV data below)" />

        <textarea
          rows={5}
          value={csvText}
          onChange={e => setCsvText(e.target.value)}
          className="w-full rounded-xl p-3 text-xs font-mono"
          style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}
        />

        <div className="rounded-2xl p-4 bg-white overflow-x-auto" style={{ border: '1px solid var(--border)' }}>
          <svg ref={svgRef} xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" style={{ fontFamily: 'system-ui, sans-serif' }}>
            <rect width={W} height={H} fill="#ffffff" />
            <text x={W / 2} y={30} textAnchor="middle" fontSize={16} fontWeight={700} fill="#0f172a">{title}</text>

            {(chartType === 'bar' || chartType === 'stacked' || chartType === 'line') && (
              <>
                {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
                  const y = padT + plotH * (1 - t)
                  const val = Math.round(maxVal * t)
                  return (
                    <g key={idx}>
                      <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#e2e8f0" strokeWidth={1} />
                      <text x={padL - 8} y={y + 4} textAnchor="end" fontSize={11} fill="#64748b">{val}</text>
                    </g>
                  )
                })}
                {labels.map((lbl, i) => {
                  const groupW = plotW / Math.max(1, labels.length)
                  const cx = padL + i * groupW + groupW / 2
                  let stackY = padT + plotH
                  return (
                    <g key={i}>
                      <text x={cx} y={padT + plotH + 20} textAnchor="middle" fontSize={11} fill="#334155">{lbl}</text>
                      {chartType === 'bar' && seriesData.map((ser, si) => {
                        const bw = Math.min(36, (groupW * 0.7) / Math.max(1, seriesData.length))
                        const totalBW = bw * seriesData.length
                        const x = cx - totalBW / 2 + si * bw
                        const h = ((ser[i] || 0) / maxVal) * plotH
                        return <rect key={si} x={x} y={padT + plotH - h} width={bw - 2} height={h} rx={3} fill={PALETTE[si % PALETTE.length]} />
                      })}
                      {chartType === 'stacked' && seriesData.map((ser, si) => {
                        const bw = Math.min(44, groupW * 0.6)
                        const h = ((ser[i] || 0) / maxVal) * plotH
                        stackY -= h
                        return <rect key={si} x={cx - bw / 2} y={stackY} width={bw} height={h} fill={PALETTE[si % PALETTE.length]} />
                      })}
                    </g>
                  )
                })}
                {chartType === 'line' && seriesData.map((ser, si) => {
                  const groupW = plotW / Math.max(1, labels.length)
                  const pts = ser.map((v, i) => `${padL + i * groupW + groupW / 2},${padT + plotH - (v / maxVal) * plotH}`).join(' ')
                  return (
                    <g key={si}>
                      <polyline fill="none" stroke={PALETTE[si % PALETTE.length]} strokeWidth={2.5} points={pts} />
                      {ser.map((v, i) => (
                        <circle key={i} cx={padL + i * groupW + groupW / 2} cy={padT + plotH - (v / maxVal) * plotH} r={4} fill={PALETTE[si % PALETTE.length]} />
                      ))}
                    </g>
                  )
                })}
                {/* Legend */}
                <g transform={`translate(${padL}, ${H - 22})`}>
                  {seriesNames.map((name, i) => (
                    <g key={name} transform={`translate(${i * 120}, 0)`}>
                      <rect width={12} height={12} rx={2} fill={PALETTE[i % PALETTE.length]} />
                      <text x={18} y={10} fontSize={11} fill="#334155">{name}</text>
                    </g>
                  ))}
                </g>
              </>
            )}

            {(chartType === 'pie' || chartType === 'donut') && (() => {
              const cx = 240, cy = 225, R = 130, rIn = chartType === 'donut' ? 68 : 0
              let angle = -Math.PI / 2
              return (
                <>
                  {pieVals.map((val, i) => {
                    const frac = Math.max(0, val) / pieTotal
                    const next = angle + frac * Math.PI * 2
                    const large = frac > 0.5 ? 1 : 0
                    const x1 = cx + R * Math.cos(angle), y1 = cy + R * Math.sin(angle)
                    const x2 = cx + R * Math.cos(next), y2 = cy + R * Math.sin(next)
                    const ix1 = cx + rIn * Math.cos(next), iy1 = cy + rIn * Math.sin(next)
                    const ix2 = cx + rIn * Math.cos(angle), iy2 = cy + rIn * Math.sin(angle)
                    const d = rIn > 0
                      ? `M ${x1} ${y1} A ${R} ${R} 0 ${large} 1 ${x2} ${y2} L ${ix1} ${iy1} A ${rIn} ${rIn} 0 ${large} 0 ${ix2} ${iy2} Z`
                      : `M ${cx} ${cy} L ${x1} ${y1} A ${R} ${R} 0 ${large} 1 ${x2} ${y2} Z`
                    angle = next
                    return <path key={i} d={d} fill={PALETTE[i % PALETTE.length]} stroke="#fff" strokeWidth={2} />
                  })}
                  {chartType === 'donut' && (
                    <text x={cx} y={cy + 6} textAnchor="middle" fontSize={18} fontWeight={700} fill="#0f172a">
                      {pieTotal}
                    </text>
                  )}
                  <g transform="translate(420, 100)">
                    {labels.map((lbl, i) => (
                      <g key={i} transform={`translate(0, ${i * 26})`}>
                        <rect width={14} height={14} rx={3} fill={PALETTE[i % PALETTE.length]} />
                        <text x={22} y={11} fontSize={12} fill="#1e293b">
                          {lbl}: {pieVals[i]} ({Math.round(((pieVals[i] || 0) / pieTotal) * 100)}%)
                        </text>
                      </g>
                    ))}
                  </g>
                </>
              )
            })()}
          </svg>
        </div>

        <div className="flex gap-3">
          <button onClick={exportPng} className="btn-primary px-5 py-2.5 text-sm gap-2"><Download size={15} /> Download PNG</button>
          <button onClick={exportSvg} className="btn-ghost px-5 py-2.5 text-sm gap-2"><Download size={15} /> Download SVG</button>
        </div>
      </div>
    </ToolShell>
  )
}
