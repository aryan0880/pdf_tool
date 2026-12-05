import { useMemo, useState } from 'react'
import { FileText, Download, Trash2, RefreshCw } from 'lucide-react'
import mammoth from 'mammoth'
import { jsPDF } from 'jspdf'
import ToolShell from '../../components/layout/ToolShell'
import FileDropzone from '../../components/ui/FileDropzone'
import { Alert, Spinner, SectionLabel } from '../../components/ui/index'
import { checkFileSize, formatBytes } from '../../lib/fileGuard'
import { downloadBlob } from '../../lib/pdfCore'

export default function DocxToPdf() {
  const [file, setFile] = useState<File | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null)
  const [previewHtml, setPreviewHtml] = useState('')
  const [mode, setMode] = useState<'offline' | 'cloud'>('offline')

  const apiSecret = import.meta.env.VITE_CONVERTAPI_SECRET as string | undefined
  const accept = useMemo(
    () => '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    []
  )

  const onDrop = async (files: File[]) => {
    const f = files?.[0]
    if (!f) return
    const err = checkFileSize(f)
    if (err) { setError(err); return }
    const isDocx = f.name.toLowerCase().endsWith('.docx') ||
      f.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    if (!isDocx) { setError('Please upload a valid .docx file.'); return }
    setFile(f); setError(''); setDone(''); setPdfBlob(null); setPreviewHtml('')
    try {
      const buf = await f.arrayBuffer()
      const res = await mammoth.convertToHtml({ arrayBuffer: buf })
      setPreviewHtml(res.value)
    } catch {
      // Preview optional
    }
  }

  const convertOffline = async () => {
    if (!file) return
    setLoading(true); setError(''); setDone(''); setPdfBlob(null)
    let container: HTMLDivElement | null = null
    try {
      const buf = await file.arrayBuffer()
      const res = await mammoth.convertToHtml({ arrayBuffer: buf })
      const html = res.value || '<p>(Empty document)</p>'
      setPreviewHtml(html)

      container = document.createElement('div')
      container.style.position = 'fixed'
      container.style.left = '-9999px'
      container.style.top = '0'
      container.style.width = '714px'
      container.style.padding = '32px'
      container.style.background = '#ffffff'
      container.style.color = '#111827'
      container.style.fontFamily = 'Georgia, Times New Roman, serif'
      container.style.fontSize = '13px'
      container.style.lineHeight = '1.6'
      container.innerHTML = `<style>
        h1{font-size:22px;font-weight:700;margin:0 0 12px}
        h2{font-size:18px;font-weight:700;margin:16px 0 8px}
        h3{font-size:15px;font-weight:700;margin:12px 0 6px}
        p{margin:0 0 10px}
        table{border-collapse:collapse;width:100%;margin:12px 0}
        td,th{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;font-size:12px}
        ul,ol{margin:6px 0 10px 22px}
        img{max-width:100%;height:auto}
      </style>${html}`
      document.body.appendChild(container)

      const pdf = new jsPDF({ orientation: 'p', unit: 'pt', format: 'a4' })
      await pdf.html(container, {
        margin: [24, 24, 24, 24],
        autoPaging: 'text',
        width: 547,
        windowWidth: 714,
      })
      const blob = pdf.output('blob')
      setPdfBlob(blob)
      setDone('Converted locally in your browser! Click Download PDF.')
    } catch (e: any) {
      setError(`Offline conversion failed: ${e?.message || String(e)}`)
    } finally {
      if (container && container.parentNode) container.parentNode.removeChild(container)
      setLoading(false)
    }
  }

  const convertCloud = async () => {
    if (!file || !apiSecret) {
      setError('Missing VITE_CONVERTAPI_SECRET in .env — use Offline mode instead.')
      return
    }
    setLoading(true); setError(''); setDone(''); setPdfBlob(null)
    try {
      const fd = new FormData()
      fd.append('File', file)
      fd.append('StoreFile', 'true')
      const res = await fetch(`https://v2.convertapi.com/convert/docx/to/pdf?Secret=${apiSecret}`, {
        method: 'POST',
        body: fd,
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.Message || 'Cloud conversion failed')
      const url = data?.Files?.[0]?.Url
      if (!url) throw new Error('No PDF URL returned')
      const pdfRes = await fetch(url)
      const blob = await pdfRes.blob()
      setPdfBlob(blob)
      setDone('Cloud conversion complete!')
    } catch (e: any) {
      setError(e?.message || 'Conversion failed.')
    } finally {
      setLoading(false)
    }
  }

  const options = (
    <div className="flex flex-col gap-3">
      <SectionLabel>Engine</SectionLabel>
      <button
        onClick={() => setMode('offline')}
        className="w-full text-left px-3 py-2.5 rounded-xl text-xs transition-all"
        style={{
          fontFamily: 'Dosis, sans-serif', fontWeight: 600,
          background: mode === 'offline' ? 'var(--accent-dim)' : 'var(--bg-card)',
          color: mode === 'offline' ? 'var(--accent)' : 'var(--text-2)',
          border: mode === 'offline' ? '1.5px solid var(--accent)' : '1px solid var(--border)',
        }}
      >
        100% Client-Side (Private)
        <span className="block font-normal mt-0.5" style={{ color: 'var(--text-3)', fontSize: 10 }}>
          No upload, no API key needed
        </span>
      </button>
      {apiSecret && (
        <button
          onClick={() => setMode('cloud')}
          className="w-full text-left px-3 py-2.5 rounded-xl text-xs transition-all"
          style={{
            fontFamily: 'Dosis, sans-serif', fontWeight: 600,
            background: mode === 'cloud' ? 'var(--accent-dim)' : 'var(--bg-card)',
            color: mode === 'cloud' ? 'var(--accent)' : 'var(--text-2)',
            border: mode === 'cloud' ? '1.5px solid var(--accent)' : '1px solid var(--border)',
          }}
        >
          ConvertAPI Cloud
          <span className="block font-normal mt-0.5" style={{ color: 'var(--text-3)', fontSize: 10 }}>
            Uses configured API key
          </span>
        </button>
      )}
    </div>
  )

  return (
    <ToolShell title="DOCX to PDF" subtitle="Convert Word (.docx) documents to PDF directly in your browser" slug="docx-to-pdf" options={options}>
      <div className="flex flex-col gap-4 max-w-2xl">
        <FileDropzone onFiles={onDrop} accept={accept} label="Drop your .docx file here" sublabel="Max 50 MB" />

        {file && (
          <div className="rounded-2xl p-3 flex items-center gap-3" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'rgba(6,182,212,0.12)', color: '#06B6D4' }}>
              <FileText size={18} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold truncate" style={{ color: 'var(--text)', fontFamily: 'Dosis, sans-serif' }}>{file.name}</p>
              <p className="text-xs font-mono" style={{ color: 'var(--text-3)' }}>{formatBytes(file.size)}</p>
            </div>
            <button onClick={() => { setFile(null); setPdfBlob(null); setPreviewHtml(''); setDone(''); setError('') }} className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ color: 'var(--text-3)' }}>
              <Trash2 size={16} />
            </button>
          </div>
        )}

        {previewHtml && (
          <div className="rounded-xl p-4 max-h-60 overflow-y-auto text-xs bg-white text-gray-900" style={{ border: '1px solid var(--border)' }}
            dangerouslySetInnerHTML={{ __html: previewHtml }} />
        )}

        <div className="flex gap-3 flex-wrap">
          <button
            onClick={mode === 'offline' ? convertOffline : convertCloud}
            disabled={!file || loading}
            className="btn-primary flex items-center gap-2 px-5 py-2.5 text-sm"
          >
            {loading ? <><Spinner /> Converting...</> : <><RefreshCw size={15} /> Convert to PDF</>}
          </button>
          {pdfBlob && !loading && (
            <button
              onClick={() => downloadBlob(pdfBlob, file!.name.replace(/\.docx$/i, '.pdf'))}
              className="btn-ghost flex items-center gap-2 px-5 py-2.5 text-sm"
            >
              <Download size={15} /> Download PDF
            </button>
          )}
        </div>

        {error && <Alert type="error" message={error} onClose={() => setError('')} />}
        {done && <Alert type="success" message={done} />}
      </div>
    </ToolShell>
  )
}
