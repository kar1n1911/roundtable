/** The look of the composer: text, files and a row of tools. It does not know what the text is for. */
import { type DragEvent, type ReactNode, useRef, useState } from 'react'
import { useStudio } from '../../app/studio'
import { TextArea } from '../../components/fields'
import { Icon } from '../../components/icons'
import { Card, IconButton, Row } from '../../components/ui'
import { ACCEPTED_FILES, type Attachment, addAttachments, readAttachment } from './attachments'
import { t } from '../../i18n'

const COMPOSER_ID = 'omni-input'
/** Long texts belong into a file. */
const MAX_LENGTH = 4000

export const focusComposer = () => document.getElementById(COMPOSER_ID)?.focus()

interface ComposerBoxProps {
  label: string
  placeholder: string
  value: string
  onChange(value: string): void
  files: Attachment[]
  onFilesChange(files: Attachment[]): void
  /** Runs on Enter. */
  onSubmit: () => unknown
  /** Above the text: what it is about, and suggestions. */
  children?: ReactNode
  /** Below the text, next to the button for files. */
  tools?: ReactNode
  actions: ReactNode
}

function FileChips({ files, onFilesChange }: Pick<ComposerBoxProps, 'files' | 'onFilesChange'>) {
  if (!files.length) return null
  return (
    <Row>
      {files.map((file) => (
        <span key={file.name} className="omni-chip" data-file={file.name}>
          <Icon name="file" size={12} />
          <span className="truncate">{file.name}</span>
          <button
            type="button"
            aria-label={t('移除 {name}', { name: file.name })}
            onClick={() => onFilesChange(files.filter((other) => other !== file))}
          >
            <Icon name="close" size={11} />
          </button>
        </span>
      ))}
    </Row>
  )
}

export function ComposerBox(props: ComposerBoxProps) {
  const { files, onFilesChange } = props
  const { run } = useStudio()
  const picker = useRef<HTMLInputElement>(null)
  const [isTarget, setIsTarget] = useState(false)

  const attach = (list: FileList) =>
    run(async () => {
      const added = await Promise.all([...list].map(readAttachment))
      onFilesChange(addAttachments(files, added))
    })
  const drag = (event: DragEvent, isOver: boolean) => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    setIsTarget(isOver)
  }
  return (
    <div
      id="omni-composer"
      data-drop={isTarget}
      onDragOver={(event) => drag(event, true)}
      onDragLeave={(event) => drag(event, false)}
      onDrop={(event) => {
        drag(event, false)
        if (event.dataTransfer.files.length) void attach(event.dataTransfer.files)
      }}
    >
      <Card className="flex flex-col gap-2">
        {props.children}
        <TextArea
          id={COMPOSER_ID}
          label={props.label}
          className="input-bare cv-goal"
          rows={1}
          maxLength={MAX_LENGTH}
          value={props.value}
          placeholder={props.placeholder}
          onChange={props.onChange}
          onSubmit={props.onSubmit}
          submitOnEnter
        />
        <FileChips files={files} onFilesChange={onFilesChange} />
        <Row>
          <IconButton
            icon="attach"
            label={t('添加参考文件（也可拖入，每个小于 32 KiB）')}
            onPress={() => picker.current?.click()}
          />
          <input
            ref={picker}
            id="omni-files"
            type="file"
            hidden
            multiple
            accept={ACCEPTED_FILES}
            onChange={(event) => {
              const { files: list } = event.target
              // Clearing the field lets the same file be picked again, but also empties the list.
              if (list?.length) void attach(list).finally(() => picker.current && (picker.current.value = ''))
            }}
          />
          {props.tools}
          <span className="flex-1" />
          {props.actions}
        </Row>
      </Card>
    </div>
  )
}
