import { ChevronLeft, ChevronRight, Sparkles, type LucideIcon } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import type { Lang } from '../../core/types'

export function Brand() {
  return <span className="brand" role="img" aria-label="RunFlex"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><span aria-hidden="true">runflex<span className="brand-dot">.</span></span></span>
}

/** The screen's top bar: an optional back button, a centered title, and an optional step counter with its progress. */
export function TopBar({ lang, title, onBack, step }: { lang: Lang; title: string; onBack?: () => void; step?: { index: number; total: number } }) {
  return <>
    {onBack && <button type="button" className="icon-button" onClick={onBack} aria-label={lang === 'ko' ? '이전 화면' : 'Go back'}><ChevronLeft size={22} aria-hidden="true" /></button>}
    <span className="topbar-title">{title}</span>
    {step && <span className="topbar-side" aria-label={lang === 'ko' ? `${step.total}단계 중 ${step.index}단계` : `Step ${step.index} of ${step.total}`}>{step.index} / {step.total}</span>}
    {step && <span className="topbar-progress" aria-hidden="true"><i style={{ width: `${(step.index / step.total) * 100}%` }} /></span>}
  </>
}

export function PageIntro({ title, kicker, children }: { title: string; kicker?: string; children?: ReactNode }) {
  return (
    <header className="page-heading feature-heading">
      {kicker && <p className="eyebrow">{kicker}</p>}
      <h1>{title}</h1>
      {children && <p className="muted">{children}</p>}
    </header>
  )
}

export function FeatureLink({ icon: Icon, title, description, onClick, outline = false }: {
  icon: LucideIcon; title: string; description?: string; onClick: () => void; outline?: boolean
}) {
  const id = useId()
  return (
    <button className={outline ? 'feature-link outline' : 'feature-link'} type="button" aria-labelledby={id} aria-describedby={description ? `${id}-description` : undefined} onClick={onClick}>
      <span className="section-icon sage"><Icon size={19} strokeWidth={1.8} aria-hidden="true" /></span>
      <span className="feature-link-copy"><strong id={id}>{title}</strong>{description && <small id={`${id}-description`}>{description}</small>}</span>
      <ChevronRight size={18} aria-hidden="true" />
    </button>
  )
}

/** A text link that leads to another screen. */
export function MoreLink({ children, onClick, center = false }: { children: ReactNode; onClick: () => void; center?: boolean }) {
  return <button type="button" className={center ? 'link center' : 'link'} onClick={onClick}>{children}<ChevronRight size={15} aria-hidden="true" /></button>
}

export function Note({ icon: Icon = Sparkles, warm = false, children }: { icon?: LucideIcon; warm?: boolean; children: ReactNode }) {
  return <p className={warm ? 'note warm' : 'note'}><Icon size={16} aria-hidden="true" /><span>{children}</span></p>
}

/** One row of a field group: the label and its hint on the left, a compact control on the right. */
export function FieldRow({ label, hint, htmlFor, children }: { label: ReactNode; hint?: ReactNode; htmlFor: string; children: ReactNode }) {
  return <div className="field-row">
    <div className="field-row-label"><label htmlFor={htmlFor}>{label}</label>{hint && <small>{hint}</small>}</div>
    {children}
  </div>
}

export function Chips<T extends string | number>({ title, hint, values, selected, onSelect, label, variant = 'chips' }: {
  title: string; hint?: string; values: readonly T[]; selected: readonly T[]; onSelect: (value: T) => void
  label: (value: T, index: number) => string; variant?: 'chips' | 'days' | 'even'
}) {
  return <fieldset className="form-section">
    <legend className="form-label">{title}{hint && <small>{hint}</small>}</legend>
    <div className={variant === 'days' ? 'day-chips' : variant === 'even' ? 'chips even' : 'chips'}>
      {values.map((value, index) => <button key={value} type="button" aria-pressed={selected.includes(value)} onClick={() => onSelect(value)}>{label(value, index)}</button>)}
    </div>
  </fieldset>
}
