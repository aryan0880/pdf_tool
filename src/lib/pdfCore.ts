export const PAGE_SIZES: Record<string, [number, number]> = {
  A4: [595.28, 841.89],
  A3: [841.89, 1190.55],
  A5: [419.53, 595.28],
  Letter: [612, 792],
  Legal: [612, 1008],
  Tabloid: [792, 1224],
}

export const mmToPt = (mm: number) => (mm * 72) / 25.4
export const ptToMm = (pt: number) => (pt * 25.4) / 72

let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null

export async function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then(lib => {
      lib.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url
      ).href
      return lib
    })
  }
  return pdfjsPromise
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function downloadText(text: string, filename: string, mime = 'text/plain;charset=utf-8') {
  downloadBlob(new Blob([text], { type: mime }), filename)
}

export function downloadDataUrl(dataUrl: string, filename: string) {
  const a = document.createElement('a')
  a.href = dataUrl
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
}

export function hexToRgb01(hex: string) {
  const clean = hex.replace('#', '')
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean
  const r = parseInt(full.slice(0, 2) || '00', 16) / 255
  const g = parseInt(full.slice(2, 4) || '00', 16) / 255
  const b = parseInt(full.slice(4, 6) || '00', 16) / 255
  return { r: Number.isNaN(r) ? 0 : r, g: Number.isNaN(g) ? 0 : g, b: Number.isNaN(b) ? 0 : b }
}

/** Parse range string like "1-3, 5, odd, even, all" into 1-based page numbers */
export function parsePageRanges(input: string, totalPages: number): number[] {
  const raw = input.trim().toLowerCase()
  if (!raw || raw === 'all') {
    return Array.from({ length: totalPages }, (_, i) => i + 1)
  }
  if (raw === 'odd') {
    return Array.from({ length: totalPages }, (_, i) => i + 1).filter(n => n % 2 === 1)
  }
  if (raw === 'even') {
    return Array.from({ length: totalPages }, (_, i) => i + 1).filter(n => n % 2 === 0)
  }

  const out: number[] = []
  const parts = raw.split(',').map(s => s.trim()).filter(Boolean)
  for (const part of parts) {
    if (part.includes('-')) {
      const [aStr, bStr] = part.split('-').map(s => s.trim())
      const a = parseInt(aStr, 10)
      const b = parseInt(bStr, 10)
      if (!Number.isNaN(a) && !Number.isNaN(b)) {
        const step = a <= b ? 1 : -1
        for (let p = a; step > 0 ? p <= b : p >= b; p += step) {
          if (p >= 1 && p <= totalPages) out.push(p)
        }
      }
    } else {
      const n = parseInt(part, 10)
      if (!Number.isNaN(n) && n >= 1 && n <= totalPages) out.push(n)
    }
  }
  return out
}

export async function renderPdfPageToCanvas(
  pdfDoc: any,
  pageNum: number,
  scale = 1.5
): Promise<HTMLCanvasElement> {
  const page = await pdfDoc.getPage(pageNum)
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.floor(viewport.width))
  canvas.height = Math.max(1, Math.floor(viewport.height))
  const ctx = canvas.getContext('2d')!
  await (page.render as any)({ canvasContext: ctx, viewport }).promise
  return canvas
}

export interface ExtractedPdfPage {
  page: number
  text: string
  lines: string[]
  items: any[]
}

export async function extractPdfTextPages(bytes: Uint8Array): Promise<ExtractedPdfPage[]> {
  const pdfjs = await getPdfjs()
  const doc = await pdfjs.getDocument({ data: bytes.slice(0) }).promise
  const pages: ExtractedPdfPage[] = []

  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const content = await page.getTextContent()
    const rowMap = new Map<number, any[]>()
    for (const item of content.items as any[]) {
      if (!item || typeof item.str !== 'string') continue
      const y = Math.round((item.transform?.[5] ?? 0) / 3) * 3
      const arr = rowMap.get(y) ?? []
      arr.push(item)
      rowMap.set(y, arr)
    }
    const sortedY = [...rowMap.keys()].sort((a, b) => b - a)
    const lines = sortedY
      .map(y =>
        (rowMap.get(y) ?? [])
          .sort((a, b) => (a.transform?.[4] ?? 0) - (b.transform?.[4] ?? 0))
          .map(it => it.str)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim()
      )
      .filter(Boolean)

    pages.push({
      page: i,
      text: lines.join('\n'),
      lines,
      items: content.items as any[],
    })
  }
  return pages
}

export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const buf = data instanceof Uint8Array
    ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
    : data
  const digest = await crypto.subtle.digest('SHA-256', buf as ArrayBuffer)
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
}

export function amountToWordsIndian(amount: number): string {
  if (!Number.isFinite(amount)) return ''
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
  const two = (n: number): string => n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ' ' + ones[n % 10] : ''}`.trim()
  const three = (n: number): string => {
    const h = Math.floor(n / 100)
    const r = n % 100
    return `${h ? ones[h] + ' Hundred' : ''}${h && r ? ' ' : ''}${r ? two(r) : ''}`.trim()
  }

  const whole = Math.floor(Math.abs(amount))
  const paise = Math.round((Math.abs(amount) - whole) * 100)
  if (whole === 0 && paise === 0) return 'Zero Rupees Only'

  let rem = whole
  const parts: string[] = []
  const crore = Math.floor(rem / 10000000)
  rem %= 10000000
  const lakh = Math.floor(rem / 100000)
  rem %= 100000
  const thousand = Math.floor(rem / 1000)
  rem %= 1000
  if (crore) parts.push(`${two(crore)} Crore`)
  if (lakh) parts.push(`${two(lakh)} Lakh`)
  if (thousand) parts.push(`${two(thousand)} Thousand`)
  if (rem) parts.push(three(rem))

  let res = (amount < 0 ? 'Minus ' : '') + (parts.join(' ') || 'Zero') + ' Rupees'
  if (paise > 0) res += ` and ${two(paise)} Paise`
  return res + ' Only'
}
