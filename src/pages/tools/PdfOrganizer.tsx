import { useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PDFDocument } from 'pdf-lib'
import {
  DndContext, closestCenter, PointerSensor, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, rectSortingStrategy, useSortable, arrayMove } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  Trash2, Copy, ArrowLeftRight, FilePlus2, Download, Sparkles, CheckSquare, Square,
} from 'lucide-react'
import ToolShell from '../../components/layout/ToolShell'
import FileDropzone from '../../components/ui/FileDropzone'
import { Alert, Spinner, SectionLabel, OptionRow } from '../../components/ui/index'
import { checkFileSize, formatBytes, isPdfPasswordError } from '../../lib/fileGuard'
import { PAGE_SIZES, downloadBlob, getPdfjs, renderPdfPageToCanvas } from '../../lib/pdfCore'

type OrgMode = 'organize' | 'delete' | 'extract' | 'reorder' | 'reverse' | 'duplicate' | 'blank' | 'insert-pdf' | 'interleave' | 'remove-blank'

interface PageItem {
  id: string
  srcPageIndex: number // -1 = blank page
  label: string
  thumb: string
  selected: boolean
  isBlankDetected?: boolean
}

function SortablePageCard({
  item, onToggle,
}: {
  item: PageItem
  onToggle: (id: string) => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id })
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.45 : 1,
        border: item.selected ? '2px solid var(--accent)' : '1px solid var(--border)',
        background: 'var(--bg-card)',
      }}
      className="rounded-xl overflow-hidden flex flex-col group relative"
    >
      <div
        {...attributes}
        {...listeners}
        className="cursor-grab active:cursor-grabbing relative bg-white aspect-[3/4] flex items-center justify-center overflow-hidden"
      >
        {item.srcPageIndex === -1 ? (
          <div className="text-xs font-mono text-gray-400">Blank Page</div>
        ) : (
          <img src={item.thumb} alt={item.label} className="w-full h-full object-contain pointer-events-none" />
        )}
        {item.isBlankDetected && (
          <span className="absolute top-1.5 left-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-500 text-black font-bold">
            Blank?
          </span>
        )}
      </div>
      <div className="flex items-center justify-between px-2 py-1.5" style={{ borderTop: '1px solid var(--border)' }}>
        <span className="text-xs font-mono truncate" style={{ color: 'var(--text-2)' }}>{item.label}</span>
        <button
          type="button"
          onClick={() => onToggle(item.id)}
          className="p-0.5 rounded"
          style={{ color: item.selected ? 'var(--accent)' : 'var(--text-3)' }}
          title="Select page"
        >
          {item.selected ? <CheckSquare size={15} /> : <Square size={15} />}
        </button>
      </div>
    </div>
  )
}

export default function PdfOrganizer() {
  const [params] = useSearchParams()
  const initialMode = (params.get('mode') as OrgMode) || 'organize'
  const [mode, setMode] = useState<OrgMode>(initialMode)

  const [file, setFile] = useState<File | null>(null)
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null)
  const [pages, setPages] = useState<PageItem[]>([])
  const [loading, setLoading] = useState(false)
  const [thumbsLoading, setThumbsLoading] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  // Blank PDF maker
  const [blankSize, setBlankSize] = useState<keyof typeof PAGE_SIZES>('A4')
  const [blankOrientation, setBlankOrientation] = useState<'portrait' | 'landscape'>('portrait')
  const [blankCount, setBlankCount] = useState(5)

  // Insert PDF into PDF
  const [insertFile, setInsertFile] = useState<File | null>(null)
  const [insertBytes, setInsertBytes] = useState<Uint8Array | null>(null)
  const [insertAfterPage, setInsertAfterPage] = useState(1)

  // Double-sided scan interleave
  const [oddFile, setOddFile] = useState<File | null>(null)
  const [evenFile, setEvenFile] = useState<File | null>(null)
  const [reverseEven, setReverseEven] = useState(true)

  // Blank page removal threshold
  const [blankThreshold, setBlankThreshold] = useState(99.2)

  useEffect(() => {
    const m = params.get('mode') as OrgMode
    if (m) setMode(m)
  }, [params])

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))

  const loadPdf = async (files: File[]) => {
    const f = files[0]
    if (!f) return
    const err = checkFileSize(f)
    if (err) { setError(err); return }
    setError(''); setDone(''); setThumbsLoading(true)
    try {
      const bytes = new Uint8Array(await f.arrayBuffer())
      await PDFDocument.load(bytes.slice(0))
      const pdfjs = await getPdfjs()
      const jsDoc = await pdfjs.getDocument({ data: bytes.slice(0) }).promise
      const loaded: PageItem[] = []
      const limit = Math.min(jsDoc.numPages, 150)

      for (let i = 1; i <= limit; i++) {
        const canvas = await renderPdfPageToCanvas(jsDoc, i, 0.35)
        const ctx = canvas.getContext('2d')!
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height).data
        let whitePixels = 0
        const total = imgData.length / 4
        for (let p = 0; p < imgData.length; p += 4) {
          if (imgData[p] > 245 && imgData[p + 1] > 245 && imgData[p + 2] > 245) whitePixels++
        }
        const pctWhite = (whitePixels / total) * 100
        loaded.push({
          id: `pg-${i}-${Math.random()}`,
          srcPageIndex: i - 1,
          label: `Page ${i}`,
          thumb: canvas.toDataURL('image/jpeg', 0.7),
          selected: false,
          isBlankDetected: pctWhite >= blankThreshold,
        })
      }
      if (jsDoc.numPages > limit) {
        for (let i = limit + 1; i <= jsDoc.numPages; i++) {
          loaded.push({
            id: `pg-${i}-${Math.random()}`,
            srcPageIndex: i - 1,
            label: `Page ${i}`,
            thumb: '',
            selected: false,
          })
        }
      }
      setFile(f); setRawBytes(bytes); setPages(loaded)
      setInsertAfterPage(Math.max(0, Math.min(1, loaded.length)))
    } catch (e) {
      setError(isPdfPasswordError(e) ? 'PDF is password-protected.' : 'Could not read PDF file.')
    } finally {
      setThumbsLoading(false)
    }
  }

  const toggleSelect = (id: string) => {
    setPages(prev => prev.map(p => p.id === id ? { ...p, selected: !p.selected } : p))
  }

  const selectAll = (val: boolean) => setPages(prev => prev.map(p => ({ ...p, selected: val })))

  const handleDragEnd = (e: DragEndEvent) => {
    const { active, over } = e
    if (over && active.id !== over.id) {
      setPages(prev => {
        const oldIdx = prev.findIndex(p => p.id === active.id)
        const newIdx = prev.findIndex(p => p.id === over.id)
        return arrayMove(prev, oldIdx, newIdx)
      })
    }
  }

  const reverseOrder = () => {
    setPages(prev => [...prev].reverse())
    setDone('Reversed page order in preview. Click Save PDF to download.')
  }

  const deleteSelected = () => {
    const remaining = pages.filter(p => !p.selected)
    if (remaining.length === 0) { setError('Cannot delete all pages.'); return }
    setPages(remaining)
    setDone(`Removed ${pages.length - remaining.length} selected page(s).`)
  }

  const duplicateSelected = () => {
    const next: PageItem[] = []
    let count = 0
    for (const p of pages) {
      next.push(p)
      if (p.selected) {
        count++
        next.push({ ...p, id: `${p.id}-dup-${Math.random()}`, selected: false, label: `${p.label} (copy)` })
      }
    }
    if (count === 0) { setError('Select pages first to duplicate.'); return }
    setPages(next)
    setDone(`Duplicated ${count} page(s).`)
  }

  const insertBlankAt = (where: 'start' | 'end' | 'after-each') => {
    const makeBlank = (): PageItem => ({
      id: `blank-${Date.now()}-${Math.random()}`,
      srcPageIndex: -1,
      label: 'Blank',
      thumb: '',
      selected: false,
    })
    if (where === 'start') setPages(prev => [makeBlank(), ...prev])
    else if (where === 'end') setPages(prev => [...prev, makeBlank()])
    else {
      const next: PageItem[] = []
      for (const p of pages) {
        next.push(p)
        next.push(makeBlank())
      }
      setPages(next)
    }
    setDone('Inserted blank page(s) into preview.')
  }

  const autoRemoveBlank = () => {
    const kept = pages.filter(p => !p.isBlankDetected)
    const removed = pages.length - kept.length
    if (kept.length === 0) { setError('All pages matched blank threshold — lower the threshold or inspect manually.'); return }
    setPages(kept)
    setDone(`Removed ${removed} blank page(s). Click Save PDF to download.`)
  }

  const saveOrganizedPdf = async (onlySelected = false) => {
    if (!rawBytes) return
    const target = onlySelected ? pages.filter(p => p.selected) : pages
    if (target.length === 0) { setError('No pages selected to export.'); return }
    setLoading(true); setError('')
    try {
      const src = await PDFDocument.load(rawBytes.slice(0))
      const out = await PDFDocument.create()
      const refSize = src.getPage(0).getSize()

      for (const item of target) {
        if (item.srcPageIndex === -1) {
          out.addPage([refSize.width, refSize.height])
        } else {
          const [cp] = await out.copyPages(src, [item.srcPageIndex])
          out.addPage(cp)
        }
      }
      const bytes = await out.save()
      const base = (file?.name ?? 'document').replace(/\.pdf$/i, '')
      downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${base}_${onlySelected ? 'extracted' : 'organized'}.pdf`)
      setDone(`Saved ${target.length} page(s)!`)
    } catch (e) {
      setError(`Export failed: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false)
    }
  }

  const createBlankPdf = async () => {
    setLoading(true); setError(''); setDone('')
    try {
      const doc = await PDFDocument.create()
      const [w, h] = PAGE_SIZES[blankSize]
      const dims: [number, number] = blankOrientation === 'portrait' ? [w, h] : [h, w]
      for (let i = 0; i < Math.max(1, Math.min(500, blankCount)); i++) {
        doc.addPage(dims)
      }
      const bytes = await doc.save()
      downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `blank_${blankSize}_${blankCount}pages.pdf`)
      setDone(`Created ${blankCount}-page blank ${blankSize} PDF!`)
    } catch (e) {
      setError(String(e))
    } finally {
      setLoading(false)
    }
  }

  const runInsertPdf = async () => {
    if (!rawBytes || !insertBytes) { setError('Upload both the base PDF and the PDF to insert.'); return }
    setLoading(true); setError(''); setDone('')
    try {
      const mainDoc = await PDFDocument.load(rawBytes.slice(0))
      const insDoc = await PDFDocument.load(insertBytes.slice(0))
      const out = await PDFDocument.create()
      const mainCount = mainDoc.getPageCount()
      const pos = Math.max(0, Math.min(mainCount, insertAfterPage))

      if (pos > 0) {
        const before = await out.copyPages(mainDoc, Array.from({ length: pos }, (_, i) => i))
        before.forEach(p => out.addPage(p))
      }
      const inserted = await out.copyPages(insDoc, insDoc.getPageIndices())
      inserted.forEach(p => out.addPage(p))
      if (pos < mainCount) {
        const after = await out.copyPages(mainDoc, Array.from({ length: mainCount - pos }, (_, i) => pos + i))
        after.forEach(p => out.addPage(p))
      }
      const bytes = await out.save()
      downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), `${(file?.name ?? 'doc').replace(/\.pdf$/i, '')}_inserted.pdf`)
      setDone(`Inserted ${inserted.length} pages after page ${pos}!`)
    } catch (e) {
      setError(`Insert failed: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false)
    }
  }

  const runInterleave = async () => {
    if (!oddFile || !evenFile) { setError('Upload both odd-pages PDF and even-pages PDF.'); return }
    setLoading(true); setError(''); setDone('')
    try {
      const oddDoc = await PDFDocument.load(await oddFile.arrayBuffer())
      const evenDoc = await PDFDocument.load(await evenFile.arrayBuffer())
      const out = await PDFDocument.create()
      const oddIndices = oddDoc.getPageIndices()
      let evenIndices = evenDoc.getPageIndices()
      if (reverseEven) evenIndices = [...evenIndices].reverse()
      const max = Math.max(oddIndices.length, evenIndices.length)

      for (let i = 0; i < max; i++) {
        if (i < oddIndices.length) {
          const [p] = await out.copyPages(oddDoc, [oddIndices[i]])
          out.addPage(p)
        }
        if (i < evenIndices.length) {
          const [p] = await out.copyPages(evenDoc, [evenIndices[i]])
          out.addPage(p)
        }
      }
      const bytes = await out.save()
      downloadBlob(new Blob([bytes as any], { type: 'application/pdf' }), 'merged_double_sided.pdf')
      setDone(`Merged ${out.getPageCount()} pages into proper double-sided order!`)
    } catch (e) {
      setError(isPdfPasswordError(e) ? 'One of the PDFs is password-protected.' : `Merge failed: ${String(e).slice(0, 120)}`)
    } finally {
      setLoading(false)
    }
  }

  const selectedCount = pages.filter(p => p.selected).length
  const blankDetectedCount = pages.filter(p => p.isBlankDetected).length

  const options = (
    <div className="flex flex-col gap-2">
      <SectionLabel>Mode</SectionLabel>
      {([
        ['organize', 'Visual Organizer'],
        ['delete', 'Delete Pages'],
        ['extract', 'Extract Pages'],
        ['reorder', 'Reorder Pages'],
        ['reverse', 'Reverse Page Order'],
        ['duplicate', 'Duplicate Pages'],
        ['blank', 'Blank PDF / Insert Blank'],
        ['insert-pdf', 'Insert PDF into PDF'],
        ['interleave', 'Merge Double-Sided Scan'],
        ['remove-blank', 'Remove Blank Pages'],
      ] as [OrgMode, string][]).map(([m, label]) => (
        <button
          key={m}
          onClick={() => { setMode(m); setError(''); setDone('') }}
          className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition-all"
          style={{
            fontFamily: 'Dosis, sans-serif',
            background: mode === m ? 'var(--accent-dim)' : 'var(--bg-card)',
            color: mode === m ? 'var(--accent)' : 'var(--text-2)',
            border: mode === m ? '1.5px solid var(--accent)' : '1px solid var(--border)',
          }}
        >
          {label}
        </button>
      ))}
    </div>
  )

  return (
    <ToolShell
      title="Organize PDF Pages"
      subtitle="Delete, extract, reorder, reverse, duplicate, insert blank pages, insert PDF or interleave scans"
      slug="pdf-organizer"
      options={options}
    >
      <div className="flex flex-col gap-4 max-w-4xl">
        {/* Double-sided scan interleave UI */}
        {mode === 'interleave' ? (
          <div className="card-glass rounded-2xl p-5 flex flex-col gap-4">
            <h2 className="text-sm font-bold" style={{ color: 'var(--text)' }}>Merge Double-Sided Scan (Odd + Even PDFs)</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <p className="text-xs font-semibold mb-2" style={{ color: 'var(--text-2)' }}>1. Odd Pages PDF (1, 3, 5...)</p>
                <FileDropzone accept=".pdf,application/pdf" onFiles={f => setOddFile(f[0] ?? null)} label={oddFile ? oddFile.name : 'Drop odd pages PDF'} />
              </div>
              <div>
                <p className="text-xs font-semibold mb-2" style={{ color: 'var(--text-2)' }}>2. Even Pages PDF (2, 4, 6...)</p>
                <FileDropzone accept=".pdf,application/pdf" onFiles={f => setEvenFile(f[0] ?? null)} label={evenFile ? evenFile.name : 'Drop even pages PDF'} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-2)' }}>
              <input type="checkbox" checked={reverseEven} onChange={e => setReverseEven(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
              Reverse even pages (recommended if feeder scanned second side in reverse order)
            </label>
            {error && <Alert type="error" message={error} onClose={() => setError('')} />}
            {done && <Alert type="success" message={done} />}
            <button onClick={runInterleave} disabled={loading || !oddFile || !evenFile} className="btn-primary px-5 py-2.5 text-sm self-start gap-2">
              {loading ? <Spinner /> : <ArrowLeftRight size={15} />} Merge Odd & Even
            </button>
          </div>
        ) : (
          <>
            {/* Blank PDF Maker card when in blank mode */}
            {mode === 'blank' && (
              <div className="card-glass rounded-2xl p-5 flex flex-col gap-3">
                <p className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--text-3)' }}>Create Brand-New Blank PDF</p>
                <div className="grid grid-cols-3 gap-3">
                  <OptionRow label="Paper Size">
                    <select value={blankSize} onChange={e => setBlankSize(e.target.value as keyof typeof PAGE_SIZES)}
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }}>
                      {Object.keys(PAGE_SIZES).map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </OptionRow>
                  <OptionRow label="Orientation">
                    <select value={blankOrientation} onChange={e => setBlankOrientation(e.target.value as 'portrait' | 'landscape')}
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }}>
                      <option value="portrait">Portrait</option>
                      <option value="landscape">Landscape</option>
                    </select>
                  </OptionRow>
                  <OptionRow label="Page Count">
                    <input type="number" min={1} max={500} value={blankCount} onChange={e => setBlankCount(Number(e.target.value) || 1)}
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono" style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                  </OptionRow>
                </div>
                <button onClick={createBlankPdf} disabled={loading} className="btn-primary px-4 py-2 text-xs self-start gap-2">
                  <FilePlus2 size={14} /> Generate Blank PDF
                </button>
              </div>
            )}

            {!file ? (
              <FileDropzone accept=".pdf,application/pdf" onFiles={loadPdf} label="Drop a PDF to organize pages" sublabel="Drag thumbnails to reorder, select to delete/extract/duplicate" />
            ) : (
              <div className="flex flex-col gap-4">
                <div className="card-glass rounded-xl p-4 flex items-center gap-3 flex-wrap">
                  <div className="w-10 h-10 rounded-lg flex items-center justify-center text-xs font-bold shrink-0"
                    style={{ background: 'rgba(16,185,129,0.12)', color: '#10B981' }}>PDF</div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate" style={{ color: 'var(--text)' }}>{file.name}</p>
                    <p className="text-xs font-mono" style={{ color: 'var(--text-3)' }}>
                      {formatBytes(file.size)} · {pages.length} pages · {selectedCount} selected
                    </p>
                  </div>
                  <button onClick={() => { setFile(null); setRawBytes(null); setPages([]); setDone('') }} className="btn-ghost px-3 py-1.5 text-xs">Change</button>
                </div>

                {mode === 'insert-pdf' && (
                  <div className="card-glass rounded-xl p-4 flex flex-col gap-3">
                    <p className="text-xs font-bold" style={{ color: 'var(--text)' }}>Insert Second PDF Into Base PDF</p>
                    <FileDropzone accept=".pdf,application/pdf" onFiles={async fs => {
                      const f = fs[0]; if (!f) return
                      setInsertFile(f); setInsertBytes(new Uint8Array(await f.arrayBuffer()))
                    }} label={insertFile ? `Selected: ${insertFile.name}` : 'Drop PDF to insert'} />
                    <div className="flex items-center gap-3">
                      <label className="text-xs" style={{ color: 'var(--text-2)' }}>Insert after page (0 = at very start):</label>
                      <input type="number" min={0} max={pages.length} value={insertAfterPage}
                        onChange={e => setInsertAfterPage(Number(e.target.value) || 0)}
                        className="w-24 px-2.5 py-1.5 rounded-lg text-xs font-mono"
                        style={{ background: 'var(--bg-2)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                      <button onClick={runInsertPdf} disabled={loading || !insertBytes} className="btn-primary px-4 py-2 text-xs gap-1.5">
                        <FilePlus2 size={14} /> Insert & Download
                      </button>
                    </div>
                  </div>
                )}

                {mode === 'remove-blank' && (
                  <div className="card-glass rounded-xl p-4 flex items-center justify-between gap-4 flex-wrap">
                    <div>
                      <p className="text-xs font-bold" style={{ color: 'var(--text)' }}>
                        Detected {blankDetectedCount} blank / near-blank page(s) (≥ {blankThreshold}% white)
                      </p>
                      <input type="range" min={95} max={100} step={0.1} value={blankThreshold}
                        onChange={e => setBlankThreshold(Number(e.target.value))} className="w-48 mt-1" />
                    </div>
                    <button onClick={autoRemoveBlank} className="btn-primary px-4 py-2 text-xs gap-1.5">
                      <Sparkles size={14} /> Remove Blank Pages ({blankDetectedCount})
                    </button>
                  </div>
                )}

                {/* Action toolbar */}
                <div className="flex flex-wrap gap-2 items-center">
                  <button onClick={() => selectAll(true)} className="btn-ghost px-3 py-1.5 text-xs">Select All</button>
                  <button onClick={() => selectAll(false)} className="btn-ghost px-3 py-1.5 text-xs">Clear Selection</button>
                  <button onClick={reverseOrder} className="btn-ghost px-3 py-1.5 text-xs gap-1"><ArrowLeftRight size={13} /> Reverse Order</button>
                  <button onClick={duplicateSelected} disabled={selectedCount === 0} className="btn-ghost px-3 py-1.5 text-xs gap-1"><Copy size={13} /> Duplicate ({selectedCount})</button>
                  <button onClick={deleteSelected} disabled={selectedCount === 0} className="btn-ghost px-3 py-1.5 text-xs gap-1" style={{ color: '#EF4444' }}><Trash2 size={13} /> Delete ({selectedCount})</button>
                  <button onClick={() => insertBlankAt('start')} className="btn-ghost px-3 py-1.5 text-xs">+ Blank at Start</button>
                  <button onClick={() => insertBlankAt('after-each')} className="btn-ghost px-3 py-1.5 text-xs">+ Blank After Each</button>
                </div>

                {thumbsLoading && <div className="flex items-center gap-2"><Spinner /><span className="text-xs" style={{ color: 'var(--text-2)' }}>Rendering page thumbnails...</span></div>}

                <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                  <SortableContext items={pages.map(p => p.id)} strategy={rectSortingStrategy}>
                    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3">
                      {pages.map(item => (
                        <SortablePageCard key={item.id} item={item} onToggle={toggleSelect} />
                      ))}
                    </div>
                  </SortableContext>
                </DndContext>

                {error && <Alert type="error" message={error} onClose={() => setError('')} />}
                {done && <Alert type="success" message={done} />}

                <div className="flex flex-wrap gap-3">
                  <button onClick={() => saveOrganizedPdf(false)} disabled={loading} className="btn-primary px-5 py-2.5 text-sm gap-2">
                    {loading ? <Spinner /> : <Download size={15} />} Save All ({pages.length} pages)
                  </button>
                  {selectedCount > 0 && (
                    <button onClick={() => saveOrganizedPdf(true)} disabled={loading} className="btn-ghost px-5 py-2.5 text-sm gap-2">
                      <Download size={15} /> Extract Selected Only ({selectedCount})
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </ToolShell>
  )
}
