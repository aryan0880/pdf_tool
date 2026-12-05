import { useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PDFDocument, PDFName } from 'pdf-lib'
import { Search, Shield, Wrench, GitCompare, Download } from 'lucide-react'
import ToolShell from '../../components/layout/ToolShell'
import FileDropzone from '../../components/ui/FileDropzone'
import { Alert, Spinner, SectionLabel } from '../../components/ui/index'
import { checkFileSize, formatBytes, isPdfPasswordError } from '../../lib/fileGuard'
import { downloadBlob, extractPdfTextPages, getPdfjs, ptToMm, renderPdfPageToCanvas, sha256Hex } from '../../lib/pdfCore'

type InspMode = 'info' | 'sanitize' | 'repair' | 'compare'

interface InspectionReport {
  fileSize: number
  sha256: string
  pageCount: number
  title: string
  author: string
  subject: string
  creator: string
  producer: string
  pageSizes: { page: number; wMm: number; hMm: number; label: string; orientation: string }[]
  uniformSizes: boolean
  fonts: string[]
  hasBookmarks: boolean
  hasAttachments: boolean
  annotCount: number
  linkCount: number
  formFieldCount: number
  textPagesCount: number
  isTagged: boolean
  hasLang: boolean
}

function detectPaperLabel(wMm: number, hMm: number) {
  const min = Math.min(wMm, hMm), max = Math.max(wMm, hMm)
  if (Math.abs(min - 210) < 3 && Math.abs(max - 297) < 3) return 'A4'
  if (Math.abs(min - 215.9) < 3 && Math.abs(max - 279.4) < 3) return 'Letter'
  if (Math.abs(min - 297) < 3 && Math.abs(max - 420) < 3) return 'A3'
  if (Math.abs(min - 148) < 3 && Math.abs(max - 210) < 3) return 'A5'
  if (Math.abs(min - 215.9) < 3 && Math.abs(max - 355.6) < 3) return 'Legal'
  return 'Custom'
}

export default function PdfInspector() {
  const [params] = useSearchParams()
  const [mode, setMode] = useState<InspMode>((params.get('mode') as InspMode) || 'info')

  const [file, setFile] = useState<File | null>(null)
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null)
  const [report, setReport] = useState<InspectionReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  // Sanitize options
  const [stripMetadata, setStripMetadata] = useState(true)
  const [stripAnnotations, setStripAnnotations] = useState(true)
  const [stripLinks, setStripLinks] = useState(true)
  const [stripBookmarks, setStripBookmarks] = useState(false)

  // Compare
  const [fileB, setFileB] = useState<File | null>(null)
  const [bytesB, setBytesB] = useState<Uint8Array | null>(null)
  const [diffResult, setDiffResult] = useState<{
    hashA: string
    hashB: string
    identical: boolean
    added: string[]
    removed: string[]
    pageDiffs: { page: number; same: boolean }[]
  } | null>(null)

  useEffect(() => {
    const m = params.get('mode') as InspMode
    if (m) setMode(m)
  }, [params])

  const inspectFile = async (files: File[]) => {
    const f = files[0]; if (!f) return
    const err = checkFileSize(f); if (err) { setError(err); return }
    setError(''); setDone(''); setLoading(true); setReport(null)
    try {
      const bytes = new Uint8Array(await f.arrayBuffer())
      setFile(f); setRawBytes(bytes)
      const hash = await sha256Hex(bytes)

      if (mode === 'repair') { setLoading(false); return }

      const doc = await PDFDocument.load(bytes.slice(0), { ignoreEncryption: true })
      const pages = doc.getPages()
      const pageSizes = pages.map((p, idx) => {
        const { width, height } = p.getSize()
        const wMm = Math.round(ptToMm(width) * 10) / 10
        const hMm = Math.round(ptToMm(height) * 10) / 10
        return {
          page: idx + 1,
          wMm,
          hMm,
          label: detectPaperLabel(wMm, hMm),
          orientation: width > height ? 'Landscape' : 'Portrait',
        }
      })
      const first = pageSizes[0]
      const uniformSizes = pageSizes.every(ps => Math.abs(ps.wMm - first.wMm) < 2 && Math.abs(ps.hMm - first.hMm) < 2)

      let formFieldCount = 0
      try { formFieldCount = doc.getForm().getFields().length } catch {}

      const isTagged = !!doc.catalog.get(PDFName.of('StructTreeRoot'))
      const hasLang = !!doc.catalog.get(PDFName.of('Lang'))

      let fonts: string[] = []
      let hasBookmarks = false
      let hasAttachments = false
      let annotCount = 0
      let linkCount = 0
      let textPagesCount = 0

      try {
        const pdfjs = await getPdfjs()
        const jsDoc = await pdfjs.getDocument({ data: bytes.slice(0) }).promise
        const outline = await jsDoc.getOutline()
        hasBookmarks = !!(outline && outline.length > 0)
        const att = await jsDoc.getAttachments()
        hasAttachments = !!(att && Object.keys(att).length > 0)

        const fontSet = new Set<string>()
        for (let i = 1; i <= Math.min(jsDoc.numPages, 40); i++) {
          const pg = await jsDoc.getPage(i)
          const tc = await pg.getTextContent()
          if (tc.items.length > 0) textPagesCount++
          if (tc.styles) {
            Object.values(tc.styles).forEach((st: any) => {
              if (st?.fontFamily) fontSet.add(st.fontFamily)
            })
          }
          const annots = await pg.getAnnotations()
          annotCount += annots.length
          linkCount += annots.filter((a: any) => a.subtype === 'Link').length
        }
        fonts = [...fontSet]
      } catch {}

      setReport({
        fileSize: f.size,
        sha256: hash,
        pageCount: pages.length,
        title: doc.getTitle() ?? '',
        author: doc.getAuthor() ?? '',
        subject: doc.getSubject() ?? '',
        creator: doc.getCreator() ?? '',
        producer: doc.getProducer() ?? '',
        pageSizes,
        uniformSizes,
        fonts,
        hasBookmarks,
        hasAttachments,
        annotCount,
        linkCount,
        formFieldCount,
        textPagesCount,
        isTagged,
        hasLang,
      })
    } catch (e) {
      setError(isPdfPasswordError(e) ? 'PDF is encrypted.' : 'Could not inspect PDF (if damaged, try Repair mode).')
    } finally {
      setLoading(false)
    }
  }

  const runSanitize = async () => {
    if (!rawBytes) return
    setLoading(true); setError(''); setDone('')
    try {
      const doc = await PDFDocument.load(rawBytes.slice(0))
      if (stripMetadata) {
        doc.setTitle(''); doc.setAuthor(''); doc.setSubject('')
        doc.setKeywords([]); doc.setCreator(''); doc.setProducer('')
        doc.catalog.delete(PDFName.of('Metadata'))
      }
      if (stripBookmarks) doc.catalog.delete(PDFName.of('Outlines'))
      if (stripAnnotations || stripLinks) {
        for (const page of doc.getPages()) {
          if (stripAnnotations && stripLinks) {
            page.node.delete(PDFName.of('Annots'))
          } else {
            const annots = page.node.lookupMaybe(PDFName.of('Annots'), (await import('pdf-lib')).PDFArray)
            if (annots) {
              for (let i = annots.size() - 1; i >= 0; i--) {
                const aDict = annots.lookupMaybe(i, (await import('pdf-lib')).PDFDict)
                const sub = aDict?.get(PDFName.of('Subtype'))?.toString()
                if (stripLinks && sub === '/Link') annots.remove(i)
                else if (stripAnnotations && sub !== '/Link') annots.remove(i)
              }
            }
          }
        }
      }
      const bytes = await doc.save()
      downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${file!.name.replace(/\.pdf$/i, '')}_sanitized.pdf`)
      setDone('Sanitized PDF and downloaded!')
    } catch (e) {
      setError(`Sanitize failed: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false)
    }
  }

  const runRepair = async () => {
    if (!rawBytes) return
    setLoading(true); setError(''); setDone('')
    try {
      try {
        const doc = await PDFDocument.load(rawBytes.slice(0), { ignoreEncryption: true, updateMetadata: false })
        const rebuilt = await PDFDocument.create()
        const copied = await rebuilt.copyPages(doc, doc.getPageIndices())
        copied.forEach(p => rebuilt.addPage(p))
        const bytes = await rebuilt.save()
        downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${file!.name.replace(/\.pdf$/i, '')}_repaired.pdf`)
        setDone(`Rebuilt clean PDF structure (${copied.length} pages salvaged)!`)
        return
      } catch {
        // Fallback: salvage renderable pages via pdfjs
        const pdfjs = await getPdfjs()
        const jsDoc = await pdfjs.getDocument({ data: rawBytes.slice(0) }).promise
        const out = await PDFDocument.create()
        for (let i = 1; i <= jsDoc.numPages; i++) {
          const canvas = await renderPdfPageToCanvas(jsDoc, i, 1.5)
          const jpgData = canvas.toDataURL('image/jpeg', 0.92).split(',')[1]
          const emb = await out.embedJpg(Uint8Array.from(atob(jpgData), c => c.charCodeAt(0)))
          const pg = out.addPage([canvas.width / 1.5, canvas.height / 1.5])
          pg.drawImage(emb, { x: 0, y: 0, width: pg.getWidth(), height: pg.getHeight() })
        }
        const bytes = await out.save()
        downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${file!.name.replace(/\.pdf$/i, '')}_salvaged.pdf`)
        setDone(`Salvaged ${jsDoc.numPages} page(s) via fallback renderer!`)
      }
    } catch (e) {
      setError(`Could not repair this PDF: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false)
    }
  }

  const runCompare = async () => {
    if (!rawBytes || !bytesB) { setError('Upload both PDF A and PDF B to compare.'); return }
    setLoading(true); setError(''); setDiffResult(null)
    try {
      const [hashA, hashB, pagesA, pagesB] = await Promise.all([
        sha256Hex(rawBytes),
        sha256Hex(bytesB),
        extractPdfTextPages(rawBytes),
        extractPdfTextPages(bytesB),
      ])
      const linesA = new Set(pagesA.flatMap(p => p.lines))
      const linesB = new Set(pagesB.flatMap(p => p.lines))
      const added = [...linesB].filter(l => !linesA.has(l))
      const removed = [...linesA].filter(l => !linesB.has(l))
      const maxP = Math.max(pagesA.length, pagesB.length)
      const pageDiffs = Array.from({ length: maxP }, (_, i) => ({
        page: i + 1,
        same: (pagesA[i]?.text ?? '') === (pagesB[i]?.text ?? ''),
      }))
      setDiffResult({ hashA, hashB, identical: hashA === hashB, added, removed, pageDiffs })
    } catch (e) {
      setError(`Compare failed: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false)
    }
  }

  const options = (
    <div className="flex flex-col gap-2">
      <SectionLabel>Inspector Tool</SectionLabel>
      {([
        ['info', 'PDF Info, Fonts & Accessibility'],
        ['sanitize', 'Privacy Scanner & Sanitize'],
        ['repair', 'Repair Damaged PDF'],
        ['compare', 'Compare & Fingerprint PDFs'],
      ] as [InspMode, string][]).map(([m, lbl]) => (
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
      title="PDF Inspector, Sanitize & Compare"
      subtitle="Inspect fonts, page sizes & accessibility, strip hidden privacy data, repair PDFs, fingerprint & compare"
      slug="pdf-inspector"
      options={options}
    >
      <div className="flex flex-col gap-4 max-w-3xl">
        {!file ? (
          <FileDropzone accept=".pdf,application/pdf" onFiles={inspectFile} label="Drop a PDF to inspect, sanitize, repair or compare" sublabel="Max 50 MB" />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="card-glass rounded-xl p-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg flex items-center justify-center text-xs font-bold shrink-0"
                style={{ background: 'rgba(20,184,166,0.12)', color: '#14B8A6' }}>PDF</div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate" style={{ color: 'var(--text)' }}>{file.name}</p>
                <p className="text-xs font-mono" style={{ color: 'var(--text-3)' }}>{formatBytes(file.size)}</p>
              </div>
              <button onClick={() => { setFile(null); setRawBytes(null); setReport(null); setDiffResult(null); setDone('') }} className="btn-ghost px-3 py-1.5 text-xs">Change</button>
            </div>

            {loading && <div className="flex items-center gap-2"><Spinner /><span className="text-xs" style={{ color: 'var(--text-2)' }}>Analyzing PDF...</span></div>}

            {mode === 'info' && report && (
              <div className="flex flex-col gap-4">
                <div className="card-glass rounded-xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                  <div><p className="text-xs" style={{ color: 'var(--text-3)' }}>Pages</p><p className="text-lg font-bold font-mono" style={{ color: 'var(--text)' }}>{report.pageCount}</p></div>
                  <div><p className="text-xs" style={{ color: 'var(--text-3)' }}>Size</p><p className="text-lg font-bold font-mono" style={{ color: 'var(--text)' }}>{formatBytes(report.fileSize)}</p></div>
                  <div><p className="text-xs" style={{ color: 'var(--text-3)' }}>Annotations</p><p className="text-lg font-bold font-mono" style={{ color: 'var(--text)' }}>{report.annotCount}</p></div>
                  <div><p className="text-xs" style={{ color: 'var(--text-3)' }}>Form Fields</p><p className="text-lg font-bold font-mono" style={{ color: 'var(--text)' }}>{report.formFieldCount}</p></div>
                </div>

                <div className="card-glass rounded-xl p-4 flex flex-col gap-2 text-xs">
                  <p className="font-bold uppercase tracking-widest" style={{ color: 'var(--text-3)' }}>Document Properties & SHA-256</p>
                  <p style={{ color: 'var(--text-2)' }}><strong>Title:</strong> {report.title || '—'}</p>
                  <p style={{ color: 'var(--text-2)' }}><strong>Author:</strong> {report.author || '—'}</p>
                  <p style={{ color: 'var(--text-2)' }}><strong>Creator / Producer:</strong> {[report.creator, report.producer].filter(Boolean).join(' / ') || '—'}</p>
                  <p className="font-mono break-all" style={{ color: 'var(--text-3)' }}><strong>SHA-256:</strong> {report.sha256}</p>
                </div>

                <div className="card-glass rounded-xl p-4 flex flex-col gap-2 text-xs">
                  <p className="font-bold uppercase tracking-widest" style={{ color: 'var(--text-3)' }}>Accessibility & Privacy Checklist</p>
                  {[
                    ['Selectable text layer', report.textPagesCount > 0],
                    ['Document Title set', !!report.title],
                    ['Language (/Lang) tag set', report.hasLang],
                    ['Tagged structure (/StructTreeRoot)', report.isTagged],
                    ['Outline bookmarks present', report.hasBookmarks],
                    ['Uniform page sizes', report.uniformSizes],
                  ].map(([lbl, ok]) => (
                    <div key={lbl as string} className="flex items-center justify-between py-1" style={{ borderBottom: '1px solid var(--border)' }}>
                      <span style={{ color: 'var(--text-2)' }}>{lbl as string}</span>
                      <span className="font-bold" style={{ color: ok ? '#10B981' : '#F59E0B' }}>{ok ? '✓ Pass' : '○ Missing'}</span>
                    </div>
                  ))}
                </div>

                <div className="card-glass rounded-xl p-4 flex flex-col gap-2 text-xs">
                  <p className="font-bold uppercase tracking-widest" style={{ color: 'var(--text-3)' }}>Page Sizes ({report.uniformSizes ? 'Uniform' : 'Mixed'}) & Fonts ({report.fonts.length})</p>
                  <p className="font-mono" style={{ color: 'var(--text-2)' }}>
                    Page 1: {report.pageSizes[0]?.wMm} × {report.pageSizes[0]?.hMm} mm ({report.pageSizes[0]?.label}, {report.pageSizes[0]?.orientation})
                  </p>
                  {report.fonts.length > 0 && (
                    <p style={{ color: 'var(--text-2)' }}><strong>Fonts:</strong> {report.fonts.join(', ')}</p>
                  )}
                </div>
              </div>
            )}

            {mode === 'sanitize' && (
              <div className="card-glass rounded-xl p-4 flex flex-col gap-3">
                {report && (
                  <div className="text-xs p-3 rounded-lg" style={{ background: 'var(--bg-2)', color: 'var(--text-2)' }}>
                    <strong>Privacy Scan:</strong> Author={report.author || 'none'}, Links={report.linkCount}, Annotations={report.annotCount}, Attachments={report.hasAttachments ? 'Yes' : 'No'}, Bookmarks={report.hasBookmarks ? 'Yes' : 'No'}
                  </div>
                )}
                {[
                  ['Strip Document Metadata (Title, Author, Creator, XMP)', stripMetadata, setStripMetadata],
                  ['Strip Comments & Markup Annotations', stripAnnotations, setStripAnnotations],
                  ['Strip Clickable Hyperlinks (/Link)', stripLinks, setStripLinks],
                  ['Strip Outline Bookmarks', stripBookmarks, setStripBookmarks],
                ].map(([lbl, val, setter]) => (
                  <label key={lbl as string} className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-2)' }}>
                    <input type="checkbox" checked={val as boolean} onChange={e => (setter as (b: boolean) => void)(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
                    {lbl as string}
                  </label>
                ))}
                <button onClick={runSanitize} disabled={loading} className="btn-primary px-5 py-2.5 text-sm self-start gap-2">
                  <Shield size={15} /> Sanitize & Download
                </button>
              </div>
            )}

            {mode === 'repair' && (
              <div className="card-glass rounded-xl p-4 flex flex-col gap-3">
                <p className="text-xs" style={{ color: 'var(--text-2)' }}>
                  Rebuilds the cross-reference table and object streams cleanly, or salvages pages via fallback rendering if the structure is severely damaged.
                </p>
                <button onClick={runRepair} disabled={loading} className="btn-primary px-5 py-2.5 text-sm self-start gap-2">
                  <Wrench size={15} /> Repair & Download PDF
                </button>
              </div>
            )}

            {mode === 'compare' && (
              <div className="card-glass rounded-xl p-4 flex flex-col gap-3">
                <p className="text-xs font-bold" style={{ color: 'var(--text)' }}>Compare With Second PDF</p>
                <FileDropzone accept=".pdf,application/pdf" onFiles={async fs => {
                  const f = fs[0]; if (!f) return
                  setFileB(f); setBytesB(new Uint8Array(await f.arrayBuffer()))
                }} label={fileB ? `PDF B: ${fileB.name}` : 'Drop second PDF to compare'} />
                <button onClick={runCompare} disabled={loading || !bytesB} className="btn-primary px-5 py-2.5 text-sm self-start gap-2">
                  <GitCompare size={15} /> Compare & Fingerprint
                </button>
                {diffResult && (
                  <div className="flex flex-col gap-2 text-xs mt-2">
                    <p className="font-mono" style={{ color: diffResult.identical ? '#10B981' : '#F59E0B' }}>
                      {diffResult.identical ? '✓ Files are byte-for-byte identical!' : `Files differ (+${diffResult.added.length} added lines, -${diffResult.removed.length} removed lines)`}
                    </p>
                    <p className="font-mono break-all" style={{ color: 'var(--text-3)' }}>SHA-256 A: {diffResult.hashA}</p>
                    <p className="font-mono break-all" style={{ color: 'var(--text-3)' }}>SHA-256 B: {diffResult.hashB}</p>
                    <div className="flex flex-wrap gap-1">
                      {diffResult.pageDiffs.map(pd => (
                        <span key={pd.page} className="px-2 py-0.5 rounded font-mono"
                          style={{ background: pd.same ? 'rgba(16,185,129,0.15)' : 'rgba(239,68,68,0.15)', color: pd.same ? '#10B981' : '#EF4444' }}>
                          p.{pd.page}: {pd.same ? 'match' : 'changed'}
                        </span>
                      ))}
                    </div>
                    {(diffResult.added.length > 0 || diffResult.removed.length > 0) && (
                      <div className="max-h-60 overflow-y-auto p-3 rounded-lg font-mono" style={{ background: 'var(--bg-2)' }}>
                        {diffResult.removed.slice(0, 40).map((l, i) => <div key={`r-${i}`} style={{ color: '#EF4444' }}>- {l}</div>)}
                        {diffResult.added.slice(0, 40).map((l, i) => <div key={`a-${i}`} style={{ color: '#10B981' }}>+ {l}</div>)}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {error && <Alert type="error" message={error} onClose={() => setError('')} />}
            {done && <Alert type="success" message={done} />}
          </div>
        )}
      </div>
    </ToolShell>
  )
}
