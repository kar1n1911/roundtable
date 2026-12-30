/** Text settings that are only sent when the user saves them. */
import { type FormEvent, type ReactNode, useId, useState } from 'react'
import { useStudio } from '../../app/studio'
import { Button } from '../../components/ui'
import { t } from '../../i18n'

interface SavedFieldProps {
  name: string
  label: string
  saved: string
  placeholder?: string
  suggestions?: string[]
  /** Offers to return to the default. */
  resetLabel?: string
  /** An empty value cannot be saved. */
  required?: boolean
  /** Null for an empty value or the default. */
  onSave(value: string | null): Promise<void>
  children?: ReactNode
}

export function SavedField(props: SavedFieldProps) {
  const { run } = useStudio()
  const listId = useId()
  /** Null while the field shows the saved value. */
  const [draft, setDraft] = useState<string | null>(null)
  const value = draft ?? props.saved
  const canSave = value.trim() !== props.saved && (!props.required || value.trim() !== '')
  const save = async (next: string | null) => {
    await props.onSave(next)
    setDraft(null)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (canSave) void run(() => save(value.trim() || null))
  }
  return (
    <form className="field" onSubmit={submit}>
      <label className="field-label" htmlFor={`${listId}-input`}>
        {props.label}
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id={`${listId}-input`}
          name={props.name}
          className="input min-w-0 flex-1 basis-48 font-mono text-[12.5px]"
          value={value}
          placeholder={props.placeholder}
          list={props.suggestions?.length ? listId : undefined}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button disabled={!canSave} onPress={() => save(value.trim() || null)}>
          {t('保存')}
        </Button>
        {props.resetLabel && (
          <Button variant="ghost" onPress={() => save(null)}>
            {props.resetLabel}
          </Button>
        )}
      </div>
      {props.suggestions?.length ? (
        <datalist id={listId}>
          {props.suggestions.map((suggestion) => (
            <option key={suggestion} value={suggestion} />
          ))}
        </datalist>
      ) : null}
      {props.children}
    </form>
  )
}
