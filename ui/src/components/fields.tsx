/** Labelled form controls. All are controlled: the value always comes from the caller. */
import { type KeyboardEvent, type Ref, useId, useRef } from 'react'
import { useStudio } from '../app/studio'

export interface SelectOption {
  value: string
  label: string
}

interface TextFieldProps {
  id?: string
  label: string
  value: string
  onChange(value: string): void
  placeholder?: string
  maxLength?: number
  suggestions?: string[]
  type?: 'text' | 'password'
  className?: string
}

export function TextField(props: TextFieldProps) {
  const listId = useId()
  return (
    <label className={`field ${props.className ?? ''}`}>
      <span className="field-label">{props.label}</span>
      <input
        id={props.id}
        type={props.type}
        autoComplete={props.type === 'password' ? 'new-password' : undefined}
        className="input"
        value={props.value}
        placeholder={props.placeholder}
        maxLength={props.maxLength}
        list={props.suggestions?.length ? listId : undefined}
        spellCheck={false}
        onChange={(event) => props.onChange(event.target.value)}
      />
      {props.suggestions?.length ? (
        <datalist id={listId}>
          {props.suggestions.map((suggestion) => (
            <option key={suggestion} value={suggestion} />
          ))}
        </datalist>
      ) : null}
    </label>
  )
}

interface TextAreaProps {
  id?: string
  /** Read out by screen readers; the placeholder explains the field visually. */
  label: string
  value: string
  onChange(value: string): void
  /** Called on Cmd/Ctrl + Enter. */
  onSubmit?: () => unknown
  /** Enter alone submits as well. Shift + Enter then starts a new line. */
  submitOnEnter?: boolean
  placeholder?: string
  maxLength?: number
  rows?: number
  className?: string
  ref?: Ref<HTMLTextAreaElement>
}

export function TextArea(props: TextAreaProps) {
  const { run } = useStudio()
  const { onSubmit, submitOnEnter } = props
  const isSubmitting = useRef(false)
  const submitOnShortcut = (event: KeyboardEvent) => {
    const isShortcut = event.key === 'Enter' && (event.metaKey || event.ctrlKey || (submitOnEnter && !event.shiftKey))
    // Enter also confirms a word in an input method. Safari reports that only through the key code.
    const isComposing = event.nativeEvent.isComposing || event.keyCode === 229
    if (!onSubmit || !isShortcut || isComposing) return
    event.preventDefault()
    // A second Enter must not send the same text twice.
    if (isSubmitting.current) return
    isSubmitting.current = true
    void run(onSubmit).finally(() => (isSubmitting.current = false))
  }
  return (
    <textarea
      ref={props.ref}
      id={props.id}
      className={`input ${props.className ?? ''}`}
      aria-label={props.label}
      value={props.value}
      placeholder={props.placeholder}
      maxLength={props.maxLength}
      rows={props.rows ?? 3}
      onChange={(event) => props.onChange(event.target.value)}
      onKeyDown={submitOnShortcut}
    />
  )
}

interface SelectFieldProps {
  id?: string
  label: string
  value: string
  options: SelectOption[]
  onChange(value: string): unknown
  disabled?: boolean
  className?: string
}

export function SelectField(props: SelectFieldProps) {
  const { run } = useStudio()
  return (
    <label className={`field ${props.className ?? ''}`}>
      <span className="field-label">{props.label}</span>
      <select
        id={props.id}
        className="input"
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => {
          const { value } = event.target
          void run(() => props.onChange(value))
        }}
      >
        {props.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}

interface CheckboxProps {
  id?: string
  label: string
  checked: boolean
  onChange(checked: boolean): void
  disabled?: boolean
}

export function Checkbox({ id, label, checked, onChange, disabled }: CheckboxProps) {
  return (
    <label className="inline-flex items-center gap-2">
      <input
        id={id}
        type="checkbox"
        className="size-4 accent-(--rt-accent)"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  )
}

interface SegmentedProps<Value extends string> {
  label: string
  value: Value
  options: { value: Value; label: string; title?: string }[]
  onChange(value: Value): unknown
  disabled?: boolean
  className?: string
}

export function Segmented<Value extends string>(props: SegmentedProps<Value>) {
  const { run } = useStudio()
  return (
    <div className={`segmented ${props.className ?? ''}`} role="radiogroup" aria-label={props.label}>
      {props.options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          className="segment"
          aria-checked={option.value === props.value}
          title={option.title}
          disabled={props.disabled}
          onClick={() => void run(() => option.value !== props.value && props.onChange(option.value))}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
