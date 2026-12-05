import { useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import JSZip from 'jszip'
import { Download, FileCode2 } from 'lucide-react'
import ToolShell from '../../components/layout/ToolShell'
import FileDropzone from '../../components/ui/FileDropzone'
import { Alert, Spinner, SectionLabel } from '../../components/ui/index'
import { checkFileSize, formatBytes } from '../../lib/fileGuard'
import { downloadBlob, downloadText, extractPdfTextPages, getPdfjs, renderPdfPageToCanvas } from '../../lib/pdfCore'

type ExtMode = 'images' | 'attachments' | 'markdown' | 'html' | 'epub' | 'svg' | 'pptx' | 'zip'

function escXml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

async function buildMinimalEpub(title: string, chapters: { heading: string; body: string }[]): Promise<Blob> {
  const zip = new JSZip()
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  zip.file('META-INF/container.xml',
    `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`
  )
  const manifestItems = chapters.map((_, i) => `<item id="ch${i + 1}" href="ch${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('\n')
  const spineItems = chapters.map((_, i) => `<itemref idref="ch${i + 1}"/>`).join('\n')
  const navPoints = chapters.map((c, i) => `<navPoint id="np${i + 1}" playOrder="${i + 1}"><navLabel><text>${escXml(c.heading)}</text></navLabel><content src="ch${i + 1}.xhtml"/></navPoint>`).join('\n')

  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="uid" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${escXml(title)}</dc:title>
    <dc:language>en</dc:language>
    <dc:identifier id="uid">pdfkholo-${Date.now()}</dc:identifier>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    ${manifestItems}
  </manifest>
  <spine toc="ncx">${spineItems}</spine>
</package>`)

  zip.file('OEBPS/toc.ncx', `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="pdfkholo"/></head>
  <docTitle><text>${escXml(title)}</text></docTitle>
  <navMap>${navPoints}</navMap>
</ncx>`)

  chapters.forEach((c, i) => {
    const paras = c.body.split('\n').filter(Boolean).map(p => `<p>${escXml(p)}</p>`).join('\n')
    zip.file(`OEBPS/ch${i + 1}.xhtml`, `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${escXml(c.heading)}</title></head><body><h2>${escXml(c.heading)}</h2>${paras}</body></html>`)
  })
  return zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip' })
}

async function buildMinimalPptx(slides: { title: string; body: string }[]): Promise<Blob> {
  const zip = new JSZip()
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  ${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('\n')}
</Types>`)
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`)
  zip.file('ppt/_rels/presentation.xml.rels', `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${slides.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`).join('\n')}
</Relationships>`)
  zip.file('ppt/presentation.xml', `<?xml version="1.0" encoding="UTF-8"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldIdLst>
  <p:sldSz cx="9144000" cy="6858000" type="screen4x3"/>
</p:presentation>`)

  slides.forEach((s, i) => {
    const paras = s.body.split('\n').slice(0, 22).map(line =>
      `<a:p><a:r><a:rPr lang="en-US" sz="1400"/><a:t>${escXml(line)}</a:t></a:r></a:p>`
    ).join('')
    zip.file(`ppt/slides/slide${i + 1}.xml`, `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree>
    <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
    <p:grpSpPr/>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="2" name="Content"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="457200" y="365125"/><a:ext cx="8229600" cy="6000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
      <p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>
        <a:p><a:r><a:rPr lang="en-US" sz="2000" b="1"/><a:t>${escXml(s.title)}</a:t></a:r></a:p>
        ${paras}
      </p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:sld>`)
  })
  return zip.generateAsync({ type: 'blob' })
}

export default function PdfExtractConvert() {
  const [params] = useSearchParams()
  const [mode, setMode] = useState<ExtMode>((params.get('mode') as ExtMode) || 'images')

  const [file, setFile] = useState<File | null>(null)
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [previewText, setPreviewText] = useState('')
  const [attachments, setAttachments] = useState<{ name: string; content: Uint8Array; desc?: string }[]>([])

  useEffect(() => {
    const m = params.get('mode') as ExtMode
    if (m) setMode(m)
  }, [params])

  const handleFile = async (files: File[]) => {
    const f = files[0]; if (!f) return
    const err = checkFileSize(f); if (err) { setError(err); return }
    setFile(f); setError(''); setDone(''); setPreviewText(''); setAttachments([])
    const bytes = new Uint8Array(await f.arrayBuffer())
    setRawBytes(bytes)
    if (mode === 'attachments') {
      try {
        const pdfjs = await getPdfjs()
        const doc = await pdfjs.getDocument({ data: bytes.slice(0) }).promise
        const att = await doc.getAttachments()
        if (att) {
          setAttachments(Object.entries(att).map(([name, val]: [string, any]) => ({
            name: val.filename || name,
            content: val.content,
            desc: val.description,
          })))
        }
      } catch {}
    }
  }

  const run = async () => {
    if (!rawBytes || !file) return
    setLoading(true); setError(''); setDone('')
    const baseName = file.name.replace(/\.pdf$/i, '')

    try {
      const pdfjs = await getPdfjs()
      const jsDoc = await pdfjs.getDocument({ data: rawBytes.slice(0) }).promise

      if (mode === 'zip') {
        const zip = new JSZip()
        zip.file(file.name, rawBytes)
        downloadBlob(await zip.generateAsync({ type: 'blob' }), `${baseName}.zip`)
        setDone('Bundled PDF as ZIP!')
        return
      }

      if (mode === 'attachments') {
        const att = await jsDoc.getAttachments()
        if (!att || Object.keys(att).length === 0) {
          setError('No embedded file attachments found in this PDF.')
          return
        }
        const zip = new JSZip()
        Object.entries(att).forEach(([name, val]: [string, any]) => {
          zip.file(val.filename || name, val.content)
        })
        downloadBlob(await zip.generateAsync({ type: 'blob' }), `${baseName}_attachments.zip`)
        setDone(`Extracted ${Object.keys(att).length} attachment(s)!`)
        return
      }

      if (mode === 'images') {
        const zip = new JSZip()
        let count = 0
        for (let i = 1; i <= jsDoc.numPages; i++) {
          const page = await jsDoc.getPage(i)
          const ops = await page.getOperatorList()
          const OPS = (pdfjs as any).OPS
          for (let j = 0; j < ops.fnArray.length; j++) {
            if (ops.fnArray[j] === OPS.paintImageXObject || ops.fnArray[j] === OPS.paintInlineImageXObject) {
              const name = ops.argsArray[j][0]
              try {
                const imgObj: any = typeof name === 'string' ? await new Promise(res => page.objs.get(name, res)) : name
                if (imgObj && imgObj.width && imgObj.height && imgObj.data) {
                  const c = document.createElement('canvas')
                  c.width = imgObj.width; c.height = imgObj.height
                  const ctx = c.getContext('2d')!
                  const imgData = ctx.createImageData(c.width, c.height)
                  if (imgObj.data.length === c.width * c.height * 4) {
                    imgData.data.set(imgObj.data)
                  } else if (imgObj.data.length === c.width * c.height * 3) {
                    for (let p = 0, q = 0; p < imgObj.data.length; p += 3, q += 4) {
                      imgData.data[q] = imgObj.data[p]
                      imgData.data[q + 1] = imgObj.data[p + 1]
                      imgData.data[q + 2] = imgObj.data[p + 2]
                      imgData.data[q + 3] = 255
                    }
                  } else continue
                  ctx.putImageData(imgData, 0, 0)
                  const b64 = c.toDataURL('image/png').split(',')[1]
                  count++
                  zip.file(`page${i}_img${count}.png`, b64, { base64: true })
                }
              } catch {}
            }
          }
        }
        if (count === 0) {
          setError('No raw embedded raster images found in this PDF. Use "PDF to Image" to render pages.')
          return
        }
        downloadBlob(await zip.generateAsync({ type: 'blob' }), `${baseName}_embedded_images.zip`)
        setDone(`Extracted ${count} embedded image(s)!`)
        return
      }

      if (mode === 'svg') {
        const zip = new JSZip()
        for (let i = 1; i <= jsDoc.numPages; i++) {
          const canvas = await renderPdfPageToCanvas(jsDoc, i, 2)
          const pngUrl = canvas.toDataURL('image/png')
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}" viewBox="0 0 ${canvas.width} ${canvas.height}"><image href="${pngUrl}" width="${canvas.width}" height="${canvas.height}"/></svg>`
          zip.file(`${baseName}_page_${i}.svg`, svg)
        }
        downloadBlob(await zip.generateAsync({ type: 'blob' }), `${baseName}_svg.zip`)
        setDone(`Exported ${jsDoc.numPages} SVG file(s)!`)
        return
      }

      const pages = await extractPdfTextPages(rawBytes)

      if (mode === 'markdown') {
        const md = pages.map(p => `## Page ${p.page}\n\n${p.lines.join('\n\n')}`).join('\n\n---\n\n')
        setPreviewText(md)
        downloadText(md, `${baseName}.md`, 'text/markdown;charset=utf-8')
        setDone(`Converted ${pages.length} pages to Markdown!`)
      } else if (mode === 'html') {
        const body = pages.map(p => `<section><h2>Page ${p.page}</h2>${p.lines.map(l => `<p>${escXml(l)}</p>`).join('')}</section>`).join('<hr/>')
        const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escXml(baseName)}</title><style>body{font-family:system-ui,sans-serif;max-width:780px;margin:40px auto;padding:0 20px;line-height:1.65;color:#111}hr{margin:32px 0;border:none;border-top:1px solid #e2e8f0}</style></head><body><h1>${escXml(baseName)}</h1>${body}</body></html>`
        downloadText(html, `${baseName}.html`, 'text/html;charset=utf-8')
        setDone(`Exported ${baseName}.html!`)
      } else if (mode === 'epub') {
        const blob = await buildMinimalEpub(baseName, pages.map(p => ({ heading: `Page ${p.page}`, body: p.text })))
        downloadBlob(blob, `${baseName}.epub`)
        setDone(`Created ${baseName}.epub (${pages.length} chapters)!`)
      } else if (mode === 'pptx') {
        const blob = await buildMinimalPptx(pages.map(p => ({ title: `Page ${p.page}`, body: p.text })))
        downloadBlob(blob, `${baseName}.pptx`)
        setDone(`Created ${baseName}.pptx (${pages.length} slides)!`)
      }
    } catch (e) {
      setError(`Export failed: ${String(e).slice(0, 140)}`)
    } finally {
      setLoading(false)
    }
  }

  const options = (
    <div className="flex flex-col gap-2">
      <SectionLabel>Extract / Export</SectionLabel>
      {([
        ['images', 'Extract Embedded Images'],
        ['attachments', 'Extract PDF Attachments'],
        ['markdown', 'PDF to Markdown / Text'],
        ['html', 'PDF to HTML Web Page'],
        ['epub', 'PDF to EPUB E-Book'],
        ['svg', 'PDF to SVG'],
        ['pptx', 'PDF to PowerPoint (.pptx)'],
        ['zip', 'PDF to ZIP'],
      ] as [ExtMode, string][]).map(([m, lbl]) => (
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
      title="PDF Extract & Export Suite"
      subtitle="Extract embedded images & attachments, or export PDF to Markdown, HTML, EPUB, SVG, PPTX & ZIP"
      slug="pdf-extract"
      options={options}
    >
      <div className="flex flex-col gap-4 max-w-2xl">
        {!file ? (
          <FileDropzone accept=".pdf,application/pdf" onFiles={handleFile} label="Drop a PDF to extract or convert" sublabel="Max 50 MB" />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="card-glass rounded-xl p-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg flex items-center justify-center text-xs font-bold shrink-0"
                style={{ background: 'rgba(6,182,212,0.12)', color: '#06B6D4' }}>PDF</div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate" style={{ color: 'var(--text)' }}>{file.name}</p>
                <p className="text-xs font-mono" style={{ color: 'var(--text-3)' }}>{formatBytes(file.size)}</p>
              </div>
              <button onClick={() => { setFile(null); setRawBytes(null); setDone(''); setPreviewText(''); setAttachments([]) }} className="btn-ghost px-3 py-1.5 text-xs">Change</button>
            </div>

            {mode === 'attachments' && attachments.length > 0 && (
              <div className="card-glass rounded-xl p-4 flex flex-col gap-2">
                <p className="text-xs font-bold" style={{ color: 'var(--text)' }}>Embedded Attachments ({attachments.length})</p>
                {attachments.map((att, idx) => (
                  <div key={idx} className="flex items-center justify-between text-xs p-2 rounded-lg" style={{ background: 'var(--bg-2)' }}>
                    <span className="truncate">{att.name} ({formatBytes(att.content.byteLength)})</span>
                    <button onClick={() => downloadBlob(new Blob([att.content as any]), att.name)} className="btn-ghost px-2.5 py-1 text-xs">Download</button>
                  </div>
                ))}
              </div>
            )}

            {previewText && (
              <textarea readOnly rows={10} value={previewText} className="w-full rounded-xl p-3 text-xs font-mono"
                style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text)' }} />
            )}

            {error && <Alert type="error" message={error} onClose={() => setError('')} />}
            {done && <Alert type="success" message={done} />}

            <button onClick={run} disabled={loading} className="btn-primary px-5 py-2.5 text-sm self-start gap-2">
              {loading ? <Spinner /> : mode === 'markdown' ? <FileCode2 size={15} /> : <Download size={15} />}
              Extract & Download
            </button>
          </div>
        )}
      </div>
    </ToolShell>
  )
}
