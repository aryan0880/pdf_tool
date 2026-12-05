import { useState } from 'react'
import { PDFDocument } from 'pdf-lib'
import JSZip from 'jszip'
import { Scissors, Download, Bookmark } from 'lucide-react'
import ToolShell from '../../components/layout/ToolShell'
import FileDropzone from '../../components/ui/FileDropzone'
import { Alert, Spinner, SectionLabel, OptionRow } from '../../components/ui/index'
import { checkFileSize, formatBytes, isPdfPasswordError } from '../../lib/fileGuard'
import { downloadBlob, getPdfjs, parsePageRanges } from '../../lib/pdfCore'

type SplitMode = 'ranges' | 'every' | 'odd-even' | 'chapters'

interface ChapterInfo {
  title: string
  startPage: number // 1-based
}

interface PlannedPart {
  filename: string
  pages: number[] // 1-based
}

function sanitizeFilename(s: string) {
  return s.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || 'chapter'
}

export default function SplitPdf() {
  const [file, setFile] = useState<File | null>(null)
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null)
  const [pageCount, setPageCount] = useState(0)
  const [chapters, setChapters] = useState<ChapterInfo[]>([])
  const [mode, setMode] = useState<SplitMode>('ranges')
  const [rangesInput, setRangesInput] = useState('1-2, 3-4')
  const [chunkSize, setChunkSize] = useState(1)
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  const handleFile = async (files: File[]) => {
    const f = files[0]
    if (!f) return
    const err = checkFileSize(f)
    if (err) { setError(err); return }
    setError(''); setDone(''); setChapters([]); setLoading(true)
    try {
      const bytes = new Uint8Array(await f.arrayBuffer())
      const pdfDoc = await PDFDocument.load(bytes.slice(0))
      const count = pdfDoc.getPageCount()
      setFile(f); setRawBytes(bytes); setPageCount(count)
      if (count >= 2) {
        const mid = Math.ceil(count / 2)
        setRangesInput(`1-${mid}${mid < count ? `, ${mid + 1}-${count}` : ''}`)
      } else {
        setRangesInput('1')
      }

      // Inspect bookmarks/outline via pdfjs-dist for chapter splitting
      try {
        const pdfjs = await getPdfjs()
        const jsDoc = await pdfjs.getDocument({ data: bytes.slice(0) }).promise
        const outline = await jsDoc.getOutline()
        if (outline && outline.length > 0) {
          const found: ChapterInfo[] = []
          for (const item of outline) {
            let pageIdx = -1
            if (typeof item.dest === 'string') {
              const dest = await jsDoc.getDestination(item.dest)
              if (dest && dest[0]) pageIdx = await jsDoc.getPageIndex(dest[0])
            } else if (Array.isArray(item.dest) && item.dest[0]) {
              pageIdx = await jsDoc.getPageIndex(item.dest[0])
            }
            if (pageIdx >= 0) {
              found.push({ title: item.title || `Chapter ${found.length + 1}`, startPage: pageIdx + 1 })
            }
          }
          found.sort((a, b) => a.startPage - b.startPage)
          // Deduplicate same startPage
          const unique = found.filter((c, idx) => idx === 0 || c.startPage > found[idx - 1].startPage)
          setChapters(unique)
        }
      } catch {
        // Ignore outline read errors
      }
    } catch (e) {
      setError(isPdfPasswordError(e) ? 'PDF is password-protected.' : 'Could not read PDF file.')
    } finally {
      setLoading(false)
    }
  }

  const computePlan = (): PlannedPart[] => {
    if (pageCount === 0) return []
    const base = (file?.name ?? 'document').replace(/\.pdf$/i, '')

    if (mode === 'ranges') {
      const groups = rangesInput.split(';').length > 1
        ? rangesInput.split(';')
        : rangesInput.split(',')
      const parts: PlannedPart[] = []
      groups.forEach((grp, idx) => {
        const pages = parsePageRanges(grp, pageCount)
        if (pages.length > 0) {
          parts.push({ filename: `${base}_part_${idx + 1}.pdf`, pages })
        }
      })
      return parts
    }

    if (mode === 'every') {
      const step = Math.max(1, chunkSize)
      const parts: PlannedPart[] = []
      for (let i = 1; i <= pageCount; i += step) {
        const pages: number[] = []
        for (let p = i; p < i + step && p <= pageCount; p++) pages.push(p)
        parts.push({
          filename: step === 1
            ? `${base}_page_${String(i).padStart(3, '0')}.pdf`
            : `${base}_pages_${i}-${pages[pages.length - 1]}.pdf`,
          pages,
        })
      }
      return parts
    }

    if (mode === 'odd-even') {
      const odd = Array.from({ length: pageCount }, (_, i) => i + 1).filter(n => n % 2 === 1)
      const even = Array.from({ length: pageCount }, (_, i) => i + 1).filter(n => n % 2 === 0)
      const parts: PlannedPart[] = []
      if (odd.length) parts.push({ filename: `${base}_odd_pages.pdf`, pages: odd })
      if (even.length) parts.push({ filename: `${base}_even_pages.pdf`, pages: even })
      return parts
    }

    // chapters
    if (chapters.length === 0) return []
    const parts: PlannedPart[] = []
    if (chapters[0].startPage > 1) {
      const frontPages = Array.from({ length: chapters[0].startPage - 1 }, (_, i) => i + 1)
      parts.push({ filename: `00_front_matter.pdf`, pages: frontPages })
    }
    chapters.forEach((ch, idx) => {
      const nextStart = idx + 1 < chapters.length ? chapters[idx + 1].startPage : pageCount + 1
      const pages: number[] = []
      for (let p = ch.startPage; p < nextStart; p++) pages.push(p)
      if (pages.length > 0) {
        parts.push({
          filename: `${String(idx + 1).padStart(2, '0')}_${sanitizeFilename(ch.title)}.pdf`,
          pages,
        })
      }
    })
    return parts
  }

  const plan = computePlan()

  const runSplit = async () => {
    if (!rawBytes || plan.length === 0) {
      setError('No valid split ranges or chapters found.')
      return
    }
    setLoading(true); setError(''); setDone(''); setProgress(0)
    try {
      const srcDoc = await PDFDocument.load(rawBytes.slice(0))
      const base = (file?.name ?? 'document').replace(/\.pdf$/i, '')

      if (plan.length === 1) {
        const out = await PDFDocument.create()
        const copied = await out.copyPages(srcDoc, plan[0].pages.map(p => p - 1))
        copied.forEach(p => out.addPage(p))
        const bytes = await out.save()
        downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), plan[0].filename)
        setDone(`Split complete! Downloaded ${plan[0].filename}.`)
      } else {
        const zip = new JSZip()
        for (let i = 0; i < plan.length; i++) {
          const part = plan[i]
          const out = await PDFDocument.create()
          const copied = await out.copyPages(srcDoc, part.pages.map(p => p - 1))
          copied.forEach(p => out.addPage(p))
          const bytes = await out.save()
          zip.file(part.filename, bytes)
          setProgress(Math.round(((i + 1) / plan.length) * 100))
        }
        const zipBlob = await zip.generateAsync({ type: 'blob' })
        downloadBlob(zipBlob, `${base}_split.zip`)
        setDone(`Split into ${plan.length} PDF files and downloaded as ${base}_split.zip.`)
      }
    } catch (e) {
      setError(`Split failed: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false); setProgress(0)
    }
  }

  const options = (
    <div className="flex flex-col gap-3">
      <SectionLabel>Split Mode</SectionLabel>
      {([
        ['ranges', 'By Page Ranges', 'Comma-separated ranges (e.g. 1-3, 4-8)'],
        ['every', 'Every N Pages', 'Split into fixed-size chunks or single pages'],
        ['odd-even', 'Odd & Even Pages', 'Two PDFs: odd pages and even pages'],
        ['chapters', 'By Chapters (Bookmarks)', 'Cut at top-level PDF bookmarks'],
      ] as [SplitMode, string, string][]).map(([m, label, hint]) => (
        <button
          key={m}
          onClick={() => setMode(m)}
          className="w-full text-left px-3 py-2.5 rounded-xl text-xs transition-all"
          style={{
            fontFamily: 'Dosis, sans-serif',
            fontWeight: 600,
            background: mode === m ? 'var(--accent-dim)' : 'var(--bg-card)',
            color: mode === m ? 'var(--accent)' : 'var(--text-2)',
            border: mode === m ? '1.5px solid var(--accent)' : '1px solid var(--border)',
          }}
        >
          {label}
          <span className="block font-normal mt-0.5" style={{ color: 'var(--text-3)', fontSize: 10 }}>{hint}</span>
        </button>
      ))}

      {mode === 'ranges' && (
        <OptionRow label="Ranges (each comma creates a PDF; use ; to combine groups)">
          <input
            type="text"
            value={rangesInput}
            onChange={e => setRangesInput(e.target.value)}
            placeholder="e.g. 1-3, 4-6, 7"
            className="w-full px-3 py-2 rounded-lg text-xs font-mono outline-none"
            style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}
          />
        </OptionRow>
      )}

      {mode === 'every' && (
        <OptionRow label="Pages per split PDF">
          <div className="flex gap-1.5 mb-2">
            {[1, 2, 5, 10].map(n => (
              <button
                key={n}
                onClick={() => setChunkSize(n)}
                className="flex-1 py-1.5 rounded-lg text-xs font-mono font-semibold"
                style={{
                  background: chunkSize === n ? 'var(--accent)' : 'var(--bg-card)',
                  color: chunkSize === n ? '#fff' : 'var(--text-2)',
                  border: `1px solid ${chunkSize === n ? 'var(--accent)' : 'var(--border)'}`,
                }}
              >
                {n}
              </button>
            ))}
          </div>
          <input
            type="number"
            min={1}
            max={Math.max(1, pageCount)}
            value={chunkSize}
            onChange={e => setChunkSize(Math.max(1, Number(e.target.value) || 1))}
            className="w-full px-3 py-1.5 rounded-lg text-xs font-mono outline-none"
            style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}
          />
        </OptionRow>
      )}
    </div>
  )

  return (
    <ToolShell
      title="Split PDF"
      subtitle="Split by page ranges, fixed page counts, odd/even, or bookmark chapters"
      slug="split"
      options={options}
    >
      <div className="flex flex-col gap-4 max-w-2xl">
        {!file ? (
          <>
            <FileDropzone accept=".pdf,application/pdf" onFiles={handleFile} label="Drop a PDF to split" sublabel="Max 50 MB" />
            {loading && <div className="flex items-center gap-3"><Spinner /><span className="text-sm" style={{ color: 'var(--text-2)' }}>Reading PDF...</span></div>}
          </>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="card-glass rounded-xl p-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg flex items-center justify-center text-xs font-bold shrink-0"
                style={{ background: 'rgba(249,115,22,0.12)', color: '#F97316', fontFamily: 'Dosis, sans-serif' }}>PDF</div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate" style={{ color: 'var(--text)', fontFamily: 'Dosis, sans-serif' }}>{file.name}</p>
                <p className="text-xs font-mono mt-0.5" style={{ color: 'var(--text-3)' }}>
                  {formatBytes(file.size)} · {pageCount} page{pageCount !== 1 ? 's' : ''}
                  {chapters.length > 0 ? ` · ${chapters.length} bookmarks` : ''}
                </p>
              </div>
              <button onClick={() => { setFile(null); setRawBytes(null); setPageCount(0); setChapters([]); setDone('') }}
                className="btn-ghost px-3 py-1.5 text-xs">Change</button>
            </div>

            {mode === 'chapters' && chapters.length === 0 && (
              <Alert type="error" message="This PDF has no top-level bookmarks. Choose Ranges, Every N Pages, or Odd & Even mode, or add bookmarks in Bookmarks Editor." />
            )}

            {mode === 'chapters' && chapters.length > 0 && (
              <div className="card-glass rounded-xl p-4">
                <p className="text-xs font-semibold uppercase tracking-widest mb-2 flex items-center gap-1.5"
                  style={{ color: 'var(--text-3)', fontFamily: 'Dosis, sans-serif' }}>
                  <Bookmark size={12} /> Detected Chapters ({chapters.length})
                </p>
                <div className="flex flex-col gap-1.5 max-h-44 overflow-y-auto">
                  {chapters.map((c, idx) => (
                    <div key={idx} className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg"
                      style={{ background: 'var(--bg-2)', color: 'var(--text)' }}>
                      <span className="truncate">{c.title}</span>
                      <span className="font-mono ml-2 shrink-0" style={{ color: 'var(--text-3)' }}>p.{c.startPage}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {plan.length > 0 && (
              <div className="card-glass rounded-xl p-4">
                <p className="text-xs font-semibold uppercase tracking-widest mb-2"
                  style={{ color: 'var(--text-3)', fontFamily: 'Dosis, sans-serif' }}>
                  Output Preview ({plan.length} {plan.length === 1 ? 'PDF' : 'PDFs in ZIP'})
                </p>
                <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto">
                  {plan.slice(0, 30).map((p, idx) => (
                    <div key={idx} className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg"
                      style={{ background: 'var(--bg-2)' }}>
                      <span className="font-mono truncate" style={{ color: 'var(--text)' }}>{p.filename}</span>
                      <span className="font-mono ml-2 shrink-0" style={{ color: 'var(--text-3)' }}>
                        {p.pages.length} pg{p.pages.length !== 1 ? 's' : ''}
                      </span>
                    </div>
                  ))}
                  {plan.length > 30 && (
                    <p className="text-xs px-2" style={{ color: 'var(--text-3)' }}>+ {plan.length - 30} more files...</p>
                  )}
                </div>
              </div>
            )}

            {loading && (
              <div className="card-glass rounded-xl p-4 flex flex-col gap-2">
                <div className="flex items-center gap-3"><Spinner /><span className="text-sm" style={{ color: 'var(--text-2)' }}>Splitting... {progress}%</span></div>
                <div className="progress-track"><div className="progress-fill" style={{ width: `${progress}%` }} /></div>
              </div>
            )}

            {error && <Alert type="error" message={error} onClose={() => setError('')} />}
            {done && <Alert type="success" message={done} />}

            <button
              onClick={runSplit}
              disabled={loading || plan.length === 0}
              className="btn-primary flex items-center gap-2 px-5 py-2.5 text-sm self-start"
            >
              {loading ? <><Spinner /> Splitting...</> : <><Scissors size={15} /> Split PDF {plan.length > 1 ? `(${plan.length} files ZIP)` : ''}</>}
            </button>
          </div>
        )}
      </div>
    </ToolShell>
  )
}
