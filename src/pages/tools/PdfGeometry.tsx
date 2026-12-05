import { useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PDFDocument, rgb } from 'pdf-lib'
import { Download, Sliders } from 'lucide-react'
import ToolShell from '../../components/layout/ToolShell'
import FileDropzone from '../../components/ui/FileDropzone'
import { Alert, Spinner, SectionLabel, OptionRow } from '../../components/ui/index'
import { checkFileSize, formatBytes, isPdfPasswordError } from '../../lib/fileGuard'
import { PAGE_SIZES, downloadBlob, getPdfjs, hexToRgb01, mmToPt, renderPdfPageToCanvas } from '../../lib/pdfCore'

type GeoMode = 'margins' | 'crop' | 'resize' | 'shift' | 'mirror' | 'border'

export default function PdfGeometry() {
  const [params] = useSearchParams()
  const [mode, setMode] = useState<GeoMode>((params.get('mode') as GeoMode) || 'margins')

  const [file, setFile] = useState<File | null>(null)
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null)
  const [pageCount, setPageCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  // Margins / Crop (mm)
  const [topMm, setTopMm] = useState(15)
  const [rightMm, setRightMm] = useState(15)
  const [bottomMm, setBottomMm] = useState(15)
  const [leftMm, setLeftMm] = useState(15)
  const [autoCropWhite, setAutoCropWhite] = useState(false)

  // Resize
  const [targetSize, setTargetSize] = useState<string>('A4')
  const [customW, setCustomW] = useState(210)
  const [customH, setCustomH] = useState(297)

  // Scale & Shift
  const [scalePct, setScalePct] = useState(90)
  const [shiftXmm, setShiftXmm] = useState(10)
  const [shiftYmm, setShiftYmm] = useState(0)

  // Mirror
  const [flipMode, setFlipMode] = useState<'horizontal' | 'vertical'>('horizontal')

  // Border & Bleed
  const [borderType, setBorderType] = useState<'solid' | 'dashed' | 'bleed'>('solid')
  const [borderColor, setBorderColor] = useState('#1e293b')
  const [borderWidthPt, setBorderWidthPt] = useState(1.5)
  const [borderInsetMm, setBorderInsetMm] = useState(10)

  useEffect(() => {
    const m = params.get('mode') as GeoMode
    if (m) setMode(m)
  }, [params])

  const handleFile = async (files: File[]) => {
    const f = files[0]
    if (!f) return
    const err = checkFileSize(f)
    if (err) { setError(err); return }
    setError(''); setDone('')
    try {
      const bytes = new Uint8Array(await f.arrayBuffer())
      const doc = await PDFDocument.load(bytes.slice(0))
      setFile(f); setRawBytes(bytes); setPageCount(doc.getPageCount())
    } catch (e) {
      setError(isPdfPasswordError(e) ? 'PDF is password-protected.' : 'Could not load PDF.')
    }
  }

  const apply = async () => {
    if (!rawBytes) return
    setLoading(true); setError(''); setDone('')
    try {
      const src = await PDFDocument.load(rawBytes.slice(0))
      const out = await PDFDocument.create()
      const srcPages = src.getPages()
      const embedded = await out.embedPages(srcPages)
      const baseName = (file?.name ?? 'document').replace(/\.pdf$/i, '')

      let pdfjsDoc: any = null
      if (mode === 'crop' && autoCropWhite) {
        const pdfjs = await getPdfjs()
        pdfjsDoc = await pdfjs.getDocument({ data: rawBytes.slice(0) }).promise
      }

      for (let i = 0; i < embedded.length; i++) {
        const emb = embedded[i]
        const pw = emb.width, ph = emb.height

        if (mode === 'margins') {
          const t = mmToPt(topMm), r = mmToPt(rightMm), b = mmToPt(bottomMm), l = mmToPt(leftMm)
          const page = out.addPage([pw + l + r, ph + t + b])
          page.drawPage(emb, { x: l, y: b, width: pw, height: ph })
        } else if (mode === 'crop') {
          if (autoCropWhite && pdfjsDoc) {
            const canvas = await renderPdfPageToCanvas(pdfjsDoc, i + 1, 1)
            const ctx = canvas.getContext('2d')!
            const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
            let minX = canvas.width, minY = canvas.height, maxX = 0, maxY = 0
            for (let y = 0; y < canvas.height; y++) {
              for (let x = 0; x < canvas.width; x++) {
                const idx = (y * canvas.width + x) * 4
                if (data[idx] < 245 || data[idx + 1] < 245 || data[idx + 2] < 245) {
                  if (x < minX) minX = x
                  if (x > maxX) maxX = x
                  if (y < minY) minY = y
                  if (y > maxY) maxY = y
                }
              }
            }
            if (maxX > minX && maxY > minY) {
              const pad = 6
              const sx = Math.max(0, minX - pad) / canvas.width
              const syTop = Math.max(0, minY - pad) / canvas.height
              const ex = Math.min(canvas.width, maxX + pad) / canvas.width
              const eyTop = Math.min(canvas.height, maxY + pad) / canvas.height
              const cropW = (ex - sx) * pw
              const cropH = (eyTop - syTop) * ph
              const cropBottom = (1 - eyTop) * ph
              const page = out.addPage([cropW, cropH])
              page.drawPage(emb, { x: -sx * pw, y: -cropBottom, width: pw, height: ph })
            } else {
              const page = out.addPage([pw, ph])
              page.drawPage(emb, { x: 0, y: 0, width: pw, height: ph })
            }
          } else {
            const t = mmToPt(topMm), r = mmToPt(rightMm), b = mmToPt(bottomMm), l = mmToPt(leftMm)
            const newW = Math.max(36, pw - l - r)
            const newH = Math.max(36, ph - t - b)
            const page = out.addPage([newW, newH])
            page.drawPage(emb, { x: -l, y: -b, width: pw, height: ph })
          }
        } else if (mode === 'resize') {
          const [tw, th] = targetSize === 'Custom'
            ? [mmToPt(customW), mmToPt(customH)]
            : PAGE_SIZES[targetSize]
          const page = out.addPage([tw, th])
          const s = Math.min(tw / pw, th / ph)
          const dw = pw * s, dh = ph * s
          page.drawPage(emb, { x: (tw - dw) / 2, y: (th - dh) / 2, width: dw, height: dh })
        } else if (mode === 'shift') {
          const page = out.addPage([pw, ph])
          const s = scalePct / 100
          const dw = pw * s, dh = ph * s
          const x = (pw - dw) / 2 + mmToPt(shiftXmm)
          const y = (ph - dh) / 2 + mmToPt(shiftYmm)
          page.drawPage(emb, { x, y, width: dw, height: dh })
        } else if (mode === 'mirror') {
          const page = out.addPage([pw, ph])
          if (flipMode === 'horizontal') {
            page.drawPage(emb, { x: pw, y: 0, xScale: -1, yScale: 1 })
          } else {
            page.drawPage(emb, { x: 0, y: ph, xScale: 1, yScale: -1 })
          }
        } else if (mode === 'border') {
          if (borderType === 'bleed') {
            const bleed = mmToPt(3)
            const markOffset = mmToPt(5)
            const totalW = pw + bleed * 2 + markOffset * 2
            const totalH = ph + bleed * 2 + markOffset * 2
            const page = out.addPage([totalW, totalH])
            const ox = markOffset + bleed
            const oy = markOffset + bleed
            page.drawPage(emb, { x: ox, y: oy, width: pw, height: ph })
            const cropColor = rgb(0, 0, 0)
            const mLen = mmToPt(4)
            // Corner crop marks around trim box (ox, oy, pw, ph)
            const corners: [number, number, number, number][] = [
              [ox, oy, -1, -1],
              [ox + pw, oy, 1, -1],
              [ox, oy + ph, -1, 1],
              [ox + pw, oy + ph, 1, 1],
            ]
            for (const [cx, cy, dx, dy] of corners) {
              page.drawLine({ start: { x: cx + dx * bleed, y: cy }, end: { x: cx + dx * (bleed + mLen), y: cy }, thickness: 0.5, color: cropColor })
              page.drawLine({ start: { x: cx, y: cy + dy * bleed }, end: { x: cx, y: cy + dy * (bleed + mLen) }, thickness: 0.5, color: cropColor })
            }
          } else {
            const page = out.addPage([pw, ph])
            page.drawPage(emb, { x: 0, y: 0, width: pw, height: ph })
            const inset = mmToPt(borderInsetMm)
            const { r, g, b } = hexToRgb01(borderColor)
            page.drawRectangle({
              x: inset,
              y: inset,
              width: Math.max(10, pw - inset * 2),
              height: Math.max(10, ph - inset * 2),
              borderWidth: borderWidthPt,
              borderColor: rgb(r, g, b),
              borderDashArray: borderType === 'dashed' ? [6, 4] : undefined,
            })
          }
        }
      }

      const bytes = await out.save()
      downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${baseName}_${mode}.pdf`)
      setDone(`Processed ${embedded.length} pages and downloaded PDF!`)
    } catch (e) {
      setError(`Operation failed: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false)
    }
  }

  const mmInputs = (
    <div className="grid grid-cols-2 gap-2">
      {[
        ['Top (mm)', topMm, setTopMm],
        ['Right (mm)', rightMm, setRightMm],
        ['Bottom (mm)', bottomMm, setBottomMm],
        ['Left (mm)', leftMm, setLeftMm],
      ].map(([lbl, val, setter]) => (
        <OptionRow key={lbl as string} label={lbl as string}>
          <input type="number" min={0} max={200} value={val as number} onChange={e => (setter as (n: number) => void)(Number(e.target.value) || 0)}
            className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }} />
        </OptionRow>
      ))}
    </div>
  )

  const options = (
    <div className="flex flex-col gap-3">
      <SectionLabel>Geometry Tool</SectionLabel>
      {([
        ['margins', 'Add Margins'],
        ['crop', 'Crop & Auto-Trim'],
        ['resize', 'Resize Pages'],
        ['shift', 'Scale & Shift Content'],
        ['mirror', 'Mirror / Flip PDF'],
        ['border', 'Border, Bleed & Crop Marks'],
      ] as [GeoMode, string][]).map(([m, label]) => (
        <button key={m} onClick={() => { setMode(m); setError(''); setDone('') }}
          className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition-all"
          style={{
            fontFamily: 'Dosis, sans-serif',
            background: mode === m ? 'var(--accent-dim)' : 'var(--bg-card)',
            color: mode === m ? 'var(--accent)' : 'var(--text-2)',
            border: mode === m ? '1.5px solid var(--accent)' : '1px solid var(--border)',
          }}>
          {label}
        </button>
      ))}

      {mode === 'margins' && mmInputs}

      {mode === 'crop' && (
        <>
          <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-2)' }}>
            <input type="checkbox" checked={autoCropWhite} onChange={e => setAutoCropWhite(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
            Auto-remove white margins
          </label>
          {!autoCropWhite && mmInputs}
        </>
      )}

      {mode === 'resize' && (
        <>
          <OptionRow label="Target Page Size">
            <select value={targetSize} onChange={e => setTargetSize(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg text-xs" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}>
              {[...Object.keys(PAGE_SIZES), 'Custom'].map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </OptionRow>
          {targetSize === 'Custom' && (
            <div className="grid grid-cols-2 gap-2">
              <OptionRow label="Width (mm)"><input type="number" value={customW} onChange={e => setCustomW(Number(e.target.value) || 210)} className="w-full px-2 py-1 rounded text-xs font-mono" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
              <OptionRow label="Height (mm)"><input type="number" value={customH} onChange={e => setCustomH(Number(e.target.value) || 297)} className="w-full px-2 py-1 rounded text-xs font-mono" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
            </div>
          )}
        </>
      )}

      {mode === 'shift' && (
        <>
          <OptionRow label={`Scale Content: ${scalePct}%`}>
            <input type="range" min={25} max={200} value={scalePct} onChange={e => setScalePct(Number(e.target.value))} />
          </OptionRow>
          <OptionRow label="Horizontal Shift (mm, +right / -left)">
            <input type="number" value={shiftXmm} onChange={e => setShiftXmm(Number(e.target.value) || 0)} className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }} />
          </OptionRow>
          <OptionRow label="Vertical Shift (mm, +up / -down)">
            <input type="number" value={shiftYmm} onChange={e => setShiftYmm(Number(e.target.value) || 0)} className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }} />
          </OptionRow>
        </>
      )}

      {mode === 'mirror' && (
        <div className="flex gap-2">
          {(['horizontal', 'vertical'] as const).map(f => (
            <button key={f} onClick={() => setFlipMode(f)} className="flex-1 py-2 rounded-lg text-xs font-semibold capitalize"
              style={{ background: flipMode === f ? 'var(--accent)' : 'var(--bg-card)', color: flipMode === f ? '#fff' : 'var(--text-2)', border: '1px solid var(--border)' }}>
              {f === 'horizontal' ? 'Mirror L↔R' : 'Flip Upside Down'}
            </button>
          ))}
        </div>
      )}

      {mode === 'border' && (
        <>
          <div className="grid grid-cols-3 gap-1.5">
            {([['solid', 'Solid'], ['dashed', 'Dashed'], ['bleed', '3mm Bleed']] as const).map(([k, lbl]) => (
              <button key={k} onClick={() => setBorderType(k)} className="py-1.5 rounded-lg text-xs font-semibold"
                style={{ background: borderType === k ? 'var(--accent)' : 'var(--bg-card)', color: borderType === k ? '#fff' : 'var(--text-2)', border: '1px solid var(--border)' }}>
                {lbl}
              </button>
            ))}
          </div>
          {borderType !== 'bleed' && (
            <>
              <OptionRow label="Border Color"><input type="color" value={borderColor} onChange={e => setBorderColor(e.target.value)} className="w-full h-8 rounded cursor-pointer" /></OptionRow>
              <OptionRow label={`Thickness: ${borderWidthPt} pt`}><input type="range" min={0.5} max={8} step={0.5} value={borderWidthPt} onChange={e => setBorderWidthPt(Number(e.target.value))} /></OptionRow>
              <OptionRow label={`Inset: ${borderInsetMm} mm`}><input type="range" min={2} max={30} value={borderInsetMm} onChange={e => setBorderInsetMm(Number(e.target.value))} /></OptionRow>
            </>
          )}
        </>
      )}
    </div>
  )

  return (
    <ToolShell
      title="Crop, Margins, Resize & Borders"
      subtitle="Add margins, crop or auto-trim white space, resize, scale/shift, mirror, add borders & bleed marks"
      slug="pdf-geometry"
      options={options}
    >
      <div className="flex flex-col gap-4 max-w-2xl">
        {!file ? (
          <FileDropzone accept=".pdf,application/pdf" onFiles={handleFile} label="Drop a PDF to adjust page geometry" sublabel="Max 50 MB" />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="card-glass rounded-xl p-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg flex items-center justify-center text-xs font-bold shrink-0"
                style={{ background: 'rgba(6,182,212,0.12)', color: '#06B6D4' }}>PDF</div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate" style={{ color: 'var(--text)' }}>{file.name}</p>
                <p className="text-xs font-mono" style={{ color: 'var(--text-3)' }}>{formatBytes(file.size)} · {pageCount} pages</p>
              </div>
              <button onClick={() => { setFile(null); setRawBytes(null); setPageCount(0); setDone('') }} className="btn-ghost px-3 py-1.5 text-xs">Change</button>
            </div>

            {error && <Alert type="error" message={error} onClose={() => setError('')} />}
            {done && <Alert type="success" message={done} />}

            <button onClick={apply} disabled={loading} className="btn-primary px-5 py-2.5 text-sm self-start gap-2">
              {loading ? <Spinner /> : <Sliders size={15} />} Apply & Download PDF
            </button>
          </div>
        )}
      </div>
    </ToolShell>
  )
}
