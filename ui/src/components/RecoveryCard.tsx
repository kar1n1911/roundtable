/** What to do with work that did not pass: fix only that, or start over. One optional note goes with either. */
import { type ReactNode, useState } from 'react'
import { TextArea } from './fields'
import { Button, Card, Row, Warning } from './ui'
import { t } from '../i18n'

interface RecoveryCardProps {
  id: string
  title: string
  detail?: string
  /** Links to what did not pass. */
  items?: ReactNode
  note: string
  onNoteChange(note: string): void
  placeholder: string
  disabled: boolean
  /** Left out when there is nothing to keep. */
  onFix?: () => unknown
  onRewrite: () => unknown
}

export function RecoveryCard(props: RecoveryCardProps) {
  const { onFix, onRewrite } = props
  // Both choices act on the same snapshot, even while the engine is still finding seats.
  const [pending, setPending] = useState(false)
  const disabled = props.disabled || pending
  const submit = async (action: () => unknown) => {
    if (disabled) return
    setPending(true)
    try {
      await action()
    } finally {
      setPending(false)
    }
  }
  return (
    <Card attention className="flex flex-col gap-3">
      <h3 className="text-[17px]">{props.title}</h3>
      {props.detail && <Warning>{props.detail}</Warning>}
      {props.items && <Row>{props.items}</Row>}
      <TextArea
        id={props.id}
        label={t('备注')}
        value={props.note}
        maxLength={4000}
        rows={2}
        placeholder={props.placeholder}
        onChange={props.onNoteChange}
      />
      <Row>
        {onFix && (
          <Button variant="primary" icon="refresh" disabled={disabled} onPress={() => submit(onFix)}>
            {t('只修改未通过的内容')}
          </Button>
        )}
        <Button variant={onFix ? 'outline' : 'primary'} icon="pencil" disabled={disabled} onPress={() => submit(onRewrite)}>
          {t('重新写整个方案')}
        </Button>
      </Row>
    </Card>
  )
}
