import { useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib'
import { Sparkles } from 'lucide-react'
import ToolShell from '../../components/layout/ToolShell'
import FileDropzone from '../../components/ui/FileDropzone'
import { Alert, Spinner, SectionLabel, OptionRow } from '../../components/ui/index'
import { checkFileSize, formatBytes, isPdfPasswordError } from '../../lib/fileGuard'
import { downloadBlob, extractPdfTextPages, getPdfjs, renderPdfPageToCanvas } from '../../lib/pdfCore'

type ColorMode = 'invert' | 'bw' | 'readable' | 'longimg' | 'deskew'

export default function PdfColorTools() {
  const [params] = useSearchParams()
  const [mode, setMode] = useState<ColorMode>((params.get('mode') as ColorMode) || 'invert')

  const [file, setFile] = useState<File | null>(null)
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null)
  const [pageCount, setPageCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  // Options
  const [bwBinary, setBwBinary] = useState(false)
  const [bwThreshold, setBwThreshold] = useState(145)
  const [readableFontSize, setReadableFontSize] = useState(16)
  const [readableCream, setReadableCream] = useState(true)
  const [longImgFmt, setLongImgFmt] = useState<'png' | 'jpeg'>('png')
  const [deskewAngle, setDeskewAngle] = useState(0)
  const [autoDeskew, setAutoDeskew] = useState(true)

  useEffect(() => {
    const m = params.get('mode') as ColorMode
    if (m) setMode(m)
  }, [params])

  const handleFile = async (files: File[]) => {
    const f = files[0]; if (!f) return
    const err = checkFileSize(f); if (err) { setError(err); return }
    setError(''); setDone('')
    try {
      const bytes = new Uint8Array(await f.arrayBuffer())
      const doc = await PDFDocument.load(bytes.slice(0))
      setFile(f); setRawBytes(bytes); setPageCount(doc.getPageCount())
    } catch (e) {
      setError(isPdfPasswordError(e) ? 'PDF is password-protected.' : 'Could not read PDF.')
    }
  }

  // Estimate small scan tilt (-10 to +10 deg) using horizontal row luminance variance
  const detectSkewAngle = (canvas: HTMLCanvasElement): number => {
    const sw = 260
    const sh = Math.max(80, Math.round((canvas.height / canvas.width) * sw))
    const tmp = document.createElement('canvas')
    tmp.width = sw; tmp.height = sh
    const tctx = tmp.getContext('2d')!
    tctx.drawImage(canvas, 0, 0, sw, sh)
    const data = tctx.getImageData(0, 0, sw, sh).data
    const darkPts: [number, number][] = []
    for (let y = 0; y < sh; y += 2) {
      for (let x = 0; x < sw; x += 2) {
        const i = (y * sw + x) * 4
        if (data[i] + data[i + 1] + data[i + 2] < 500) darkPts.push([x - sw / 2, y - sh / 2])
      }
    }
    if (darkPts.length < 30) return 0
    let bestAngle = 0, bestScore = -1
    for (let deg = -8; deg <= 8; deg += 0.5) {
      const rad = (deg * Math.PI) / 180
      const sin = Math.sin(rad), cos = Math.cos(rad)
      const bins = new Int32Array(sh + 40)
      for (const [px, py] of darkPts) {
        const ry = Math.round(px * sin + py * cos + sh / 2 + 20)
        if (ry >= 0 && ry < bins.length) bins[ry]++
      }
      let score = 0
      for (let b = 0; b < bins.length; b++) score += bins[b] * bins[b]
      if (score > bestScore) { bestScore = score; bestAngle = deg }
    }
    return bestAngle
  }

  const run = async () => {
    if (!rawBytes) return
    setLoading(true); setError(''); setDone(''); setProgress(0)
    const baseName = (file?.name ?? 'document').replace(/\.pdf$/i, '')

    try {
      if (mode === 'readable') {
        const pagesText = await extractPdfTextPages(rawBytes)
        const out = await PDFDocument.create()
        const font = await out.embedFont(StandardFonts.Helvetica)
        const pw = 595.28, ph = 841.89, margin = 48
        const lineH = readableFontSize * 1.6
        const maxW = pw - margin * 2
        const bg = readableCream ? rgb(0.99, 0.96, 0.89) : rgb(1, 1, 1)

        const addStyledPage = () => {
          const pg = out.addPage([pw, ph])
          pg.drawRectangle({ x: 0, y: 0, width: pw, height: ph, color: bg })
          return pg
        }

        let pg = addStyledPage()
        let y = ph - margin - readableFontSize

        for (const pt of pagesText) {
          const clean = pt.text.replace(/[^\x20-\x7E\n]/g, ' ')
          const paras = clean.split('\n')
          for (const para of paras) {
            const words = para.split(/\s+/).filter(Boolean)
            let line = ''
            for (const w of words) {
              const test = line ? `${line} ${w}` : w
              if (font.widthOfTextAtSize(test, readableFontSize) > maxW && line) {
                pg.drawText(line, { x: margin, y, size: readableFontSize, font, color: rgb(0.12, 0.12, 0.12) })
                y -= lineH
                if (y < margin) { pg = addStyledPage(); y = ph - margin - readableFontSize }
                line = w
              } else {
                line = test
              }
            }
            if (line) {
              pg.drawText(line, { x: margin, y, size: readableFontSize, font, color: rgb(0.12, 0.12, 0.12) })
              y -= lineH * 1.15
              if (y < margin) { pg = addStyledPage(); y = ph - margin - readableFontSize }
            }
          }
        }
        const bytes = await out.save()
        downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${baseName}_readable.pdf`)
        setDone(`Created accessible ${out.getPageCount()}-page PDF!`)
        return
      }

      const pdfjs = await getPdfjs()
      const jsDoc = await pdfjs.getDocument({ data: rawBytes.slice(0) }).promise

      if (mode === 'longimg') {
        const canvases: HTMLCanvasElement[] = []
        for (let i = 1; i <= jsDoc.numPages; i++) {
          canvases.push(await renderPdfPageToCanvas(jsDoc, i, 1.5))
          setProgress(Math.round((i / jsDoc.numPages) * 100))
        }
        const maxW = Math.max(...canvases.map(c => c.width))
        const totalH = canvases.reduce((s, c) => s + c.height, 0)
        const big = document.createElement('canvas')
        big.width = maxW; big.height = totalH
        const bctx = big.getContext('2d')!
        bctx.fillStyle = '#ffffff'
        bctx.fillRect(0, 0, maxW, totalH)
        let cy = 0
        for (const c of canvases) {
          bctx.drawImage(c, (maxW - c.width) / 2, cy)
          cy += c.height
        }
        const blob = await new Promise<Blob>((res, rej) =>
          big.toBlob(b => (b ? res(b) : rej(new Error('Export failed'))), longImgFmt === 'png' ? 'image/png' : 'image/jpeg', 0.92)
        )
        downloadBlob(blob, `${baseName}_long.${longImgFmt === 'png' ? 'png' : 'jpg'}`)
        setDone(`Stitched ${canvases.length} pages into one tall ${longImgFmt.toUpperCase()}!`)
        return
      }

      if (mode === 'deskew') {
        const src = await PDFDocument.load(rawBytes.slice(0))
        const out = await PDFDocument.create()
        const embPages = await out.embedPages(src.getPages())
        for (let i = 0; i < embPages.length; i++) {
          let ang = deskewAngle
          if (autoDeskew) {
            const canvas = await renderPdfPageToCanvas(jsDoc, i + 1, 1)
            ang = detectSkewAngle(canvas)
          }
          const emb = embPages[i]
          const page = out.addPage([emb.width, emb.height])
          const rad = (ang * Math.PI) / 180
          const cx = emb.width / 2, cy = emb.height / 2
          const nx = cx - (cx * Math.cos(rad) - cy * Math.sin(rad))
          const ny = cy - (cx * Math.sin(rad) + cy * Math.cos(rad))
          page.drawPage(emb, { x: nx, y: ny, width: emb.width, height: emb.height, rotate: degrees(ang) })
          setProgress(Math.round(((i + 1) / embPages.length) * 100))
        }
        const bytes = await out.save()
        downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${baseName}_deskewed.pdf`)
        setDone(`Straightened ${embPages.length} pages!`)
        return
      }

      // invert / bw pixel transforms
      const out = await PDFDocument.create()
      for (let i = 1; i <= jsDoc.numPages; i++) {
        const canvas = await renderPdfPageToCanvas(jsDoc, i, 1.5)
        const ctx = canvas.getContext('2d')!
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
        const d = img.data
        for (let p = 0; p < d.length; p += 4) {
          if (mode === 'invert') {
            d[p] = 255 - d[p]
            d[p + 1] = 255 - d[p + 1]
            d[p + 2] = 255 - d[p + 2]
          } else {
            const lum = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]
            const v = bwBinary ? (lum >= bwThreshold ? 255 : 0) : lum
            d[p] = d[p + 1] = d[p + 2] = v
          }
        }
        ctx.putImageData(img, 0, 0)
        const jpgData = canvas.toDataURL('image/jpeg', 0.9).split(',')[1]
        const emb = await out.embedJpg(Uint8Array.from(atob(jpgData), c => c.charCodeAt(0)))
        const pg = out.addPage([canvas.width * 0.5, canvas.height * 0.5])
        pg.drawImage(emb, { x: 0, y: 0, width: pg.getWidth(), height: pg.getHeight() })
        setProgress(Math.round((i / jsDoc.numPages) * 100))
      }
      const bytes = await out.save()
      downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${baseName}_${mode}.pdf`)
      setDone(`Processed ${jsDoc.numPages} pages!`)
    } catch (e) {
      setError(`Failed: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false); setProgress(0)
    }
  }

  const options = (
    <div className="flex flex-col gap-3">
      <SectionLabel>Tool</SectionLabel>
      {([
        ['invert', 'Dark Mode / Invert Colors'],
        ['bw', 'PDF to Black & White'],
        ['readable', 'Large Print & Dyslexia PDF'],
        ['longimg', 'PDF to One Long Image'],
        ['deskew', 'Straighten Scanned PDF'],
      ] as [ColorMode, string][]).map(([m, lbl]) => (
        <button key={m} onClick={() => { setMode(m); setError(''); setDone('') }}
          className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition-all"
          style={{
            fontFamily: 'Dosis, sans-serif',
            background: mode === m ? 'var(--accent-dim)' : 'var(--bg-card)',
            color: mode === m ? 'var(--accent)' : 'var(--text-2)',
            border: mode === m ? '1.5px solid var(--accent)' : '1px solid var(--border)',
          }}>
          {lbl}
        </button>
      ))}

      {mode === 'bw' && (
        <>
          <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-2)' }}>
            <input type="checkbox" checked={bwBinary} onChange={e => setBwBinary(e.target.checked)} />
            Pure Black & White (threshold)
          </label>
          {bwBinary && <OptionRow label={`Threshold: ${bwThreshold}`}><input type="range" min={80} max={220} value={bwThreshold} onChange={e => setBwThreshold(Number(e.target.value))} /></OptionRow>}
        </>
      )}

      {mode === 'readable' && (
        <>
          <OptionRow label={`Font Size: ${readableFontSize}pt`}><input type="range" min={13} max={26} value={readableFontSize} onChange={e => setReadableFontSize(Number(e.target.value))} /></OptionRow>
          <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-2)' }}>
            <input type="checkbox" checked={readableCream} onChange={e => setReadableCream(e.target.checked)} />
            Warm cream background
          </label>
        </>
      )}

      {mode === 'longimg' && (
        <div className="flex gap-2">
          {(['png', 'jpeg'] as const).map(f => (
            <button key={f} onClick={() => setLongImgFmt(f)} className="flex-1 py-1.5 rounded-lg text-xs font-bold uppercase"
              style={{ background: longImgFmt === f ? 'var(--accent)' : 'var(--bg-card)', color: longImgFmt === f ? '#fff' : 'var(--text-2)', border: '1px solid var(--border)' }}>
              {f}
            </button>
          ))}
        </div>
      )}

      {mode === 'deskew' && (
        <>
          <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-2)' }}>
            <input type="checkbox" checked={autoDeskew} onChange={e => setAutoDeskew(e.target.checked)} />
            Auto-detect scan tilt angle
          </label>
          {!autoDeskew && <OptionRow label={`Manual Angle: ${deskewAngle}°`}><input type="range" min={-15} max={15} step={0.5} value={deskewAngle} onChange={e => setDeskewAngle(Number(e.target.value))} /></OptionRow>}
        </>
      )}
    </div>
  )

  return (
    <ToolShell
      title="PDF Dark Mode, B&W & Readability"
      subtitle="Invert colors, grayscale/B&W, large print/dyslexia mode, deskew scans & stitch into one long image"
      slug="pdf-color"
      options={options}
    >
      <div className="flex flex-col gap-4 max-w-2xl">
        {!file ? (
          <FileDropzone accept=".pdf,application/pdf" onFiles={handleFile} label="Drop a PDF" sublabel="Max 50 MB" />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="card-glass rounded-xl p-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg flex items-center justify-center text-xs font-bold shrink-0"
                style={{ background: 'rgba(167,139,250,0.12)', color: '#A78BFA' }}>PDF</div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate" style={{ color: 'var(--text)' }}>{file.name}</p>
                <p className="text-xs font-mono" style={{ color: 'var(--text-3)' }}>{formatBytes(file.size)} · {pageCount} pages</p>
              </div>
              <button onClick={() => { setFile(null); setRawBytes(null); setDone('') }} className="btn-ghost px-3 py-1.5 text-xs">Change</button>
            </div>

            {loading && (
              <div className="card-glass rounded-xl p-4 flex flex-col gap-2">
                <div className="flex items-center gap-3"><Spinner /><span className="text-sm" style={{ color: 'var(--text-2)' }}>Processing... {progress}%</span></div>
                <div className="progress-track"><div className="progress-fill" style={{ width: `${progress}%` }} /></div>
              </div>
            )}

            {error && <Alert type="error" message={error} onClose={() => setError('')} />}
            {done && <Alert type="success" message={done} />}

            <button onClick={run} disabled={loading} className="btn-primary px-5 py-2.5 text-sm self-start gap-2">
              {loading ? <Spinner /> : <Sparkles size={15} />} Process & Download
            </button>
          </div>
        )}
      </div>
    </ToolShell>
  )
}
