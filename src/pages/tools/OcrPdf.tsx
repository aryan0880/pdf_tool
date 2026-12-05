import { useState } from 'react'
import { ScanText, Download } from 'lucide-react'
import { createWorker } from 'tesseract.js'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import ToolShell from '../../components/layout/ToolShell'
import FileDropzone from '../../components/ui/FileDropzone'
import { Alert, Spinner, SectionLabel, OptionRow } from '../../components/ui/index'
import { checkFileSize, formatBytes } from '../../lib/fileGuard'
import { downloadBlob, downloadText, getPdfjs, renderPdfPageToCanvas } from '../../lib/pdfCore'

const LANGS = [
  { code: 'eng', label: 'English' },
  { code: 'hin', label: 'Hindi (हिन्दी)' },
  { code: 'eng+hin', label: 'English + Hindi' },
  { code: 'spa', label: 'Spanish' },
  { code: 'fra', label: 'French' },
  { code: 'deu', label: 'German' },
]

function sanitizeWinAnsi(s: string) {
  return s.replace(/[^\x20-\x7E]/g, ' ')
}

export default function OcrPdf() {
  const [files, setFiles] = useState<File[]>([])
  const [lang, setLang] = useState('eng')
  const [makeSearchablePdf, setMakeSearchablePdf] = useState(true)
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState({ page: 0, total: 0 })
  const [error, setError] = useState('')
  const [extractedText, setExtractedText] = useState('')
  const [searchableBlob, setSearchableBlob] = useState<Blob | null>(null)

  const handleFiles = (incoming: File[]) => {
    for (const f of incoming) {
      const err = checkFileSize(f)
      if (err) { setError(err); return }
    }
    setFiles(incoming)
    setExtractedText('')
    setSearchableBlob(null)
    setError('')
  }

  const runOcr = async () => {
    if (files.length === 0) return
    setLoading(true); setError(''); setExtractedText(''); setSearchableBlob(null)
    try {
      const first = files[0]
      const isPdf = first.type === 'application/pdf' || first.name.toLowerCase().endsWith('.pdf')
      const worker = await createWorker(lang)
      let fullText = ''

      const outPdf = makeSearchablePdf ? await PDFDocument.create() : null
      const font = outPdf ? await outPdf.embedFont(StandardFonts.Helvetica) : null

      if (isPdf) {
        const bytes = new Uint8Array(await first.arrayBuffer())
        const pdfjs = await getPdfjs()
        const pdf = await pdfjs.getDocument({ data: bytes.slice(0) }).promise
        const srcDoc = outPdf ? await PDFDocument.load(bytes.slice(0)) : null
        setProgress({ page: 0, total: pdf.numPages })

        for (let i = 1; i <= pdf.numPages; i++) {
          const canvas = await renderPdfPageToCanvas(pdf, i, 2)
          const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true })
          fullText += `--- Page ${i} ---\n${data.text.trim()}\n\n`

          if (outPdf && srcDoc && font) {
            const [copied] = await outPdf.copyPages(srcDoc, [i - 1])
            outPdf.addPage(copied)
            const { width: pw, height: ph } = copied.getSize()
            const sx = pw / canvas.width
            const sy = ph / canvas.height
            const blocks = (data as any).blocks ?? []
            for (const block of blocks) {
              for (const para of block.paragraphs ?? []) {
                for (const line of para.lines ?? []) {
                  for (const word of line.words ?? []) {
                    const txt = sanitizeWinAnsi(word.text || '').trim()
                    if (!txt) continue
                    const x = word.bbox.x0 * sx
                    const h = Math.max(6, (word.bbox.y1 - word.bbox.y0) * sy)
                    const y = ph - word.bbox.y1 * sy
                    copied.drawText(txt, {
                      x,
                      y,
                      size: Math.min(36, Math.max(6, h * 0.85)),
                      font,
                      color: rgb(0, 0, 0),
                      opacity: 0,
                    })
                  }
                }
              }
            }
          }

          setProgress({ page: i, total: pdf.numPages })
        }
      } else {
        // Image(s) -> OCR + Searchable PDF
        setProgress({ page: 0, total: files.length })
        for (let i = 0; i < files.length; i++) {
          const f = files[i]
          const img = await new Promise<HTMLImageElement>((res, rej) => {
            const el = new Image()
            el.onload = () => res(el)
            el.onerror = rej
            el.src = URL.createObjectURL(f)
          })
          const canvas = document.createElement('canvas')
          canvas.width = img.naturalWidth
          canvas.height = img.naturalHeight
          const ctx = canvas.getContext('2d')!
          ctx.drawImage(img, 0, 0)
          const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true })
          fullText += `--- Image ${i + 1}: ${f.name} ---\n${data.text.trim()}\n\n`

          if (outPdf && font) {
            const jpgData = canvas.toDataURL('image/jpeg', 0.92)
            const jpgBytes = Uint8Array.from(atob(jpgData.split(',')[1]), c => c.charCodeAt(0))
            const emb = await outPdf.embedJpg(jpgBytes)
            const page = outPdf.addPage([canvas.width, canvas.height])
            page.drawImage(emb, { x: 0, y: 0, width: canvas.width, height: canvas.height })
            const blocks = (data as any).blocks ?? []
            for (const block of blocks) {
              for (const para of block.paragraphs ?? []) {
                for (const line of para.lines ?? []) {
                  for (const word of line.words ?? []) {
                    const txt = sanitizeWinAnsi(word.text || '').trim()
                    if (!txt) continue
                    const x = word.bbox.x0
                    const h = Math.max(8, word.bbox.y1 - word.bbox.y0)
                    const y = canvas.height - word.bbox.y1
                    page.drawText(txt, {
                      x,
                      y,
                      size: Math.min(48, Math.max(8, h * 0.85)),
                      font,
                      color: rgb(0, 0, 0),
                      opacity: 0,
                    })
                  }
                }
              }
            }
          }

          setProgress({ page: i + 1, total: files.length })
        }
      }

      await worker.terminate()
      setExtractedText(fullText.trim())

      if (outPdf) {
        const pdfBytes = await outPdf.save()
        setSearchableBlob(new Blob([pdfBytes as any], { type: 'application/pdf' }))
      }
    } catch (e) {
      setError(`OCR failed: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false)
    }
  }

  const options = (
    <div className="flex flex-col gap-3">
      <SectionLabel>Language</SectionLabel>
      <OptionRow label="OCR Recognition Language">
        <select
          value={lang}
          onChange={e => setLang(e.target.value)}
          className="w-full px-3 py-2 rounded-lg text-xs outline-none"
          style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}
        >
          {LANGS.map(l => <option key={l.code} value={l.code}>{l.label}</option>)}
        </select>
      </OptionRow>
      <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-2)' }}>
        <input
          type="checkbox"
          checked={makeSearchablePdf}
          onChange={e => setMakeSearchablePdf(e.target.checked)}
          style={{ accentColor: 'var(--accent)' }}
        />
        Also build Searchable PDF (invisible text layer)
      </label>
    </div>
  )

  return (
    <ToolShell
      title="OCR PDF & Searchable PDF"
      subtitle="Extract text from scanned PDFs or images, or generate a Searchable PDF"
      slug="ocr-pdf"
      options={options}
    >
      <div className="flex flex-col gap-4 max-w-2xl">
        {files.length === 0 ? (
          <FileDropzone
            accept=".pdf,application/pdf,image/*"
            multiple
            onFiles={handleFiles}
            label="Drop a scanned PDF or page images"
            sublabel="Supports PDF, JPG, PNG, WEBP · Runs offline via Tesseract.js"
          />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="card-glass rounded-xl p-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg flex items-center justify-center text-xs font-bold shrink-0"
                style={{ background: 'rgba(139,92,246,0.12)', color: '#8B5CF6' }}>OCR</div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate" style={{ color: 'var(--text)', fontFamily: 'Dosis, sans-serif' }}>
                  {files.length === 1 ? files[0].name : `${files.length} image files`}
                </p>
                <p className="text-xs font-mono mt-0.5" style={{ color: 'var(--text-3)' }}>
                  {formatBytes(files.reduce((s, f) => s + f.size, 0))}
                </p>
              </div>
              <button onClick={() => { setFiles([]); setExtractedText(''); setSearchableBlob(null) }} className="btn-ghost px-3 py-1.5 text-xs">Change</button>
            </div>

            {loading && (
              <div className="card-glass rounded-xl p-4 flex flex-col gap-2">
                <div className="flex items-center gap-3">
                  <Spinner />
                  <span className="text-sm" style={{ color: 'var(--text-2)' }}>
                    Recognizing page {progress.page} of {progress.total}...
                  </span>
                </div>
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${progress.total ? (progress.page / progress.total) * 100 : 0}%` }} />
                </div>
              </div>
            )}

            {extractedText && !loading && (
              <textarea
                readOnly
                value={extractedText}
                rows={10}
                className="w-full rounded-xl p-3 text-xs font-mono outline-none resize-y"
                style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}
              />
            )}

            {error && <Alert type="error" message={error} onClose={() => setError('')} />}

            <div className="flex gap-3 flex-wrap">
              <button onClick={runOcr} disabled={loading} className="btn-primary flex items-center gap-2 px-5 py-2.5 text-sm">
                {loading ? <><Spinner /> Running OCR...</> : <><ScanText size={15} /> Run OCR</>}
              </button>
              {extractedText && !loading && (
                <button
                  onClick={() => downloadText(extractedText, `${files[0].name.replace(/\.[^.]+$/, '')}_ocr.txt`)}
                  className="btn-ghost flex items-center gap-2 px-4 py-2.5 text-sm"
                >
                  <Download size={15} /> Download .txt
                </button>
              )}
              {searchableBlob && !loading && (
                <button
                  onClick={() => downloadBlob(searchableBlob, `${files[0].name.replace(/\.[^.]+$/, '')}_searchable.pdf`)}
                  className="btn-ghost flex items-center gap-2 px-4 py-2.5 text-sm"
                >
                  <Download size={15} /> Download Searchable PDF
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </ToolShell>
  )
}
