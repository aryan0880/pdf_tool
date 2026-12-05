import {
  AlertCircle, CheckCircle, X, FileEdit, FileArchive, FilePlus2, Images, Image,
  Wand2, QrCode, FileText, Scissors, Layers, Stamp, ShieldCheck, Search, PenTool,
  Receipt, BarChart3, Calculator, Code2, Mic, CheckSquare, Calendar, Lock, FileSpreadsheet,
  Sliders, Sparkles
} from 'lucide-react'

function getIcon(label: string, size: number): React.ReactNode {
  const k = label.toLowerCase()
  if (k.includes('compress') || k.includes('zip') || k.includes('files')) return <FileArchive size={size} />
  if (k.includes('edit') || k.includes('editor')) return <FileEdit size={size} />
  if (k.includes('merge') || k.includes('insert') || k.includes('mail merge')) return <FilePlus2 size={size} />
  if (k.includes('split') || k.includes('cut') || k.includes('crop')) return <Scissors size={size} />
  if (k.includes('organize') || k.includes('reorder') || k.includes('delete') || k.includes('extract') || k.includes('duplicate') || k.includes('reverse')) return <Layers size={size} />
  if (k.includes('stamp') || k.includes('watermark') || k.includes('bates') || k.includes('number') || k.includes('header')) return <Stamp size={size} />
  if (k.includes('protect') || k.includes('unlock') || k.includes('redact') || k.includes('sanitize') || k.includes('privacy')) return <Lock size={size} />
  if (k.includes('inspect') || k.includes('info') || k.includes('compare') || k.includes('repair')) return <Search size={size} />
  if (k.includes('validator') || k.includes('check')) return <CheckSquare size={size} />
  if (k.includes('sign') || k.includes('handwriting')) return <PenTool size={size} />
  if (k.includes('invoice') || k.includes('receipt') || k.includes('payslip') || k.includes('rent')) return <Receipt size={size} />
  if (k.includes('chart')) return <BarChart3 size={size} />
  if (k.includes('excel') || k.includes('spreadsheet') || k.includes('csv')) return <FileSpreadsheet size={size} />
  if (k.includes('calc')) return <Calculator size={size} />
  if (k.includes('dev') || k.includes('json')) return <Code2 size={size} />
  if (k.includes('audio') || k.includes('video') || k.includes('recorder') || k.includes('media')) return <Mic size={size} />
  if (k.includes('printable') || k.includes('calendar') || k.includes('planner')) return <Calendar size={size} />
  if (k.includes('qr') || k.includes('barcode')) return <QrCode size={size} />
  if (k.includes('bg') || k.includes('background') || k.includes('remove')) return <Wand2 size={size} />
  if (k.includes('filter') || k.includes('effect') || k.includes('pro') || k.includes('dark mode')) return <Sparkles size={size} />
  if (k.includes('layout') || k.includes('imposition') || k.includes('booklet') || k.includes('n-up') || k.includes('margin') || k.includes('geometry')) return <Sliders size={size} />
  if (k.includes('images') || k.includes('collage') || k.includes('exam') || k.includes('passport') || k.includes('id card')) return <Images size={size} />
  if (k.includes('image') || k.includes('photo')) return <Image size={size} />
  if (k.includes('security') || k.includes('form')) return <ShieldCheck size={size} />
  return <FileText size={size} />
}

export function ToolIcon({ label, color, bg, size = 48 }: { label: string; color: string; bg: string; size?: number }) {
  const iconSize = Math.round(size * 0.42)
  return (
    <div style={{
      width: size, height: size, background: bg, color: color,
      border: `1.5px solid ${color}33`, borderRadius: size > 30 ? 14 : 8,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      flexShrink: 0, transition: 'transform 0.2s ease',
    }}>
      {getIcon(label, iconSize)}
    </div>
  )
}

export function Spinner({ size = 'sm' }: { size?: 'sm' | 'lg' }) {
  return <div className={size === 'lg' ? 'spinner-lg' : 'spinner'} />
}

export function Alert({ type, message, onClose }: { type: 'error' | 'success'; message: string; onClose?: () => void }) {
  const isErr = type === 'error'
  return (
    <div className="flex items-start gap-3 px-4 py-3 rounded-xl text-sm" style={{
      background: isErr ? 'rgba(245,158,11,0.08)' : 'rgba(16,185,129,0.08)',
      border: `1px solid ${isErr ? 'rgba(245,158,11,0.25)' : 'rgba(16,185,129,0.25)'}`,
    }}>
      {isErr ? <AlertCircle size={16} className="shrink-0 mt-0.5" style={{ color: '#FBBF24' }} />
              : <CheckCircle size={16} className="shrink-0 mt-0.5" style={{ color: '#10B981' }} />}
      <span className="flex-1" style={{ color: 'var(--text)', fontFamily: 'Dosis, sans-serif' }}>{message}</span>
      {onClose && <button onClick={onClose} style={{ color: 'var(--text-3)' }}><X size={14} /></button>}
    </div>
  )
}

export function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="text-xs font-semibold uppercase tracking-widest mb-3" style={{ color: 'var(--text-3)', fontFamily: 'Dosis, sans-serif' }}>{children}</p>
}

export function OptionRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 py-3" style={{ borderBottom: '1px solid var(--border)' }}>
      <label className="text-xs font-medium" style={{ color: 'var(--text-2)', fontFamily: 'Dosis, sans-serif' }}>{label}</label>
      {children}
    </div>
  )
}