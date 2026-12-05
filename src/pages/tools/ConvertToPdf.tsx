import { useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import mammoth from 'mammoth'
import * as XLSX from 'xlsx'
import JSZip from 'jszip'
import { jsPDF } from 'jspdf'
import { FileText, Download } from 'lucide-react'
import ToolShell from '../../components/layout/ToolShell'
import FileDropzone from '../../components/ui/FileDropzone'
import { Alert, Spinner, SectionLabel } from '../../components/ui/index'
import { checkFileSize, formatBytes } from '../../lib/fileGuard'
import { downloadBlob } from '../../lib/pdfCore'

type ConvSource = 'auto' | 'word' | 'excel' | 'ppt' | 'html' | 'epub' | 'markdown' | 'csv' | 'txt'

function simpleMarkdownToHtml(md: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const lines = md.split('\n')
  const out: string[] = []
  let inCode = false
  for (const raw of lines) {
    if (raw.trim().startsWith('```')) {
      out.push(inCode ? '</pre>' : '<pre style="background:#f1f5f9;padding:10px;border-radius:6px;font-family:monospace;font-size:11px;white-space:pre-wrap">')
      inCode = !inCode
      continue
    }
    if (inCode) { out.push(esc(raw) + '\n'); continue }
    let line = esc(raw)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/`([^`]+)`/g, '<code style="background:#f1f5f9;padding:1px 4px;border-radius:3px">$1</code>')
    if (line.startsWith('### ')) out.push(`<h3>${line.slice(4)}</h3>`)
    else if (line.startsWith('## ')) out.push(`<h2>${line.slice(3)}</h2>`)
    else if (line.startsWith('# ')) out.push(`<h1>${line.slice(2)}</h1>`)
    else if (/^[-*] /.test(line)) out.push(`<li>${line.slice(2)}</li>`)
    else if (line.trim() === '---') out.push('<hr/>')
    else if (line.trim() === '') out.push('<br/>')
    else out.push(`<p>${line}</p>`)
  }
  return out.join('\n')
}

export default function ConvertToPdf() {
  const [params] = useSearchParams()
  const [sourceType, setSourceType] = useState<ConvSource>((params.get('mode') as ConvSource) || 'auto')
  const [file, setFile] = useState<File | null>(null)
  const [pasteText, setPasteText] = useState('')
  const [htmlPreview, setHtmlPreview] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  useEffect(() => {
    const m = params.get('mode') as ConvSource
    if (m) setSourceType(m)
  }, [params])

  const parseFileToHtml = async (f: File): Promise<string> => {
    const ext = f.name.split('.').pop()?.toLowerCase() ?? ''
    if (ext === 'docx') {
      const res = await mammoth.convertToHtml({ arrayBuffer: await f.arrayBuffer() })
      return res.value || '<p>(Empty DOCX)</p>'
    }
    if (['xlsx', 'xls', 'csv', 'ods'].includes(ext)) {
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' })
      return wb.SheetNames.map(name => {
        const html = XLSX.utils.sheet_to_html(wb.Sheets[name])
        return `<h2>${name}</h2>${html}`
      }).join('<hr/>')
    }
    if (ext === 'pptx') {
      const zip = await JSZip.loadAsync(await f.arrayBuffer())
      const slideNames = Object.keys(zip.files)
        .filter(k => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
        .sort((a, b) => {
          const na = parseInt(a.match(/\d+/)?.[0] ?? '0', 10)
          const nb = parseInt(b.match(/\d+/)?.[0] ?? '0', 10)
          return na - nb
        })
      const parser = new DOMParser()
      const slidesHtml: string[] = []
      for (let i = 0; i < slideNames.length; i++) {
        const xml = await zip.files[slideNames[i]].async('string')
        const doc = parser.parseFromString(xml, 'application/xml')
        const texts = Array.from(doc.getElementsByTagName('a:t')).map(el => el.textContent?.trim()).filter(Boolean)
        slidesHtml.push(`<div style="border:1px solid #cbd5e1;border-radius:8px;padding:16px;margin-bottom:16px"><h3 style="margin-top:0;color:#d97706">Slide ${i + 1}</h3>${texts.map(t => `<p>${t}</p>`).join('')}</div>`)
      }
      return slidesHtml.join('') || '<p>(No text slides found in PPTX)</p>'
    }
    if (ext === 'epub') {
      const zip = await JSZip.loadAsync(await f.arrayBuffer())
      const xhtmlKeys = Object.keys(zip.files).filter(k => /\.(xhtml|html|htm)$/i.test(k)).sort()
      const chunks: string[] = []
      for (const k of xhtmlKeys.slice(0, 60)) {
        const raw = await zip.files[k].async('string')
        const doc = new DOMParser().parseFromString(raw, 'text/html')
        chunks.push(doc.body?.innerHTML || '')
      }
      return chunks.join('<hr/>') || '<p>(Empty EPUB)</p>'
    }
    const text = await f.text()
    if (ext === 'md' || ext === 'markdown') return simpleMarkdownToHtml(text)
    if (ext === 'html' || ext === 'htm') {
      const doc = new DOMParser().parseFromString(text, 'text/html')
      return doc.body?.innerHTML || text
    }
    return `<pre style="white-space:pre-wrap;font-family:monospace;font-size:12px">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`
  }

  const handleFiles = async (files: File[]) => {
    const f = files[0]; if (!f) return
    const err = checkFileSize(f); if (err) { setError(err); return }
    setFile(f); setError(''); setDone(''); setLoading(true)
    try {
      const html = await parseFileToHtml(f)
      setHtmlPreview(html)
    } catch (e) {
      setError(`Could not parse file: ${String(e).slice(0, 120)}`)
    } finally {
      setLoading(false)
    }
  }

  const renderHtmlToPdf = async () => {
    let html = htmlPreview
    if (!html && pasteText.trim()) {
      if (sourceType === 'markdown') html = simpleMarkdownToHtml(pasteText)
      else if (sourceType === 'html') html = pasteText
      else html = `<pre style="white-space:pre-wrap;font-family:monospace;font-size:12px">${pasteText.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`
    }
    if (!html.trim()) { setError('Drop a document or paste text/HTML/Markdown first.'); return }

    setLoading(true); setError(''); setDone('')
    let container: HTMLDivElement | null = null
    try {
      container = document.createElement('div')
      container.style.position = 'fixed'
      container.style.left = '-9999px'
      container.style.top = '0'
      container.style.width = '714px'
      container.style.padding = '28px'
      container.style.background = '#ffffff'
      container.style.color = '#111827'
      container.style.fontFamily = 'system-ui, -apple-system, sans-serif'
      container.style.fontSize = '12px'
      container.style.lineHeight = '1.55'
      container.innerHTML = `<style>
        h1{font-size:20px;margin:0 0 10px} h2{font-size:16px;margin:14px 0 8px} h3{font-size:14px;margin:10px 0 6px}
        p{margin:0 0 8px} table{border-collapse:collapse;width:100%;margin:10px 0}
        td,th{border:1px solid #cbd5e1;padding:5px 7px;text-align:left;font-size:11px}
        th{background:#f8fafc;font-weight:700}
      </style>${html}`
      document.body.appendChild(container)

      const pdf = new jsPDF({ orientation: 'p', unit: 'pt', format: 'a4' })
      await pdf.html(container, { margin: [24, 24, 24, 24], autoPaging: 'text', width: 547, windowWidth: 714 })
      const outName = file ? file.name.replace(/\.[^.]+$/, '.pdf') : 'converted.pdf'
      downloadBlob(pdf.output('blob'), outName)
      setDone(`Converted and downloaded ${outName}!`)
    } catch (e) {
      setError(`Conversion failed: ${String(e).slice(0, 140)}`)
    } finally {
      if (container?.parentNode) container.parentNode.removeChild(container)
      setLoading(false)
    }
  }

  const options = (
    <div className="flex flex-col gap-2">
      <SectionLabel>Format</SectionLabel>
      {([
        ['auto', 'Auto-Detect Any Format'],
        ['word', 'Word (.docx) to PDF'],
        ['excel', 'Excel (.xlsx) to PDF'],
        ['ppt', 'PowerPoint (.pptx) to PDF'],
        ['html', 'HTML to PDF'],
        ['epub', 'EPUB to PDF'],
        ['markdown', 'Markdown (.md) to PDF'],
        ['csv', 'CSV to PDF'],
        ['txt', 'TXT / Email (.eml) to PDF'],
      ] as [ConvSource, string][]).map(([m, lbl]) => (
        <button key={m} onClick={() => setSourceType(m)}
          className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold"
          style={{
            background: sourceType === m ? 'var(--accent-dim)' : 'var(--bg-card)',
            color: sourceType === m ? 'var(--accent)' : 'var(--text-2)',
            border: sourceType === m ? '1.5px solid var(--accent)' : '1px solid var(--border)',
          }}>
          {lbl}
        </button>
      ))}
    </div>
  )

  return (
    <ToolShell
      title="Convert Any Document to PDF"
      subtitle="Offline browser conversion for Word, Excel, PowerPoint, HTML, EPUB, Markdown, CSV & TXT"
      slug="convert-to-pdf"
      options={options}
    >
      <div className="flex flex-col gap-4 max-w-3xl">
        <FileDropzone
          accept=".docx,.xlsx,.xls,.csv,.pptx,.html,.htm,.epub,.md,.txt,.eml"
          onFiles={handleFiles}
          label="Drop Word, Excel, PPTX, HTML, EPUB, Markdown, CSV, TXT or EML"
          sublabel="100% client-side — nothing uploaded"
        />

        {file && (
          <div className="card-glass rounded-xl p-4 flex items-center gap-3">
            <FileText size={18} style={{ color: '#10B981' }} />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium truncate" style={{ color: 'var(--text)' }}>{file.name}</p>
              <p className="text-xs font-mono" style={{ color: 'var(--text-3)' }}>{formatBytes(file.size)}</p>
            </div>
            <button onClick={() => { setFile(null); setHtmlPreview(''); setDone('') }} className="btn-ghost px-3 py-1.5 text-xs">Clear</button>
          </div>
        )}

        {!file && (
          <div>
            <p className="text-xs font-semibold mb-1.5" style={{ color: 'var(--text-2)' }}>Or paste Markdown / HTML / Text directly:</p>
            <textarea
              rows={6}
              value={pasteText}
              onChange={e => setPasteText(e.target.value)}
              placeholder="# Heading&#10;Paste Markdown, HTML, CSV, or plain text..."
              className="w-full rounded-xl p-3 text-xs font-mono"
              style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }}
            />
          </div>
        )}

        {htmlPreview && (
          <div className="rounded-xl p-4 max-h-64 overflow-y-auto bg-white text-gray-900 text-xs" style={{ border: '1px solid var(--border)' }}
            dangerouslySetInnerHTML={{ __html: htmlPreview }} />
        )}

        {error && <Alert type="error" message={error} onClose={() => setError('')} />}
        {done && <Alert type="success" message={done} />}

        <button onClick={renderHtmlToPdf} disabled={loading} className="btn-primary px-5 py-2.5 text-sm self-start gap-2">
          {loading ? <Spinner /> : <Download size={15} />} Convert & Download PDF
        </button>
      </div>
    </ToolShell>
  )
}
