/** Small building blocks shared by every page. */
import { type ReactNode, useState } from 'react'
import { useStudio } from '../app/studio'
import { Icon, type IconName } from './icons'
import { t } from '../i18n'

export type ButtonVariant = 'primary' | 'outline' | 'ghost' | 'danger' | 'selected'
export type BadgeTone = 'neutral' | 'good' | 'warn' | 'danger' | 'info'

interface ButtonProps {
  children: ReactNode
  /** May return a promise: errors are reported, and further clicks wait for it. */
  onPress: () => unknown
  variant?: ButtonVariant
  icon?: IconName
  trailingIcon?: IconName
  disabled?: boolean
  title?: string
  className?: string
}

export function Button(props: ButtonProps) {
  const { children, onPress, variant = 'outline', icon, trailingIcon, className = '' } = props
  const { run } = useStudio()
  const [pending, setPending] = useState(false)
  const press = async () => {
    if (pending) return
    setPending(true)
    await run(onPress)
    setPending(false)
  }
  return (
    <button
      type="button"
      className={`btn btn-${variant} ${className}`}
      disabled={props.disabled}
      aria-busy={pending}
      title={props.title}
      onClick={press}
    >
      {icon && <Icon name={icon} />}
      {children}
      {trailingIcon && (
        <span className="btn-trail">
          <Icon name={trailingIcon} size={14} />
        </span>
      )}
    </button>
  )
}

interface IconButtonProps {
  icon: IconName
  label: string
  onPress: () => unknown
  pressed?: boolean
}

export function IconButton({ icon, label, onPress, pressed }: IconButtonProps) {
  const { run } = useStudio()
  return (
    <button
      type="button"
      className={`btn btn-icon ${pressed ? 'btn-selected' : 'btn-ghost'}`}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onClick={() => void run(onPress)}
    >
      <Icon name={icon} />
    </button>
  )
}

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: BadgeTone }) {
  return <span className={`badge badge-${tone}`}>{children}</span>
}

interface CardProps {
  children: ReactNode
  attention?: boolean
  className?: string
  id?: string
}

export function Card({ children, attention, className = '', id }: CardProps) {
  return (
    <section id={id} className={`card-shell ${attention ? 'card-attention' : ''}`}>
      <div className={`card-core ${className}`}>{children}</div>
    </section>
  )
}

export function Row({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`flex flex-wrap items-center gap-2 ${className}`}>{children}</div>
}

/** User and model text: React escapes it, and line breaks are kept. */
export function Prose({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <p className={`break-words whitespace-pre-wrap ${className}`}>{children}</p>
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className="text-[13px] text-muted">{children}</p>
}

export function Warning({ children }: { children: ReactNode }) {
  return <Prose className="text-warn">{children}</Prose>
}

export function CodeBlock({ children }: { children: string }) {
  return <pre className="code-block">{children}</pre>
}

interface DisclosureProps {
  summary: ReactNode
  children: ReactNode
  defaultOpen?: boolean
  /** With `onOpenChange`, the parent decides whether it is open. */
  open?: boolean
  onOpenChange?(open: boolean): void
  className?: string
}

export function Disclosure({ summary, children, defaultOpen, className = '', ...props }: DisclosureProps) {
  const [ownOpen, setOwnOpen] = useState(defaultOpen ?? false)
  const open = props.open ?? ownOpen
  const setOpen = props.onOpenChange ?? setOwnOpen
  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className={className}>
      <summary className="min-w-0 py-1 text-muted hover:text-ink">{summary}</summary>
      {/* Closed blocks can hold long scripts and diffs, so they are not rendered. */}
      {open && <div className="flex flex-col gap-2 pt-2">{children}</div>}
    </details>
  )
}

/** Loading and failure states of `useAsyncResource`. */
export function ResourceStatus(props: { failure: string; loadingText: string; retry(): void }) {
  if (!props.failure) return <Hint>{props.loadingText}</Hint>
  return (
    <Row>
      <Warning>{props.failure}</Warning>
      <Button icon="refresh" onPress={props.retry}>
        {t('重试')}
      </Button>
    </Row>
  )
}
