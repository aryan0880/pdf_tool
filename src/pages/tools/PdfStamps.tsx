import { useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib'
import QRCode from 'qrcode'
import { Stamp } from 'lucide-react'
import ToolShell from '../../components/layout/ToolShell'
import FileDropzone from '../../components/ui/FileDropzone'
import { Alert, Spinner, SectionLabel, OptionRow } from '../../components/ui/index'
import { checkFileSize, formatBytes, isPdfPasswordError } from '../../lib/fileGuard'
import { downloadBlob, hexToRgb01, mmToPt, parsePageRanges } from '../../lib/pdfCore'

type StampMode = 'numbers' | 'header' | 'bates' | 'stamp' | 'qr' | 'overlay' | 'bgcolor' | 'grid' | 'cover'

function toRoman(num: number): string {
  const map: [number, string][] = [
    [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
    [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
  ]
  let n = Math.max(1, num), out = ''
  for (const [v, s] of map) {
    while (n >= v) { out += s; n -= v }
  }
  return out
}

export default function PdfStamps() {
  const [params] = useSearchParams()
  const [mode, setMode] = useState<StampMode>((params.get('mode') as StampMode) || 'numbers')

  const [file, setFile] = useState<File | null>(null)
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null)
  const [pageCount, setPageCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  // Page numbers
  const [numTemplate, setNumTemplate] = useState('Page {n} of {total}')
  const [numPos, setNumPos] = useState<'bottom-center' | 'bottom-right' | 'bottom-left' | 'top-center' | 'top-right' | 'top-left'>('bottom-center')
  const [numStart, setNumStart] = useState(1)
  const [romanFrontCount, setRomanFrontCount] = useState(0)
  const [fontSize, setFontSize] = useState(11)

  // Header/Footer/Date
  const [headerText, setHeaderText] = useState('')
  const [footerText, setFooterText] = useState('')
  const [includeDate, setIncludeDate] = useState(true)
  const [dateStr, setDateStr] = useState(new Date().toISOString().slice(0, 10))

  // Bates
  const [batesPrefix, setBatesPrefix] = useState('DOC-')
  const [batesStart, setBatesStart] = useState(1)
  const [batesDigits, setBatesDigits] = useState(6)

  // Rubber Stamp
  const [stampText, setStampText] = useState('APPROVED')
  const [stampSub, setStampSub] = useState(new Date().toISOString().slice(0, 10))
  const [stampColor, setStampColor] = useState('#DC2626')
  const [stampAngle, setStampAngle] = useState(-18)
  const [stampPages, setStampPages] = useState('all')

  // QR on PDF
  const [qrData, setQrData] = useState('https://pdfkholo.tech')
  const [qrLabel, setQrLabel] = useState('Scan to verify')
  const [qrCorner, setQrCorner] = useState<'bottom-right' | 'bottom-left' | 'top-right' | 'top-left' | 'center'>('bottom-right')
  const [qrSizeMm, setQrSizeMm] = useState(24)

  // Overlay / Letterhead
  const [overlayFile, setOverlayFile] = useState<File | null>(null)
  const [overlayBytes, setOverlayBytes] = useState<Uint8Array | null>(null)
  const [overlayBehind, setOverlayBehind] = useState(true)

  // Background Color
  const [bgColor, setBgColor] = useState('#FFFBEB')

  // Line numbers / Measuring grid
  const [gridType, setGridType] = useState<'lines' | 'mm-grid'>('lines')
  const [gridStepMm, setGridStepMm] = useState(10)

  // Cover & TOC
  const [coverTitle, setCoverTitle] = useState('Document Title')
  const [coverSubtitle, setCoverSubtitle] = useState('Prepared with PdfKholo')
  const [coverAuthor, setCoverAuthor] = useState('')
  const [tocEntries, setTocEntries] = useState('Introduction | 1\nChapter 1 | 3\nAppendix | 10')
  const [coverOrToc, setCoverOrToc] = useState<'cover' | 'toc'>('cover')

  useEffect(() => {
    const m = params.get('mode') as StampMode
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

  const apply = async () => {
    if (!rawBytes) return
    setLoading(true); setError(''); setDone('')
    try {
      const baseName = (file?.name ?? 'document').replace(/\.pdf$/i, '')

      if (mode === 'bgcolor' || mode === 'overlay') {
        const src = await PDFDocument.load(rawBytes.slice(0))
        const out = await PDFDocument.create()
        const embSrc = await out.embedPages(src.getPages())
        let embOverlay: any = null
        if (mode === 'overlay') {
          if (!overlayBytes) { setError('Upload a letterhead / overlay PDF first.'); setLoading(false); return }
          const ovDoc = await PDFDocument.load(overlayBytes.slice(0))
          ;[embOverlay] = await out.embedPages([ovDoc.getPage(0)])
        }
        const { r, g, b } = hexToRgb01(bgColor)

        for (const emb of embSrc) {
          const page = out.addPage([emb.width, emb.height])
          if (mode === 'bgcolor') {
            page.drawRectangle({ x: 0, y: 0, width: emb.width, height: emb.height, color: rgb(r, g, b) })
            page.drawPage(emb, { x: 0, y: 0, width: emb.width, height: emb.height })
          } else if (embOverlay) {
            if (overlayBehind) {
              page.drawPage(embOverlay, { x: 0, y: 0, width: emb.width, height: emb.height })
              page.drawPage(emb, { x: 0, y: 0, width: emb.width, height: emb.height })
            } else {
              page.drawPage(emb, { x: 0, y: 0, width: emb.width, height: emb.height })
              page.drawPage(embOverlay, { x: 0, y: 0, width: emb.width, height: emb.height })
            }
          }
        }
        const bytes = await out.save()
        downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${baseName}_${mode}.pdf`)
        setDone(`Applied ${mode} to ${embSrc.length} pages!`)
        return
      }

      const doc = await PDFDocument.load(rawBytes.slice(0))
      const font = await doc.embedFont(StandardFonts.Helvetica)
      const fontBold = await doc.embedFont(StandardFonts.HelveticaBold)
      const pages = doc.getPages()

      if (mode === 'numbers') {
        const total = pages.length
        pages.forEach((p, idx) => {
          const { width: w, height: h } = p.getSize()
          const pageNo = idx + 1
          let labelNum: string
          if (romanFrontCount > 0 && pageNo <= romanFrontCount) {
            labelNum = toRoman(pageNo)
          } else {
            labelNum = String(numStart + (pageNo - 1 - romanFrontCount))
          }
          const text = numTemplate.replace(/\{n\}/g, labelNum).replace(/\{total\}/g, String(total))
          const tw = font.widthOfTextAtSize(text, fontSize)
          const margin = 24
          const y = numPos.startsWith('top') ? h - margin - fontSize : margin
          const x = numPos.endsWith('left') ? margin : numPos.endsWith('right') ? w - margin - tw : (w - tw) / 2
          p.drawText(text, { x, y, size: fontSize, font, color: rgb(0.2, 0.2, 0.2) })
        })
      } else if (mode === 'header') {
        pages.forEach(p => {
          const { width: w, height: h } = p.getSize()
          const margin = 24
          if (headerText.trim()) {
            p.drawText(headerText, { x: margin, y: h - margin - fontSize, size: fontSize, font, color: rgb(0.25, 0.25, 0.25) })
          }
          const foot = [footerText.trim(), includeDate ? dateStr : ''].filter(Boolean).join('   ·   ')
          if (foot) {
            const tw = font.widthOfTextAtSize(foot, fontSize)
            p.drawText(foot, { x: (w - tw) / 2, y: margin, size: fontSize, font, color: rgb(0.25, 0.25, 0.25) })
          }
        })
      } else if (mode === 'bates') {
        pages.forEach((p, idx) => {
          const { width: w } = p.getSize()
          const code = `${batesPrefix}${String(batesStart + idx).padStart(batesDigits, '0')}`
          const tw = fontBold.widthOfTextAtSize(code, fontSize)
          p.drawText(code, { x: w - 24 - tw, y: 20, size: fontSize, font: fontBold, color: rgb(0.1, 0.1, 0.1) })
        })
      } else if (mode === 'stamp') {
        const targetSet = new Set(parsePageRanges(stampPages, pages.length))
        const { r, g, b } = hexToRgb01(stampColor)
        pages.forEach((p, idx) => {
          if (!targetSet.has(idx + 1)) return
          const { width: w, height: h } = p.getSize()
          const mainSize = 26
          const tw = fontBold.widthOfTextAtSize(stampText, mainSize)
          const boxW = tw + 28
          const boxH = stampSub.trim() ? 52 : 38
          const cx = w / 2 - boxW / 2
          const cy = h / 2 - boxH / 2
          p.drawRectangle({
            x: cx, y: cy, width: boxW, height: boxH,
            borderWidth: 2.5, borderColor: rgb(r, g, b), borderOpacity: 0.75,
            rotate: degrees(stampAngle),
          })
          p.drawText(stampText, {
            x: cx + 14, y: cy + (stampSub.trim() ? 22 : 11),
            size: mainSize, font: fontBold, color: rgb(r, g, b), opacity: 0.78, rotate: degrees(stampAngle),
          })
          if (stampSub.trim()) {
            p.drawText(stampSub, {
              x: cx + 14, y: cy + 8,
              size: 9, font, color: rgb(r, g, b), opacity: 0.78, rotate: degrees(stampAngle),
            })
          }
        })
      } else if (mode === 'qr') {
        const dataUrl = await QRCode.toDataURL(qrData || 'https://pdfkholo.tech', { width: 300, margin: 1 })
        const pngBytes = Uint8Array.from(atob(dataUrl.split(',')[1]), c => c.charCodeAt(0))
        const embQr = await doc.embedPng(pngBytes)
        const targetSet = new Set(parsePageRanges(stampPages, pages.length))
        const qrPt = mmToPt(qrSizeMm)
        const pad = 20

        pages.forEach((p, idx) => {
          if (!targetSet.has(idx + 1)) return
          const { width: w, height: h } = p.getSize()
          const x = qrCorner.endsWith('left') ? pad : qrCorner.endsWith('right') ? w - pad - qrPt : (w - qrPt) / 2
          const y = qrCorner.startsWith('top') ? h - pad - qrPt : qrCorner.startsWith('bottom') ? pad + (qrLabel ? 12 : 0) : (h - qrPt) / 2
          p.drawImage(embQr, { x, y, width: qrPt, height: qrPt })
          if (qrLabel.trim()) {
            const lw = font.widthOfTextAtSize(qrLabel, 8)
            p.drawText(qrLabel, { x: x + (qrPt - lw) / 2, y: y - 10, size: 8, font, color: rgb(0.2, 0.2, 0.2) })
          }
        })
      } else if (mode === 'grid') {
        pages.forEach(p => {
          const { width: w, height: h } = p.getSize()
          if (gridType === 'lines') {
            p.drawLine({ start: { x: 42, y: 24 }, end: { x: 42, y: h - 24 }, thickness: 0.8, color: rgb(0.7, 0.2, 0.2), opacity: 0.6 })
            const step = (h - 72) / 28
            for (let ln = 1; ln <= 28; ln++) {
              const y = h - 36 - (ln - 1) * step
              p.drawText(String(ln), { x: 18, y, size: 8, font, color: rgb(0.45, 0.45, 0.45) })
            }
          } else {
            const step = mmToPt(Math.max(2, gridStepMm))
            for (let x = 0; x <= w; x += step) {
              p.drawLine({ start: { x, y: 0 }, end: { x, y: h }, thickness: 0.3, color: rgb(0.2, 0.5, 0.9), opacity: 0.35 })
            }
            for (let y = 0; y <= h; y += step) {
              p.drawLine({ start: { x: 0, y }, end: { x: w, y }, thickness: 0.3, color: rgb(0.2, 0.5, 0.9), opacity: 0.35 })
            }
          }
        })
      } else if (mode === 'cover') {
        const refSize = pages[0].getSize()
        const front = doc.insertPage(0, [refSize.width, refSize.height])
        if (coverOrToc === 'cover') {
          front.drawRectangle({ x: 36, y: 36, width: refSize.width - 72, height: refSize.height - 72, borderWidth: 1.5, borderColor: rgb(0.85, 0.55, 0.1) })
          const tw = fontBold.widthOfTextAtSize(coverTitle, 28)
          front.drawText(coverTitle, { x: Math.max(48, (refSize.width - tw) / 2), y: refSize.height * 0.62, size: 28, font: fontBold, color: rgb(0.1, 0.1, 0.1) })
          if (coverSubtitle.trim()) {
            const sw = font.widthOfTextAtSize(coverSubtitle, 14)
            front.drawText(coverSubtitle, { x: Math.max(48, (refSize.width - sw) / 2), y: refSize.height * 0.55, size: 14, font, color: rgb(0.35, 0.35, 0.35) })
          }
          if (coverAuthor.trim()) {
            front.drawText(`Author: ${coverAuthor}`, { x: 64, y: 80, size: 11, font, color: rgb(0.4, 0.4, 0.4) })
          }
        } else {
          front.drawText('Table of Contents', { x: 56, y: refSize.height - 72, size: 22, font: fontBold, color: rgb(0.1, 0.1, 0.1) })
          const rows = tocEntries.split('\n').map(l => l.trim()).filter(Boolean)
          let y = refSize.height - 115
          for (const row of rows) {
            const [titlePart, pagePart = '1'] = row.split('|').map(s => s.trim())
            front.drawText(titlePart, { x: 56, y, size: 12, font, color: rgb(0.15, 0.15, 0.15) })
            const shifted = String((parseInt(pagePart, 10) || 1) + 1)
            const pw = font.widthOfTextAtSize(shifted, 12)
            front.drawText(shifted, { x: refSize.width - 56 - pw, y, size: 12, font: fontBold, color: rgb(0.15, 0.15, 0.15) })
            y -= 24
            if (y < 60) break
          }
        }
      }

      const bytes = await doc.save()
      downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${baseName}_${mode}.pdf`)
      setDone(`Updated PDF (${doc.getPageCount()} pages) and downloaded!`)
    } catch (e) {
      setError(`Failed: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false)
    }
  }

  const options = (
    <div className="flex flex-col gap-2.5">
      <SectionLabel>Stamp / Overlay Tool</SectionLabel>
      {([
        ['numbers', 'Page Numbers & Roman'],
        ['header', 'Header / Footer / Date'],
        ['bates', 'Bates Numbering'],
        ['stamp', 'Rubber Stamp'],
        ['qr', 'Add QR Code to PDF'],
        ['overlay', 'Add Letterhead / Overlay'],
        ['bgcolor', 'Background Colour'],
        ['grid', 'Line Numbers / mm Grid'],
        ['cover', 'Add Cover / TOC Page'],
      ] as [StampMode, string][]).map(([m, lbl]) => (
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
    </div>
  )

  return (
    <ToolShell
      title="PDF Stamps, Numbers & Overlays"
      subtitle="Page numbers, headers/footers, Bates, rubber stamps, QR codes, letterhead, grid & cover pages"
      slug="pdf-stamps"
      options={options}
    >
      <div className="flex flex-col gap-4 max-w-2xl">
        {!file ? (
          <FileDropzone accept=".pdf,application/pdf" onFiles={handleFile} label="Drop a PDF to stamp or number" sublabel="Max 50 MB" />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="card-glass rounded-xl p-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg flex items-center justify-center text-xs font-bold shrink-0"
                style={{ background: 'rgba(234,179,8,0.12)', color: '#EAB308' }}>PDF</div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate" style={{ color: 'var(--text)' }}>{file.name}</p>
                <p className="text-xs font-mono" style={{ color: 'var(--text-3)' }}>{formatBytes(file.size)} · {pageCount} pages</p>
              </div>
              <button onClick={() => { setFile(null); setRawBytes(null); setDone('') }} className="btn-ghost px-3 py-1.5 text-xs">Change</button>
            </div>

            <div className="card-glass rounded-xl p-4 flex flex-col gap-3">
              {mode === 'numbers' && (
                <>
                  <OptionRow label="Template ({n} = page, {total} = total pages)">
                    <input value={numTemplate} onChange={e => setNumTemplate(e.target.value)} className="w-full px-3 py-1.5 rounded-lg text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                  </OptionRow>
                  <div className="grid grid-cols-3 gap-2">
                    <OptionRow label="Start #"><input type="number" value={numStart} onChange={e => setNumStart(Number(e.target.value) || 1)} className="w-full px-2 py-1.5 rounded text-xs font-mono" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                    <OptionRow label="Roman Front Pgs"><input type="number" min={0} value={romanFrontCount} onChange={e => setRomanFrontCount(Number(e.target.value) || 0)} className="w-full px-2 py-1.5 rounded text-xs font-mono" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                    <OptionRow label="Font Size"><input type="number" min={6} max={36} value={fontSize} onChange={e => setFontSize(Number(e.target.value) || 11)} className="w-full px-2 py-1.5 rounded text-xs font-mono" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                  </div>
                  <OptionRow label="Position">
                    <select value={numPos} onChange={e => setNumPos(e.target.value as any)} className="w-full px-2.5 py-1.5 rounded-lg text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }}>
                      {['bottom-center', 'bottom-right', 'bottom-left', 'top-center', 'top-right', 'top-left'].map(p => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </OptionRow>
                </>
              )}

              {mode === 'header' && (
                <>
                  <OptionRow label="Header Text"><input value={headerText} onChange={e => setHeaderText(e.target.value)} placeholder="e.g. Company Confidential" className="w-full px-3 py-1.5 rounded-lg text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                  <OptionRow label="Footer Text"><input value={footerText} onChange={e => setFooterText(e.target.value)} placeholder="e.g. Internal Report" className="w-full px-3 py-1.5 rounded-lg text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-2)' }}>
                      <input type="checkbox" checked={includeDate} onChange={e => setIncludeDate(e.target.checked)} /> Stamp Date:
                    </label>
                    <input type="date" value={dateStr} onChange={e => setDateStr(e.target.value)} className="px-2.5 py-1 rounded text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                  </div>
                </>
              )}

              {mode === 'bates' && (
                <div className="grid grid-cols-3 gap-2">
                  <OptionRow label="Prefix"><input value={batesPrefix} onChange={e => setBatesPrefix(e.target.value)} className="w-full px-2.5 py-1.5 rounded text-xs font-mono" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                  <OptionRow label="Start #"><input type="number" min={1} value={batesStart} onChange={e => setBatesStart(Number(e.target.value) || 1)} className="w-full px-2.5 py-1.5 rounded text-xs font-mono" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                  <OptionRow label="Digits"><input type="number" min={3} max={10} value={batesDigits} onChange={e => setBatesDigits(Number(e.target.value) || 6)} className="w-full px-2.5 py-1.5 rounded text-xs font-mono" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                </div>
              )}

              {mode === 'stamp' && (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {['APPROVED', 'PAID', 'RECEIVED', 'CONFIDENTIAL', 'COPY', 'DRAFT'].map(preset => (
                      <button key={preset} onClick={() => setStampText(preset)} className="px-2.5 py-1 rounded text-xs font-bold"
                        style={{ background: stampText === preset ? 'var(--accent)' : 'var(--bg-2)', color: stampText === preset ? '#fff' : 'var(--text-2)', border: '1px solid var(--border)' }}>
                        {preset}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <OptionRow label="Stamp Text"><input value={stampText} onChange={e => setStampText(e.target.value)} className="w-full px-2.5 py-1.5 rounded text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                    <OptionRow label="Subtitle / Date"><input value={stampSub} onChange={e => setStampSub(e.target.value)} className="w-full px-2.5 py-1.5 rounded text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                    <OptionRow label="Color"><input type="color" value={stampColor} onChange={e => setStampColor(e.target.value)} className="w-full h-8 rounded cursor-pointer" /></OptionRow>
                    <OptionRow label="Pages (all or 1-3, 5)"><input value={stampPages} onChange={e => setStampPages(e.target.value)} className="w-full px-2.5 py-1.5 rounded text-xs font-mono" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                  </div>
                  <OptionRow label={`Tilt Angle: ${stampAngle}°`}><input type="range" min={-45} max={45} value={stampAngle} onChange={e => setStampAngle(Number(e.target.value))} /></OptionRow>
                </>
              )}

              {mode === 'qr' && (
                <>
                  <OptionRow label="QR Link / Payment / Text"><input value={qrData} onChange={e => setQrData(e.target.value)} className="w-full px-3 py-1.5 rounded text-xs font-mono" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                  <div className="grid grid-cols-3 gap-2">
                    <OptionRow label="Caption"><input value={qrLabel} onChange={e => setQrLabel(e.target.value)} className="w-full px-2 py-1.5 rounded text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                    <OptionRow label="Placement">
                      <select value={qrCorner} onChange={e => setQrCorner(e.target.value as any)} className="w-full px-2 py-1.5 rounded text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }}>
                        {['bottom-right', 'bottom-left', 'top-right', 'top-left', 'center'].map(c => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </OptionRow>
                    <OptionRow label="Size (mm)"><input type="number" min={10} max={80} value={qrSizeMm} onChange={e => setQrSizeMm(Number(e.target.value) || 24)} className="w-full px-2 py-1.5 rounded text-xs font-mono" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                  </div>
                  <OptionRow label="Pages (all or 1, 3-5)"><input value={stampPages} onChange={e => setStampPages(e.target.value)} className="w-full px-2.5 py-1.5 rounded text-xs font-mono" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                </>
              )}

              {mode === 'overlay' && (
                <>
                  <FileDropzone accept=".pdf,application/pdf" onFiles={async fs => {
                    const f = fs[0]; if (!f) return
                    setOverlayFile(f); setOverlayBytes(new Uint8Array(await f.arrayBuffer()))
                  }} label={overlayFile ? `Overlay: ${overlayFile.name}` : 'Drop letterhead / overlay PDF (page 1 used)'} />
                  <div className="flex gap-2">
                    <button onClick={() => setOverlayBehind(true)} className="flex-1 py-2 rounded-lg text-xs font-semibold"
                      style={{ background: overlayBehind ? 'var(--accent)' : 'var(--bg-2)', color: overlayBehind ? '#fff' : 'var(--text-2)' }}>Behind (Letterhead)</button>
                    <button onClick={() => setOverlayBehind(false)} className="flex-1 py-2 rounded-lg text-xs font-semibold"
                      style={{ background: !overlayBehind ? 'var(--accent)' : 'var(--bg-2)', color: !overlayBehind ? '#fff' : 'var(--text-2)' }}>In Front (Stamp Overlay)</button>
                  </div>
                </>
              )}

              {mode === 'bgcolor' && (
                <div className="flex items-center gap-3">
                  <OptionRow label="Page Background Tint"><input type="color" value={bgColor} onChange={e => setBgColor(e.target.value)} className="w-24 h-9 rounded cursor-pointer" /></OptionRow>
                  {['#FFFBEB', '#F0F9FF', '#F3F4F6', '#FDF2F8'].map(c => (
                    <button key={c} onClick={() => setBgColor(c)} className="w-7 h-7 rounded-full border" style={{ background: c }} />
                  ))}
                </div>
              )}

              {mode === 'grid' && (
                <>
                  <div className="flex gap-2">
                    <button onClick={() => setGridType('lines')} className="flex-1 py-2 rounded-lg text-xs font-semibold"
                      style={{ background: gridType === 'lines' ? 'var(--accent)' : 'var(--bg-2)', color: gridType === 'lines' ? '#fff' : 'var(--text-2)' }}>Pleading Line Numbers (1–28)</button>
                    <button onClick={() => setGridType('mm-grid')} className="flex-1 py-2 rounded-lg text-xs font-semibold"
                      style={{ background: gridType === 'mm-grid' ? 'var(--accent)' : 'var(--bg-2)', color: gridType === 'mm-grid' ? '#fff' : 'var(--text-2)' }}>Measuring Grid (mm)</button>
                  </div>
                  {gridType === 'mm-grid' && (
                    <OptionRow label={`Grid spacing: ${gridStepMm} mm`}><input type="range" min={5} max={25} step={5} value={gridStepMm} onChange={e => setGridStepMm(Number(e.target.value))} /></OptionRow>
                  )}
                </>
              )}

              {mode === 'cover' && (
                <>
                  <div className="flex gap-2">
                    <button onClick={() => setCoverOrToc('cover')} className="flex-1 py-2 rounded-lg text-xs font-semibold"
                      style={{ background: coverOrToc === 'cover' ? 'var(--accent)' : 'var(--bg-2)', color: coverOrToc === 'cover' ? '#fff' : 'var(--text-2)' }}>Cover Page</button>
                    <button onClick={() => setCoverOrToc('toc')} className="flex-1 py-2 rounded-lg text-xs font-semibold"
                      style={{ background: coverOrToc === 'toc' ? 'var(--accent)' : 'var(--bg-2)', color: coverOrToc === 'toc' ? '#fff' : 'var(--text-2)' }}>Table of Contents</button>
                  </div>
                  {coverOrToc === 'cover' ? (
                    <>
                      <OptionRow label="Title"><input value={coverTitle} onChange={e => setCoverTitle(e.target.value)} className="w-full px-3 py-1.5 rounded text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                      <OptionRow label="Subtitle"><input value={coverSubtitle} onChange={e => setCoverSubtitle(e.target.value)} className="w-full px-3 py-1.5 rounded text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                      <OptionRow label="Author"><input value={coverAuthor} onChange={e => setCoverAuthor(e.target.value)} className="w-full px-3 py-1.5 rounded text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} /></OptionRow>
                    </>
                  ) : (
                    <OptionRow label="Entries (Title | Page per line)">
                      <textarea rows={4} value={tocEntries} onChange={e => setTocEntries(e.target.value)} className="w-full px-3 py-2 rounded text-xs font-mono" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                    </OptionRow>
                  )}
                </>
              )}
            </div>

            {error && <Alert type="error" message={error} onClose={() => setError('')} />}
            {done && <Alert type="success" message={done} />}

            <button onClick={apply} disabled={loading} className="btn-primary px-5 py-2.5 text-sm self-start gap-2">
              {loading ? <Spinner /> : <Stamp size={15} />} Apply & Download PDF
            </button>
          </div>
        )}
      </div>
    </ToolShell>
  )
}
