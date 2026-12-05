import { useState, useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PDFDocument, PDFName, PDFArray, PDFNumber, PDFString, rgb } from 'pdf-lib'
import { Download, ShieldCheck, Plus, Trash2 } from 'lucide-react'
import ToolShell from '../../components/layout/ToolShell'
import FileDropzone from '../../components/ui/FileDropzone'
import { Alert, Spinner, SectionLabel, OptionRow } from '../../components/ui/index'
import { checkFileSize, formatBytes, isPdfPasswordError } from '../../lib/fileGuard'
import { downloadBlob, getPdfjs, hexToRgb01, renderPdfPageToCanvas } from '../../lib/pdfCore'

type FormsMetaMode = 'forms' | 'make-fillable' | 'flatten' | 'annotations' | 'bookmarks' | 'metadata'

interface FormFieldInfo {
  name: string
  kind: 'text' | 'checkbox' | 'other'
  value: string | boolean
}

interface PlacedField {
  id: string
  name: string
  kind: 'text' | 'checkbox'
  page: number
  xFrac: number
  yFrac: number
  wFrac: number
  hFrac: number
}

interface AnnotItem {
  page: number
  subtype: string
  author: string
  contents: string
}

export default function PdfFormsAndMeta() {
  const [params] = useSearchParams()
  const [mode, setMode] = useState<FormsMetaMode>((params.get('mode') as FormsMetaMode) || 'forms')

  const [file, setFile] = useState<File | null>(null)
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null)
  const [pageCount, setPageCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  // Forms
  const [fields, setFields] = useState<FormFieldInfo[]>([])
  const [flattenOnSave, setFlattenOnSave] = useState(false)

  // Make fillable
  const [previewImg, setPreviewImg] = useState('')
  const [previewPage, setPreviewPage] = useState(1)
  const [placedFields, setPlacedFields] = useState<PlacedField[]>([])
  const [newFieldType, setNewFieldType] = useState<'text' | 'checkbox'>('text')
  const [newFieldName, setNewFieldName] = useState('field_1')
  const previewWrapRef = useRef<HTMLDivElement>(null)

  // Flatten / Non-copyable
  const [rasterizeAll, setRasterizeAll] = useState(true)
  const [rasterDpi, setRasterDpi] = useState(150)

  // Annotations & Highlight words
  const [annots, setAnnots] = useState<AnnotItem[]>([])
  const [highlightQuery, setHighlightQuery] = useState('')
  const [highlightColor, setHighlightColor] = useState('#FDE047')

  // Bookmarks & Page Labels
  const [bookmarksText, setBookmarksText] = useState('')
  const [frontRomanCount, setFrontRomanCount] = useState(0)

  // Metadata
  const [metaTitle, setMetaTitle] = useState('')
  const [metaAuthor, setMetaAuthor] = useState('')
  const [metaSubject, setMetaSubject] = useState('')
  const [metaKeywords, setMetaKeywords] = useState('')
  const [metaCreator, setMetaCreator] = useState('')
  const [metaProducer, setMetaProducer] = useState('')

  useEffect(() => {
    const m = params.get('mode') as FormsMetaMode
    if (m) setMode(m)
  }, [params])

  const loadPreview = async (bytes: Uint8Array, pgNum: number) => {
    const pdfjs = await getPdfjs()
    const jsDoc = await pdfjs.getDocument({ data: bytes.slice(0) }).promise
    const canvas = await renderPdfPageToCanvas(jsDoc, pgNum, 1.3)
    setPreviewImg(canvas.toDataURL('image/jpeg', 0.85))
  }

  const handleFile = async (files: File[]) => {
    const f = files[0]; if (!f) return
    const err = checkFileSize(f); if (err) { setError(err); return }
    setError(''); setDone(''); setLoading(true)
    try {
      const bytes = new Uint8Array(await f.arrayBuffer())
      const doc = await PDFDocument.load(bytes.slice(0))
      setFile(f); setRawBytes(bytes); setPageCount(doc.getPageCount())
      setPlacedFields([]); setPreviewPage(1)

      // Metadata
      setMetaTitle(doc.getTitle() ?? '')
      setMetaAuthor(doc.getAuthor() ?? '')
      setMetaSubject(doc.getSubject() ?? '')
      setMetaKeywords(doc.getKeywords() ?? '')
      setMetaCreator(doc.getCreator() ?? '')
      setMetaProducer(doc.getProducer() ?? '')

      // Form fields
      try {
        const form = doc.getForm()
        const fList: FormFieldInfo[] = form.getFields().map(fld => {
          const ctor = fld.constructor.name
          if (ctor.includes('Text')) {
            return { name: fld.getName(), kind: 'text', value: (fld as any).getText?.() ?? '' }
          }
          if (ctor.includes('CheckBox')) {
            return { name: fld.getName(), kind: 'checkbox', value: !!(fld as any).isChecked?.() }
          }
          return { name: fld.getName(), kind: 'other', value: '' }
        })
        setFields(fList)
      } catch {
        setFields([])
      }

      // Annotations & Bookmarks via pdfjs
      try {
        const pdfjs = await getPdfjs()
        const jsDoc = await pdfjs.getDocument({ data: bytes.slice(0) }).promise
        const foundAnnots: AnnotItem[] = []
        for (let i = 1; i <= Math.min(jsDoc.numPages, 60); i++) {
          const pg = await jsDoc.getPage(i)
          const list = await pg.getAnnotations()
          for (const a of list as any[]) {
            if (a.subtype) {
              foundAnnots.push({
                page: i,
                subtype: a.subtype,
                author: a.titleObj?.str || a.title || '',
                contents: a.contentsObj?.str || a.contents || '',
              })
            }
          }
        }
        setAnnots(foundAnnots)

        const outline = await jsDoc.getOutline()
        if (outline && outline.length > 0) {
          const lines: string[] = []
          for (const item of outline) {
            let pNum = 1
            try {
              if (typeof item.dest === 'string') {
                const d = await jsDoc.getDestination(item.dest)
                if (d?.[0]) pNum = (await jsDoc.getPageIndex(d[0])) + 1
              } else if (Array.isArray(item.dest) && item.dest[0]) {
                pNum = (await jsDoc.getPageIndex(item.dest[0])) + 1
              }
            } catch {}
            lines.push(`${item.title} | ${pNum}`)
          }
          setBookmarksText(lines.join('\n'))
        } else {
          setBookmarksText('')
        }

        const canvas = await renderPdfPageToCanvas(jsDoc, 1, 1.3)
        setPreviewImg(canvas.toDataURL('image/jpeg', 0.85))
      } catch {}
    } catch (e) {
      setError(isPdfPasswordError(e) ? 'PDF is password-protected.' : 'Could not read PDF.')
    } finally {
      setLoading(false)
    }
  }

  const saveForm = async () => {
    if (!rawBytes) return
    setLoading(true); setError(''); setDone('')
    try {
      const doc = await PDFDocument.load(rawBytes.slice(0))
      const form = doc.getForm()
      for (const f of fields) {
        try {
          if (f.kind === 'text') form.getTextField(f.name).setText(String(f.value))
          if (f.kind === 'checkbox') {
            const cb = form.getCheckBox(f.name)
            if (f.value) cb.check()
            else cb.uncheck()
          }
        } catch {}
      }
      if (flattenOnSave) form.flatten()
      const bytes = await doc.save()
      downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${file!.name.replace(/\.pdf$/i, '')}_filled.pdf`)
      setDone('Saved filled PDF form!')
    } catch (e) {
      setError(`Failed: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false)
    }
  }

  const addPlacedField = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!previewWrapRef.current) return
    const rect = previewWrapRef.current.getBoundingClientRect()
    const xFrac = Math.max(0.02, Math.min(0.8, (e.clientX - rect.left) / rect.width))
    const yFrac = Math.max(0.02, Math.min(0.92, (e.clientY - rect.top) / rect.height))
    const name = `${newFieldName.trim() || 'field'}_${placedFields.length + 1}`
    setPlacedFields(prev => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random()}`,
        name,
        kind: newFieldType,
        page: previewPage,
        xFrac,
        yFrac,
        wFrac: newFieldType === 'text' ? 0.28 : 0.04,
        hFrac: newFieldType === 'text' ? 0.045 : 0.035,
      },
    ])
  }

  const saveFillablePdf = async () => {
    if (!rawBytes || placedFields.length === 0) { setError('Click on the page preview to place at least one field.'); return }
    setLoading(true); setError(''); setDone('')
    try {
      const doc = await PDFDocument.load(rawBytes.slice(0))
      const form = doc.getForm()
      const pages = doc.getPages()
      for (const pf of placedFields) {
        const pg = pages[pf.page - 1]; if (!pg) continue
        const { width: pw, height: ph } = pg.getSize()
        const x = pf.xFrac * pw
        const w = pf.wFrac * pw
        const h = pf.hFrac * ph
        const y = ph - pf.yFrac * ph - h
        if (pf.kind === 'text') {
          const tf = form.createTextField(pf.name)
          tf.addToPage(pg, { x, y, width: w, height: h })
        } else {
          const cb = form.createCheckBox(pf.name)
          cb.addToPage(pg, { x, y, width: Math.max(14, w), height: Math.max(14, w) })
        }
      }
      const bytes = await doc.save()
      downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${file!.name.replace(/\.pdf$/i, '')}_fillable.pdf`)
      setDone(`Added ${placedFields.length} interactive form field(s)!`)
    } catch (e) {
      setError(`Failed: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false)
    }
  }

  const runFlattenOrRasterize = async () => {
    if (!rawBytes) return
    setLoading(true); setError(''); setDone('')
    try {
      if (!rasterizeAll) {
        const doc = await PDFDocument.load(rawBytes.slice(0))
        try { doc.getForm().flatten() } catch {}
        const bytes = await doc.save()
        downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${file!.name.replace(/\.pdf$/i, '')}_flattened.pdf`)
        setDone('Flattened form fields!')
      } else {
        const pdfjs = await getPdfjs()
        const jsDoc = await pdfjs.getDocument({ data: rawBytes.slice(0) }).promise
        const out = await PDFDocument.create()
        const scale = rasterDpi / 72
        for (let i = 1; i <= jsDoc.numPages; i++) {
          const canvas = await renderPdfPageToCanvas(jsDoc, i, scale)
          const jpgData = canvas.toDataURL('image/jpeg', 0.92).split(',')[1]
          const emb = await out.embedJpg(Uint8Array.from(atob(jpgData), c => c.charCodeAt(0)))
          const pg = out.addPage([canvas.width / scale, canvas.height / scale])
          pg.drawImage(emb, { x: 0, y: 0, width: pg.getWidth(), height: pg.getHeight() })
        }
        const bytes = await out.save()
        downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${file!.name.replace(/\.pdf$/i, '')}_noncopyable.pdf`)
        setDone('Converted every page into a non-copyable flattened image PDF!')
      }
    } catch (e) {
      setError(`Failed: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false)
    }
  }

  const removeAllAnnots = async () => {
    if (!rawBytes) return
    setLoading(true); setError(''); setDone('')
    try {
      const doc = await PDFDocument.load(rawBytes.slice(0))
      for (const page of doc.getPages()) {
        page.node.delete(PDFName.of('Annots'))
      }
      const bytes = await doc.save()
      downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${file!.name.replace(/\.pdf$/i, '')}_no_annotations.pdf`)
      setDone('Removed all annotations and comments from PDF!')
    } catch (e) {
      setError(String(e))
    } finally {
      setLoading(false)
    }
  }

  const highlightMatchingWords = async () => {
    if (!rawBytes || !highlightQuery.trim()) { setError('Enter words or phrases to highlight (comma-separated).'); return }
    setLoading(true); setError(''); setDone('')
    try {
      const terms = highlightQuery.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
      const pdfjs = await getPdfjs()
      const jsDoc = await pdfjs.getDocument({ data: rawBytes.slice(0) }).promise
      const doc = await PDFDocument.load(rawBytes.slice(0))
      const pages = doc.getPages()
      const { r, g, b } = hexToRgb01(highlightColor)
      let hits = 0

      for (let i = 1; i <= jsDoc.numPages; i++) {
        const jsPage = await jsDoc.getPage(i)
        const tc = await jsPage.getTextContent()
        const pg = pages[i - 1]
        for (const item of tc.items as any[]) {
          const str = (item.str || '').toLowerCase()
          if (!str) continue
          if (terms.some(t => str.includes(t))) {
            const x = item.transform?.[4] ?? 0
            const y = item.transform?.[5] ?? 0
            const w = item.width || 30
            const h = item.height || 11
            pg.drawRectangle({ x, y: y - 2, width: w, height: h + 4, color: rgb(r, g, b), opacity: 0.35 })
            hits++
          }
        }
      }
      const bytes = await doc.save()
      downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${file!.name.replace(/\.pdf$/i, '')}_highlighted.pdf`)
      setDone(`Highlighted ${hits} matching item(s)!`)
    } catch (e) {
      setError(`Highlight failed: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false)
    }
  }

  const saveBookmarksAndLabels = async () => {
    if (!rawBytes) return
    setLoading(true); setError(''); setDone('')
    try {
      const doc = await PDFDocument.load(rawBytes.slice(0))
      // Set PageLabels in Catalog
      const nums = PDFArray.withContext(doc.context)
      if (frontRomanCount > 0) {
        const dRoman = doc.context.obj({ S: PDFName.of('r') })
        nums.push(PDFNumber.of(0))
        nums.push(dRoman)
        if (frontRomanCount < doc.getPageCount()) {
          const dDec = doc.context.obj({ S: PDFName.of('D') })
          nums.push(PDFNumber.of(frontRomanCount))
          nums.push(dDec)
        }
      } else {
        const dDec = doc.context.obj({ S: PDFName.of('D') })
        nums.push(PDFNumber.of(0))
        nums.push(dDec)
      }
      doc.catalog.set(PDFName.of('PageLabels'), doc.context.obj({ Nums: nums }))

      // Write Outline bookmarks if provided
      const lines = bookmarksText.split('\n').map(l => l.trim()).filter(Boolean)
      if (lines.length > 0) {
        const pages = doc.getPages()
        const outlineRef = doc.context.nextRef()
        const itemRefs = lines.map(() => doc.context.nextRef())
        lines.forEach((line, idx) => {
          const [title, pgStr = '1'] = line.split('|').map(s => s.trim())
          const pgIdx = Math.max(0, Math.min(pages.length - 1, (parseInt(pgStr, 10) || 1) - 1))
          const dest = doc.context.obj([pages[pgIdx].ref, PDFName.of('Fit')])
          const dict = doc.context.obj({
            Title: PDFString.of(title),
            Parent: outlineRef,
            Dest: dest,
          })
          if (idx > 0) dict.set(PDFName.of('Prev'), itemRefs[idx - 1])
          if (idx < lines.length - 1) dict.set(PDFName.of('Next'), itemRefs[idx + 1])
          doc.context.assign(itemRefs[idx], dict)
        })
        const outlineDict = doc.context.obj({
          Type: PDFName.of('Outlines'),
          First: itemRefs[0],
          Last: itemRefs[itemRefs.length - 1],
          Count: PDFNumber.of(lines.length),
        })
        doc.context.assign(outlineRef, outlineDict)
        doc.catalog.set(PDFName.of('Outlines'), outlineRef)
      } else {
        doc.catalog.delete(PDFName.of('Outlines'))
      }

      const bytes = await doc.save()
      downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${file!.name.replace(/\.pdf$/i, '')}_bookmarks.pdf`)
      setDone('Updated PDF bookmarks & page labels!')
    } catch (e) {
      setError(`Failed: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false)
    }
  }

  const saveMetadata = async () => {
    if (!rawBytes) return
    setLoading(true); setError(''); setDone('')
    try {
      const doc = await PDFDocument.load(rawBytes.slice(0))
      doc.setTitle(metaTitle)
      doc.setAuthor(metaAuthor)
      doc.setSubject(metaSubject)
      doc.setKeywords(metaKeywords.split(',').map(s => s.trim()).filter(Boolean))
      doc.setCreator(metaCreator)
      doc.setProducer(metaProducer)
      const bytes = await doc.save()
      downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${file!.name.replace(/\.pdf$/i, '')}_properties.pdf`)
      setDone('Saved updated PDF properties!')
    } catch (e) {
      setError(String(e))
    } finally {
      setLoading(false)
    }
  }

  const options = (
    <div className="flex flex-col gap-2">
      <SectionLabel>Tool</SectionLabel>
      {([
        ['forms', 'List & Fill PDF Form'],
        ['make-fillable', 'Make PDF Fillable'],
        ['flatten', 'Flatten / Non-Copyable'],
        ['annotations', 'Annotations & Highlight Words'],
        ['bookmarks', 'Bookmarks & Page Labels'],
        ['metadata', 'Edit PDF Properties'],
      ] as [FormsMetaMode, string][]).map(([m, lbl]) => (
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
      title="PDF Forms, Bookmarks & Metadata"
      subtitle="Fill or create forms, flatten to non-copyable, manage annotations/highlights, bookmarks & properties"
      slug="pdf-forms-meta"
      options={options}
    >
      <div className="flex flex-col gap-4 max-w-3xl">
        {!file ? (
          <FileDropzone accept=".pdf,application/pdf" onFiles={handleFile} label="Drop a PDF file" sublabel="Max 50 MB" />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="card-glass rounded-xl p-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg flex items-center justify-center text-xs font-bold shrink-0"
                style={{ background: 'rgba(245,158,11,0.12)', color: '#F59E0B' }}>PDF</div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate" style={{ color: 'var(--text)' }}>{file.name}</p>
                <p className="text-xs font-mono" style={{ color: 'var(--text-3)' }}>{formatBytes(file.size)} · {pageCount} pages</p>
              </div>
              <button onClick={() => { setFile(null); setRawBytes(null); setDone('') }} className="btn-ghost px-3 py-1.5 text-xs">Change</button>
            </div>

            {mode === 'forms' && (
              <div className="card-glass rounded-xl p-4 flex flex-col gap-3">
                <p className="text-xs font-bold" style={{ color: 'var(--text)' }}>Detected AcroForm Fields ({fields.length})</p>
                {fields.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--text-3)' }}>No fillable AcroForm fields found. Use "Make PDF Fillable" to add interactive fields.</p>
                ) : (
                  <div className="flex flex-col gap-2 max-h-80 overflow-y-auto">
                    {fields.map((f, idx) => (
                      <div key={f.name} className="flex items-center gap-3 p-2 rounded-lg" style={{ background: 'var(--bg-2)' }}>
                        <span className="text-xs font-mono w-40 truncate" style={{ color: 'var(--text-2)' }}>{f.name}</span>
                        {f.kind === 'checkbox' ? (
                          <input type="checkbox" checked={!!f.value} onChange={e => setFields(prev => prev.map((it, i) => i === idx ? { ...it, value: e.target.checked } : it))} />
                        ) : (
                          <input value={String(f.value)} onChange={e => setFields(prev => prev.map((it, i) => i === idx ? { ...it, value: e.target.value } : it))}
                            className="flex-1 px-2.5 py-1 rounded text-xs" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                        )}
                      </div>
                    ))}
                  </div>
                )}
                <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-2)' }}>
                  <input type="checkbox" checked={flattenOnSave} onChange={e => setFlattenOnSave(e.target.checked)} />
                  Flatten fields into static page after filling
                </label>
                <button onClick={saveForm} disabled={loading || fields.length === 0} className="btn-primary px-5 py-2 text-xs self-start gap-2">
                  <Download size={14} /> Save Filled PDF
                </button>
              </div>
            )}

            {mode === 'make-fillable' && (
              <div className="card-glass rounded-xl p-4 flex flex-col gap-3">
                <div className="flex flex-wrap gap-2 items-center">
                  <select value={newFieldType} onChange={e => setNewFieldType(e.target.value as any)} className="px-2.5 py-1.5 rounded text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }}>
                    <option value="text">Text Box</option>
                    <option value="checkbox">Checkbox</option>
                  </select>
                  <input value={newFieldName} onChange={e => setNewFieldName(e.target.value)} placeholder="Field prefix" className="px-2.5 py-1.5 rounded text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                  {pageCount > 1 && (
                    <select value={previewPage} onChange={e => { const p = Number(e.target.value); setPreviewPage(p); if (rawBytes) loadPreview(rawBytes, p) }} className="px-2.5 py-1.5 rounded text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }}>
                      {Array.from({ length: pageCount }, (_, i) => i + 1).map(p => <option key={p} value={p}>Page {p}</option>)}
                    </select>
                  )}
                  <span className="text-xs ml-auto" style={{ color: 'var(--text-3)' }}>Click on page to place field ({placedFields.length} placed)</span>
                </div>
                {previewImg && (
                  <div ref={previewWrapRef} onClick={addPlacedField} className="relative mx-auto cursor-crosshair rounded-lg overflow-hidden" style={{ border: '1px solid var(--border)', maxWidth: 540 }}>
                    <img src={previewImg} alt="PDF preview" className="w-full block" />
                    {placedFields.filter(pf => pf.page === previewPage).map(pf => (
                      <div key={pf.id} onClick={e => e.stopPropagation()} style={{
                        position: 'absolute', left: `${pf.xFrac * 100}%`, top: `${pf.yFrac * 100}%`,
                        width: `${pf.wFrac * 100}%`, height: `${pf.hFrac * 100}%`,
                        background: 'rgba(59,130,246,0.2)', border: '1.5px solid #3B82F6', fontSize: 10, color: '#1d4ed8', padding: 2,
                      }}>
                        {pf.kind === 'checkbox' ? '☑' : pf.name}
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex gap-2">
                  <button onClick={saveFillablePdf} disabled={loading || placedFields.length === 0} className="btn-primary px-4 py-2 text-xs gap-1.5">
                    <Plus size={14} /> Save Fillable PDF
                  </button>
                  {placedFields.length > 0 && <button onClick={() => setPlacedFields([])} className="btn-ghost px-3 py-2 text-xs">Clear Fields</button>}
                </div>
              </div>
            )}

            {mode === 'flatten' && (
              <div className="card-glass rounded-xl p-4 flex flex-col gap-3">
                <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-2)' }}>
                  <input type="checkbox" checked={rasterizeAll} onChange={e => setRasterizeAll(e.target.checked)} />
                  Rasterize every page as an image (makes text non-copyable & bakes all annotations/forms)
                </label>
                {rasterizeAll && (
                  <OptionRow label={`Resolution: ${rasterDpi} DPI`}>
                    <input type="range" min={72} max={300} step={24} value={rasterDpi} onChange={e => setRasterDpi(Number(e.target.value))} />
                  </OptionRow>
                )}
                <button onClick={runFlattenOrRasterize} disabled={loading} className="btn-primary px-5 py-2 text-xs self-start gap-2">
                  <ShieldCheck size={14} /> {rasterizeAll ? 'Make Non-Copyable PDF' : 'Flatten Form Fields'}
                </button>
              </div>
            )}

            {mode === 'annotations' && (
              <div className="flex flex-col gap-4">
                <div className="card-glass rounded-xl p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-bold" style={{ color: 'var(--text)' }}>Annotations & Comments ({annots.length})</p>
                    <button onClick={removeAllAnnots} disabled={loading} className="btn-ghost px-3 py-1.5 text-xs gap-1" style={{ color: '#EF4444' }}>
                      <Trash2 size={13} /> Remove All Annotations
                    </button>
                  </div>
                  {annots.length > 0 ? (
                    <div className="flex flex-col gap-1.5 max-h-44 overflow-y-auto">
                      {annots.map((a, i) => (
                        <div key={i} className="text-xs p-2 rounded-lg flex justify-between gap-2" style={{ background: 'var(--bg-2)' }}>
                          <span style={{ color: 'var(--text)' }}><strong>p.{a.page}</strong> [{a.subtype}] {a.author && `(${a.author})`} — {a.contents || '(no text)'}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs" style={{ color: 'var(--text-3)' }}>No comments or markup annotations found.</p>
                  )}
                </div>

                <div className="card-glass rounded-xl p-4 flex flex-col gap-3">
                  <p className="text-xs font-bold" style={{ color: 'var(--text)' }}>Highlight Words in PDF</p>
                  <div className="flex gap-2">
                    <input value={highlightQuery} onChange={e => setHighlightQuery(e.target.value)} placeholder="Words or phrases (comma-separated)..."
                      className="flex-1 px-3 py-1.5 rounded-lg text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                    <input type="color" value={highlightColor} onChange={e => setHighlightColor(e.target.value)} className="w-10 h-8 rounded cursor-pointer" />
                  </div>
                  <button onClick={highlightMatchingWords} disabled={loading} className="btn-primary px-4 py-2 text-xs self-start">
                    Highlight & Download PDF
                  </button>
                </div>
              </div>
            )}

            {mode === 'bookmarks' && (
              <div className="card-glass rounded-xl p-4 flex flex-col gap-3">
                <OptionRow label="Bookmarks (Title | PageNumber per line)">
                  <textarea rows={6} value={bookmarksText} onChange={e => setBookmarksText(e.target.value)}
                    placeholder={'Cover | 1\nChapter 1 | 2\nConclusion | 8'}
                    className="w-full px-3 py-2 rounded-lg text-xs font-mono" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                </OptionRow>
                <OptionRow label="Front matter pages with Roman numerals (i, ii, iii...)">
                  <input type="number" min={0} max={pageCount} value={frontRomanCount} onChange={e => setFrontRomanCount(Number(e.target.value) || 0)}
                    className="w-28 px-3 py-1.5 rounded-lg text-xs font-mono" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                </OptionRow>
                <button onClick={saveBookmarksAndLabels} disabled={loading} className="btn-primary px-5 py-2 text-xs self-start gap-2">
                  <Download size={14} /> Save Bookmarks & Page Labels
                </button>
              </div>
            )}

            {mode === 'metadata' && (
              <div className="card-glass rounded-xl p-4 flex flex-col gap-2">
                {[
                  ['Title', metaTitle, setMetaTitle],
                  ['Author', metaAuthor, setMetaAuthor],
                  ['Subject', metaSubject, setMetaSubject],
                  ['Keywords (comma-separated)', metaKeywords, setMetaKeywords],
                  ['Creator', metaCreator, setMetaCreator],
                  ['Producer', metaProducer, setMetaProducer],
                ].map(([lbl, val, setter]) => (
                  <OptionRow key={lbl as string} label={lbl as string}>
                    <input value={val as string} onChange={e => (setter as (v: string) => void)(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                  </OptionRow>
                ))}
                <button onClick={saveMetadata} disabled={loading} className="btn-primary px-5 py-2 text-xs self-start mt-2 gap-2">
                  <Download size={14} /> Save Properties
                </button>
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
