import { useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PDFDocument, rgb } from 'pdf-lib'
import { Download, Layers } from 'lucide-react'
import ToolShell from '../../components/layout/ToolShell'
import FileDropzone from '../../components/ui/FileDropzone'
import { Alert, Spinner, SectionLabel, OptionRow } from '../../components/ui/index'
import { checkFileSize, formatBytes, isPdfPasswordError } from '../../lib/fileGuard'
import { PAGE_SIZES, downloadBlob, mmToPt } from '../../lib/pdfCore'

type LayoutMode = 'nup' | 'booklet' | 'idcard' | 'spreads' | 'poster' | 'cut' | 'repeat' | 'longpage'

const NUP_GRIDS: Record<number, [number, number]> = {
  2: [2, 1],
  4: [2, 2],
  6: [3, 2],
  8: [4, 2],
  9: [3, 3],
  16: [4, 4],
}

export default function PdfImposition() {
  const [params] = useSearchParams()
  const [mode, setMode] = useState<LayoutMode>((params.get('mode') as LayoutMode) || 'nup')

  const [file, setFile] = useState<File | null>(null)
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null)
  const [pageCount, setPageCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  // Options
  const [sheetSize, setSheetSize] = useState<keyof typeof PAGE_SIZES>('A4')
  const [nupCount, setNupCount] = useState<2 | 4 | 6 | 8 | 9 | 16>(4)
  const [landscape, setLandscape] = useState(false)
  const [cutLines, setCutLines] = useState(true)
  const [spreadRtl, setSpreadRtl] = useState(false)
  const [keepCoverWhole, setKeepCoverWhole] = useState(true)
  const [gridCols, setGridCols] = useState(2)
  const [gridRows, setGridRows] = useState(2)
  const [overlapMm, setOverlapMm] = useState(5)
  const [repeatPageNum, setRepeatPageNum] = useState(1)

  // ID Card Front + Back
  const [idFront, setIdFront] = useState<File | null>(null)
  const [idBack, setIdBack] = useState<File | null>(null)
  const [cardLayout, setCardLayout] = useState<'vertical' | 'side-by-side'>('vertical')

  useEffect(() => {
    const m = params.get('mode') as LayoutMode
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
      setError(isPdfPasswordError(e) ? 'PDF is password-protected.' : 'Invalid PDF file.')
    }
  }

  const embedAnyFileAsImgOrPage = async (outDoc: PDFDocument, f: File) => {
    const bytes = new Uint8Array(await f.arrayBuffer())
    if (f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf') {
      const src = await PDFDocument.load(bytes)
      const [emb] = await outDoc.embedPages([src.getPage(0)])
      return { kind: 'page' as const, emb, w: emb.width, h: emb.height }
    }
    const isPng = f.type === 'image/png' || f.name.toLowerCase().endsWith('.png')
    if (isPng) {
      const emb = await outDoc.embedPng(bytes)
      return { kind: 'img' as const, emb, w: emb.width, h: emb.height }
    }
    // Convert JPG or WEBP via canvas to JPG/PNG
    if (f.type === 'image/jpeg' || f.name.toLowerCase().match(/\.jpe?g$/)) {
      const emb = await outDoc.embedJpg(bytes)
      return { kind: 'img' as const, emb, w: emb.width, h: emb.height }
    }
    const url = URL.createObjectURL(f)
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const el = new Image(); el.onload = () => res(el); el.onerror = rej; el.src = url
    })
    const c = document.createElement('canvas')
    c.width = img.naturalWidth; c.height = img.naturalHeight
    c.getContext('2d')!.drawImage(img, 0, 0)
    URL.revokeObjectURL(url)
    const pngData = c.toDataURL('image/png').split(',')[1]
    const emb = await outDoc.embedPng(Uint8Array.from(atob(pngData), ch => ch.charCodeAt(0)))
    return { kind: 'img' as const, emb, w: emb.width, h: emb.height }
  }

  const runIdCard = async () => {
    if (!idFront || !idBack) { setError('Upload both Front and Back sides of your ID card.'); return }
    setLoading(true); setError(''); setDone('')
    try {
      const out = await PDFDocument.create()
      const [pw, ph] = PAGE_SIZES[sheetSize]
      const page = out.addPage([pw, ph])
      const cardW = mmToPt(85.6)
      const cardH = mmToPt(53.98)
      const gap = mmToPt(14)

      const front = await embedAnyFileAsImgOrPage(out, idFront)
      const back = await embedAnyFileAsImgOrPage(out, idBack)

      const drawSide = (item: Awaited<ReturnType<typeof embedAnyFileAsImgOrPage>>, x: number, y: number) => {
        const s = Math.min(cardW / item.w, cardH / item.h)
        const dw = item.w * s, dh = item.h * s
        const dx = x + (cardW - dw) / 2, dy = y + (cardH - dh) / 2
        if (item.kind === 'page') page.drawPage(item.emb, { x: dx, y: dy, width: dw, height: dh })
        else page.drawImage(item.emb, { x: dx, y: dy, width: dw, height: dh })
        if (cutLines) {
          page.drawRectangle({ x, y, width: cardW, height: cardH, borderWidth: 0.6, borderColor: rgb(0.75, 0.75, 0.75), borderDashArray: [3, 3] })
        }
      }

      if (cardLayout === 'vertical') {
        const cx = (pw - cardW) / 2
        const topY = ph / 2 + gap / 2
        const botY = ph / 2 - gap / 2 - cardH
        drawSide(front, cx, topY)
        drawSide(back, cx, botY)
      } else {
        const totalW = cardW * 2 + gap
        const startX = (pw - totalW) / 2
        const cy = (ph - cardH) / 2
        drawSide(front, startX, cy)
        drawSide(back, startX + cardW + gap, cy)
      }

      const bytes = await out.save()
      downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), 'id_card_front_back.pdf')
      setDone('Created real-size (85.6 × 54 mm) ID card PDF!')
    } catch (e) {
      setError(`ID card layout failed: ${String(e).slice(0, 120)}`)
    } finally {
      setLoading(false)
    }
  }

  const runPdfLayout = async () => {
    if (!rawBytes) return
    setLoading(true); setError(''); setDone('')
    try {
      const src = await PDFDocument.load(rawBytes.slice(0))
      const out = await PDFDocument.create()
      const srcPages = src.getPages()
      const embedded = await out.embedPages(srcPages)
      const [baseW, baseH] = PAGE_SIZES[sheetSize]
      const sheetW = landscape ? baseH : baseW
      const sheetH = landscape ? baseW : baseH
      const baseName = (file?.name ?? 'doc').replace(/\.pdf$/i, '')

      if (mode === 'nup') {
        const [cols, rows] = NUP_GRIDS[nupCount]
        const margin = 18
        const gap = 8
        const cellW = (sheetW - margin * 2 - gap * (cols - 1)) / cols
        const cellH = (sheetH - margin * 2 - gap * (rows - 1)) / rows
        for (let i = 0; i < embedded.length; i += nupCount) {
          const page = out.addPage([sheetW, sheetH])
          for (let j = 0; j < nupCount && i + j < embedded.length; j++) {
            const emb = embedded[i + j]
            const col = j % cols
            const row = Math.floor(j / cols)
            const x = margin + col * (cellW + gap)
            const y = sheetH - margin - (row + 1) * cellH - row * gap
            const s = Math.min(cellW / emb.width, cellH / emb.height)
            const dw = emb.width * s, dh = emb.height * s
            page.drawPage(emb, { x: x + (cellW - dw) / 2, y: y + (cellH - dh) / 2, width: dw, height: dh })
            if (cutLines) {
              page.drawRectangle({ x, y, width: cellW, height: cellH, borderWidth: 0.4, borderColor: rgb(0.8, 0.8, 0.8) })
            }
          }
        }
      } else if (mode === 'booklet') {
        // Saddle-stitch imposition on landscape sheets
        const sw = Math.max(baseW, baseH)
        const sh = Math.min(baseW, baseH)
        const n = embedded.length
        const padded = Math.ceil(n / 4) * 4
        const order: [number, number][] = []
        for (let i = 0; i < padded / 2; i++) {
          const a = padded - 1 - i
          const b = i
          order.push(i % 2 === 0 ? [a, b] : [b, a])
        }
        const halfW = sw / 2
        for (const [leftIdx, rightIdx] of order) {
          const page = out.addPage([sw, sh])
          const drawHalf = (idx: number, xOffset: number) => {
            if (idx >= n) return
            const emb = embedded[idx]
            const s = Math.min((halfW - 12) / emb.width, (sh - 12) / emb.height)
            const dw = emb.width * s, dh = emb.height * s
            page.drawPage(emb, { x: xOffset + (halfW - dw) / 2, y: (sh - dh) / 2, width: dw, height: dh })
          }
          drawHalf(leftIdx, 0)
          drawHalf(rightIdx, halfW)
        }
      } else if (mode === 'spreads') {
        for (let i = 0; i < embedded.length; i++) {
          const emb = embedded[i]
          if (i === 0 && keepCoverWhole) {
            const p = out.addPage([emb.width, emb.height])
            p.drawPage(emb, { x: 0, y: 0, width: emb.width, height: emb.height })
            continue
          }
          const halfW = emb.width / 2
          const sides = spreadRtl ? [halfW, 0] : [0, halfW]
          for (const offset of sides) {
            const p = out.addPage([halfW, emb.height])
            p.drawPage(emb, { x: -offset, y: 0, width: emb.width, height: emb.height })
          }
        }
      } else if (mode === 'poster') {
        const cols = Math.max(1, gridCols)
        const rows = Math.max(1, gridRows)
        const overlap = mmToPt(overlapMm)
        for (const emb of embedded) {
          const totalW = sheetW * cols - overlap * (cols - 1)
          const totalH = sheetH * rows - overlap * (rows - 1)
          const s = Math.min(totalW / emb.width, totalH / emb.height)
          const dw = emb.width * s, dh = emb.height * s
          const offX = (totalW - dw) / 2
          const offY = (totalH - dh) / 2
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const p = out.addPage([sheetW, sheetH])
              const viewX = c * (sheetW - overlap)
              const viewYFromTop = r * (sheetH - overlap)
              const viewY = totalH - viewYFromTop - sheetH
              p.drawPage(emb, { x: offX - viewX, y: offY - viewY, width: dw, height: dh })
              if (cutLines) {
                p.drawRectangle({ x: 4, y: 4, width: sheetW - 8, height: sheetH - 8, borderWidth: 0.5, borderColor: rgb(0.75, 0.75, 0.75), borderDashArray: [4, 4] })
              }
            }
          }
        }
      } else if (mode === 'cut') {
        const cols = Math.max(1, gridCols)
        const rows = Math.max(1, gridRows)
        for (const emb of embedded) {
          const cellW = emb.width / cols
          const cellH = emb.height / rows
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const p = out.addPage([cellW, cellH])
              const offsetY = (rows - 1 - r) * cellH
              p.drawPage(emb, { x: -c * cellW, y: -offsetY, width: emb.width, height: emb.height })
            }
          }
        }
      } else if (mode === 'repeat') {
        const cols = Math.max(1, gridCols)
        const rows = Math.max(1, gridRows)
        const idx = Math.max(0, Math.min(embedded.length - 1, repeatPageNum - 1))
        const emb = embedded[idx]
        const margin = 14
        const cellW = (sheetW - margin * 2) / cols
        const cellH = (sheetH - margin * 2) / rows
        const page = out.addPage([sheetW, sheetH])
        const s = Math.min((cellW - 6) / emb.width, (cellH - 6) / emb.height)
        const dw = emb.width * s, dh = emb.height * s
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const x = margin + c * cellW
            const y = sheetH - margin - (r + 1) * cellH
            page.drawPage(emb, { x: x + (cellW - dw) / 2, y: y + (cellH - dh) / 2, width: dw, height: dh })
            if (cutLines) page.drawRectangle({ x, y, width: cellW, height: cellH, borderWidth: 0.4, borderColor: rgb(0.8, 0.8, 0.8), borderDashArray: [3, 3] })
          }
        }
      } else if (mode === 'longpage') {
        const maxW = Math.max(...embedded.map(e => e.width))
        const totalH = embedded.reduce((s, e) => s + e.height, 0)
        const page = out.addPage([maxW, totalH])
        let cursorY = totalH
        for (const emb of embedded) {
          cursorY -= emb.height
          page.drawPage(emb, { x: (maxW - emb.width) / 2, y: cursorY, width: emb.width, height: emb.height })
        }
      }

      const bytes = await out.save()
      downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${baseName}_${mode}.pdf`)
      setDone(`Generated ${out.getPageCount()}-page PDF (${mode})!`)
    } catch (e) {
      setError(`Layout failed: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false)
    }
  }

  const options = (
    <div className="flex flex-col gap-3">
      <SectionLabel>Layout Tool</SectionLabel>
      {([
        ['nup', 'N-up (2/4/6/8/9/16 per sheet)'],
        ['booklet', 'Make a Booklet'],
        ['idcard', 'ID Card Front & Back'],
        ['spreads', 'Split Two-Page Spreads'],
        ['poster', 'Poster Print (Tile)'],
        ['cut', 'Cut Pages into Grid'],
        ['repeat', 'Step & Repeat Copies'],
        ['longpage', 'Combine Into One Long Page'],
      ] as [LayoutMode, string][]).map(([m, label]) => (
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

      {(['nup', 'booklet', 'idcard', 'poster', 'repeat'] as LayoutMode[]).includes(mode) && (
        <OptionRow label="Sheet Size">
          <select value={sheetSize} onChange={e => setSheetSize(e.target.value as keyof typeof PAGE_SIZES)}
            className="w-full px-2.5 py-1.5 rounded-lg text-xs" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}>
            {Object.keys(PAGE_SIZES).map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </OptionRow>
      )}

      {mode === 'nup' && (
        <OptionRow label="Pages per sheet">
          <div className="grid grid-cols-3 gap-1.5">
            {([2, 4, 6, 8, 9, 16] as const).map(n => (
              <button key={n} onClick={() => setNupCount(n)} className="py-1.5 rounded-lg text-xs font-mono font-bold"
                style={{ background: nupCount === n ? 'var(--accent)' : 'var(--bg-card)', color: nupCount === n ? '#fff' : 'var(--text-2)', border: '1px solid var(--border)' }}>
                {n}
              </button>
            ))}
          </div>
        </OptionRow>
      )}

      {(['nup', 'poster', 'repeat'] as LayoutMode[]).includes(mode) && (
        <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-2)' }}>
          <input type="checkbox" checked={landscape} onChange={e => setLandscape(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
          Landscape sheet
        </label>
      )}

      {(['poster', 'cut', 'repeat'] as LayoutMode[]).includes(mode) && (
        <div className="grid grid-cols-2 gap-2">
          <OptionRow label="Columns">
            <input type="number" min={1} max={10} value={gridCols} onChange={e => setGridCols(Number(e.target.value) || 1)}
              className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }} />
          </OptionRow>
          <OptionRow label="Rows">
            <input type="number" min={1} max={10} value={gridRows} onChange={e => setGridRows(Number(e.target.value) || 1)}
              className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }} />
          </OptionRow>
        </div>
      )}

      {mode === 'poster' && (
        <OptionRow label={`Overlap: ${overlapMm} mm`}>
          <input type="range" min={0} max={25} value={overlapMm} onChange={e => setOverlapMm(Number(e.target.value))} />
        </OptionRow>
      )}

      {mode === 'repeat' && pageCount > 0 && (
        <OptionRow label="Page # to repeat">
          <input type="number" min={1} max={pageCount} value={repeatPageNum} onChange={e => setRepeatPageNum(Number(e.target.value) || 1)}
            className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }} />
        </OptionRow>
      )}

      {mode === 'spreads' && (
        <>
          <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-2)' }}>
            <input type="checkbox" checked={spreadRtl} onChange={e => setSpreadRtl(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
            Right-to-Left (Manga order)
          </label>
          <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-2)' }}>
            <input type="checkbox" checked={keepCoverWhole} onChange={e => setKeepCoverWhole(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
            Keep page 1 cover whole
          </label>
        </>
      )}

      {(['nup', 'idcard', 'poster', 'repeat'] as LayoutMode[]).includes(mode) && (
        <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-2)' }}>
          <input type="checkbox" checked={cutLines} onChange={e => setCutLines(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
          Draw cut / guide lines
        </label>
      )}
    </div>
  )

  return (
    <ToolShell
      title="PDF Print & Layout Studio"
      subtitle="N-up sheets, saddle-stitch booklets, ID card front+back, spread splitting, poster tiling & long pages"
      slug="pdf-imposition"
      options={options}
    >
      <div className="flex flex-col gap-4 max-w-2xl">
        {mode === 'idcard' ? (
          <div className="card-glass rounded-2xl p-5 flex flex-col gap-4">
            <h2 className="text-sm font-bold" style={{ color: 'var(--text)' }}>ID Card Front & Back on One {sheetSize} Page (85.6 × 54 mm)</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <p className="text-xs font-semibold mb-1.5" style={{ color: 'var(--text-2)' }}>Front Side (Image or PDF)</p>
                <FileDropzone accept="image/*,.pdf" onFiles={f => setIdFront(f[0] ?? null)} label={idFront ? idFront.name : 'Drop front side'} />
              </div>
              <div>
                <p className="text-xs font-semibold mb-1.5" style={{ color: 'var(--text-2)' }}>Back Side (Image or PDF)</p>
                <FileDropzone accept="image/*,.pdf" onFiles={f => setIdBack(f[0] ?? null)} label={idBack ? idBack.name : 'Drop back side'} />
              </div>
            </div>
            <div className="flex gap-2">
              {(['vertical', 'side-by-side'] as const).map(l => (
                <button key={l} onClick={() => setCardLayout(l)} className="px-3 py-1.5 rounded-lg text-xs font-semibold"
                  style={{ background: cardLayout === l ? 'var(--accent)' : 'var(--bg-2)', color: cardLayout === l ? '#fff' : 'var(--text-2)', border: '1px solid var(--border)' }}>
                  {l === 'vertical' ? 'Stacked (Top / Bottom)' : 'Side by Side'}
                </button>
              ))}
            </div>
            {error && <Alert type="error" message={error} onClose={() => setError('')} />}
            {done && <Alert type="success" message={done} />}
            <button onClick={runIdCard} disabled={loading || !idFront || !idBack} className="btn-primary px-5 py-2.5 text-sm self-start gap-2">
              {loading ? <Spinner /> : <Download size={15} />} Create ID Card PDF
            </button>
          </div>
        ) : (
          <>
            {!file ? (
              <FileDropzone accept=".pdf,application/pdf" onFiles={handleFile} label="Drop a PDF to apply layout" sublabel="Vector quality preserved" />
            ) : (
              <div className="flex flex-col gap-4">
                <div className="card-glass rounded-xl p-4 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg flex items-center justify-center text-xs font-bold shrink-0"
                    style={{ background: 'rgba(245,158,11,0.12)', color: '#F59E0B' }}>PDF</div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate" style={{ color: 'var(--text)' }}>{file.name}</p>
                    <p className="text-xs font-mono" style={{ color: 'var(--text-3)' }}>{formatBytes(file.size)} · {pageCount} pages</p>
                  </div>
                  <button onClick={() => { setFile(null); setRawBytes(null); setPageCount(0); setDone('') }} className="btn-ghost px-3 py-1.5 text-xs">Change</button>
                </div>

                {error && <Alert type="error" message={error} onClose={() => setError('')} />}
                {done && <Alert type="success" message={done} />}

                <button onClick={runPdfLayout} disabled={loading} className="btn-primary px-5 py-2.5 text-sm self-start gap-2">
                  {loading ? <Spinner /> : <Layers size={15} />} Build & Download PDF
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </ToolShell>
  )
}
