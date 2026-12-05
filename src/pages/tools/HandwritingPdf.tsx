import { useState, useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { jsPDF } from 'jspdf'
import { PenTool, Download } from 'lucide-react'
import ToolShell from '../../components/layout/ToolShell'
import FileDropzone from '../../components/ui/FileDropzone'
import { Alert, Spinner, SectionLabel, OptionRow } from '../../components/ui/index'
import { extractPdfTextPages } from '../../lib/pdfCore'

type HwMode = 'english' | 'hindi' | 'pdf'
type PaperStyle = 'ruled' | 'plain' | 'grid' | 'exam'

const INK_COLORS = [
  { label: 'Ballpoint Blue', hex: '#1E3A8A' },
  { label: 'Royal Blue', hex: '#1D4ED8' },
  { label: 'Gel Black', hex: '#111827' },
  { label: 'Red Ink', hex: '#B91C1C' },
]

export default function HandwritingPdf() {
  const [params] = useSearchParams()
  const [mode, setMode] = useState<HwMode>((params.get('mode') as HwMode) || 'english')

  const [text, setText] = useState(
    mode === 'hindi'
      ? 'प्रिय मित्र,\nनमस्ते! यह हस्तलेखन उपकरण आपके हिंदी और देवनागरी पाठ को वास्तविक नोटबुक पृष्ठ पर लिखकर पीडीएफ बनाता है।\n\nआप स्याही का रंग, कागज़ का प्रकार और लिखावट का आकार अपनी पसंद से बदल सकते हैं।'
      : 'Dear Reader,\n\nThis tool turns any typed text or PDF into natural handwritten notes on notebook paper — completely offline in your browser.\n\nAdjust ink colour, paper ruling, font size, and subtle pen variation before exporting to PDF.'
  )
  const [paper, setPaper] = useState<PaperStyle>('ruled')
  const [ink, setInk] = useState('#1E3A8A')
  const [fontSize, setFontSize] = useState(22)
  const [lineHeight, setLineHeight] = useState(34)
  const [jitter, setJitter] = useState(true)
  const [fontFamily, setFontFamily] = useState('Segoe Script, Comic Sans MS, cursive')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [previewUrls, setPreviewUrls] = useState<string[]>([])
  const canvasHolderRef = useRef<HTMLCanvasElement[]>([])

  useEffect(() => {
    const m = params.get('mode') as HwMode
    if (m) {
      setMode(m)
      if (m === 'hindi') {
        setFontFamily('"Noto Sans Devanagari", "Mangal", "Kohinoor Devanagari", sans-serif')
        setText('प्रिय मित्र,\nनमस्ते! यह उपकरण आपके हिंदी पाठ को सुंदर नोटबुक पृष्ठ पर हस्तलेखन रूप में लिखता है।\n\nआज का विचार:\nविद्या ददाति विनयं, विनयाद् याति पात्रताम्।')
      }
    }
  }, [params])

  const handlePdfUpload = async (files: File[]) => {
    const f = files[0]; if (!f) return
    setLoading(true); setError('')
    try {
      const bytes = new Uint8Array(await f.arrayBuffer())
      const pages = await extractPdfTextPages(bytes)
      const combined = pages.map(p => p.text).join('\n\n')
      if (!combined.trim()) setError('No selectable text found in PDF (try OCR PDF first).')
      else setText(combined)
    } catch {
      setError('Could not read text from PDF.')
    } finally {
      setLoading(false)
    }
  }

  const renderPages = () => {
    const W = 794 // A4 at 96dpi
    const H = 1123
    const marginLeft = paper === 'ruled' || paper === 'exam' ? 92 : 52
    const marginRight = 44
    const topStart = 96
    const bottomLimit = H - 56
    const maxW = W - marginLeft - marginRight

    const createBlankPage = () => {
      const c = document.createElement('canvas')
      c.width = W; c.height = H
      const ctx = c.getContext('2d')!
      ctx.fillStyle = paper === 'exam' ? '#FFFDF7' : '#FFFFFF'
      ctx.fillRect(0, 0, W, H)

      if (paper === 'ruled' || paper === 'exam') {
        ctx.strokeStyle = '#93C5FD'
        ctx.lineWidth = 1
        for (let y = topStart; y <= bottomLimit; y += lineHeight) {
          ctx.beginPath(); ctx.moveTo(0, y + 6); ctx.lineTo(W, y + 6); ctx.stroke()
        }
        ctx.strokeStyle = '#FCA5A5'
        ctx.lineWidth = 1.5
        ctx.beginPath(); ctx.moveTo(marginLeft - 14, 0); ctx.lineTo(marginLeft - 14, H); ctx.stroke()
        if (paper === 'exam') {
          ctx.beginPath(); ctx.moveTo(marginLeft - 18, 0); ctx.lineTo(marginLeft - 18, H); ctx.stroke()
        }
      } else if (paper === 'grid') {
        ctx.strokeStyle = '#E2E8F0'
        ctx.lineWidth = 0.8
        for (let x = 0; x <= W; x += 24) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke() }
        for (let y = 0; y <= H; y += 24) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke() }
      }
      return { c, ctx }
    }

    const pages: HTMLCanvasElement[] = []
    let cur = createBlankPage()
    pages.push(cur.c)
    let y = topStart

    const setCtxFont = (ctx: CanvasRenderingContext2D) => {
      ctx.font = `${fontSize}px ${fontFamily}`
      ctx.fillStyle = ink
    }
    setCtxFont(cur.ctx)

    // Deterministic pseudo-random jitter per index so preview doesn't flicker wildly
    const rand = (seed: number) => {
      const x = Math.sin(seed * 12.9898) * 43758.5453
      return x - Math.floor(x)
    }

    const paragraphs = text.split('\n')
    let seed = 1
    for (const para of paragraphs) {
      const words = para.split(/\s+/).filter(Boolean)
      if (words.length === 0) {
        y += lineHeight
        if (y > bottomLimit) { cur = createBlankPage(); pages.push(cur.c); setCtxFont(cur.ctx); y = topStart }
        continue
      }
      let line = ''
      const flushLine = (ln: string) => {
        if (!ln) return
        if (jitter) {
          let cx = marginLeft
          const tokens = ln.split(' ')
          for (const tok of tokens) {
            const dy = (rand(seed++) - 0.5) * 2.2
            const rot = (rand(seed++) - 0.5) * 0.025
            cur.ctx.save()
            cur.ctx.translate(cx, y + dy)
            cur.ctx.rotate(rot)
            cur.ctx.fillText(tok, 0, 0)
            cur.ctx.restore()
            cx += cur.ctx.measureText(tok + ' ').width
          }
        } else {
          cur.ctx.fillText(ln, marginLeft, y)
        }
        y += lineHeight
        if (y > bottomLimit) {
          cur = createBlankPage()
          pages.push(cur.c)
          setCtxFont(cur.ctx)
          y = topStart
        }
      }

      for (const w of words) {
        const test = line ? `${line} ${w}` : w
        if (cur.ctx.measureText(test).width > maxW && line) {
          flushLine(line)
          line = w
        } else {
          line = test
        }
      }
      if (line) flushLine(line)
    }

    canvasHolderRef.current = pages
    setPreviewUrls(pages.map(p => p.toDataURL('image/png')))
  }

  useEffect(() => {
    renderPages()
  }, [text, paper, ink, fontSize, lineHeight, jitter, fontFamily])

  const exportPdf = () => {
    const pages = canvasHolderRef.current
    if (pages.length === 0) return
    const pdf = new jsPDF({ unit: 'pt', format: 'a4' })
    const pw = pdf.internal.pageSize.getWidth()
    const ph = pdf.internal.pageSize.getHeight()
    pages.forEach((canvas, idx) => {
      if (idx > 0) pdf.addPage()
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, pw, ph)
    })
    pdf.save('handwritten_notes.pdf')
  }

  const options = (
    <div className="flex flex-col gap-3">
      <SectionLabel>Mode</SectionLabel>
      {([
        ['english', 'Text to Handwriting'],
        ['hindi', 'Hindi (Devanagari) Handwriting'],
        ['pdf', 'PDF to Handwritten Notes'],
      ] as [HwMode, string][]).map(([m, lbl]) => (
        <button key={m} onClick={() => {
          setMode(m)
          if (m === 'hindi') setFontFamily('"Noto Sans Devanagari", "Mangal", sans-serif')
          else setFontFamily('Segoe Script, Comic Sans MS, cursive')
        }} className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold"
          style={{
            background: mode === m ? 'var(--accent-dim)' : 'var(--bg-card)',
            color: mode === m ? 'var(--accent)' : 'var(--text-2)',
            border: mode === m ? '1.5px solid var(--accent)' : '1px solid var(--border)',
          }}>
          {lbl}
        </button>
      ))}

      <OptionRow label="Paper Style">
        <div className="grid grid-cols-2 gap-1.5">
          {(['ruled', 'plain', 'grid', 'exam'] as PaperStyle[]).map(p => (
            <button key={p} onClick={() => setPaper(p)} className="py-1.5 rounded-lg text-xs capitalize font-semibold"
              style={{ background: paper === p ? 'var(--accent)' : 'var(--bg-card)', color: paper === p ? '#fff' : 'var(--text-2)', border: '1px solid var(--border)' }}>
              {p}
            </button>
          ))}
        </div>
      </OptionRow>

      <OptionRow label="Ink Colour">
        <div className="flex gap-2">
          {INK_COLORS.map(c => (
            <button key={c.hex} onClick={() => setInk(c.hex)} title={c.label} className="w-7 h-7 rounded-full"
              style={{ background: c.hex, border: ink === c.hex ? '2px solid var(--accent)' : '2px solid transparent' }} />
          ))}
        </div>
      </OptionRow>

      <OptionRow label="Handwriting Style">
        <select value={fontFamily} onChange={e => setFontFamily(e.target.value)} className="w-full px-2.5 py-1.5 rounded text-xs"
          style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}>
          <option value="Segoe Script, Comic Sans MS, cursive">Cursive Script</option>
          <option value="Comic Sans MS, Chalkboard SE, cursive">Neat Print</option>
          <option value="Bradley Hand, Brush Script MT, cursive">Brush Ink</option>
          <option value='"Noto Sans Devanagari", "Mangal", sans-serif'>Hindi / Devanagari</option>
        </select>
      </OptionRow>

      <OptionRow label={`Font Size: ${fontSize}px`}><input type="range" min={14} max={34} value={fontSize} onChange={e => setFontSize(Number(e.target.value))} /></OptionRow>
      <OptionRow label={`Line Gap: ${lineHeight}px`}><input type="range" min={24} max={50} value={lineHeight} onChange={e => setLineHeight(Number(e.target.value))} /></OptionRow>

      <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-2)' }}>
        <input type="checkbox" checked={jitter} onChange={e => setJitter(e.target.checked)} />
        Natural hand-jitter & baseline variation
      </label>
    </div>
  )

  return (
    <ToolShell
      title="Text & PDF to Handwriting"
      subtitle="Convert typed text, Hindi Devanagari, or PDF text into realistic handwritten notebook pages"
      slug="handwriting"
      options={options}
    >
      <div className="flex flex-col gap-4 max-w-4xl">
        {mode === 'pdf' && (
          <FileDropzone accept=".pdf,application/pdf" onFiles={handlePdfUpload} label="Drop a PDF to extract text into handwritten notes" />
        )}
        {loading && <div className="flex items-center gap-2"><Spinner /><span className="text-xs" style={{ color: 'var(--text-2)' }}>Extracting text...</span></div>}
        {error && <Alert type="error" message={error} onClose={() => setError('')} />}

        <textarea
          rows={6}
          value={text}
          onChange={e => setText(e.target.value)}
          placeholder="Type or paste your assignment/notes here..."
          className="w-full rounded-xl p-3 text-sm outline-none"
          style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}
        />

        <div className="flex items-center justify-between">
          <span className="text-xs font-mono" style={{ color: 'var(--text-3)' }}>
            Live Notebook Preview ({previewUrls.length} page{previewUrls.length !== 1 ? 's' : ''})
          </span>
          <button onClick={exportPdf} className="btn-primary px-5 py-2.5 text-sm gap-2">
            <Download size={15} /> <PenTool size={14} /> Download Handwritten PDF
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {previewUrls.map((url, idx) => (
            <div key={idx} className="rounded-xl overflow-hidden shadow-lg" style={{ border: '1px solid var(--border)' }}>
              <img src={url} alt={`Handwritten page ${idx + 1}`} className="w-full block" />
            </div>
          ))}
        </div>
      </div>
    </ToolShell>
  )
}
