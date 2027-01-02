/** The banner while a model drafts, and changes to a draft in words. */
import { useRoomForm, useSnapshot, useStudio, useStudioState } from '../../app/studio'
import { TextArea } from '../../components/fields'
import { Button, Card, Disclosure, Hint, Row, Warning } from '../../components/ui'
import { isAdvancing, readAutomation } from '../../state/automation'
import type { PlanView } from '../../state/room-views'
import { AutomationLine } from '../automation/AutomationLine'
import { isAutomatic } from '../automation/automation-controls'
import { runDraft, stopDraft } from './plan-drafting'
import { t } from '../../i18n'

export function DraftingBanner() {
  const studio = useStudio()
  const snapshot = useSnapshot()
  const { room, online } = snapshot
  const answerLost = useStudioState((state) => state.drafting.get(room)?.answerLost === true)
  const askToStop = () =>
    studio.confirm({
      message: t('停止起草？本次结果会丢弃，已消耗的额度不会退回。'),
      confirmLabel: t('停止起草'),
      tone: 'danger',
      onConfirm: () => stopDraft(studio, room),
    })
  return (
    <Card className="flex flex-col gap-1">
      <Row className="justify-between">
        <span className="flex items-center gap-2 font-medium">
          <span className="pulse size-2 rounded-full bg-accent" />
          {t('正在起草计划…')}
        </span>
        <Button variant="danger" icon="stop" disabled={!online} onPress={askToStop}>
          {t('停止起草')}
        </Button>
      </Row>
      <Hint>
        {answerLost
          ? t('等待已超过 Orca 的单次请求时限，草案完成后会自动显示。长时间没有结果时，请停止后重试。')
          : t('通常需要几分钟，期间可以切换到其他项目。')}
      </Hint>
      {isAdvancing(readAutomation(snapshot)) && <AutomationLine />}
    </Card>
  )
}

/** New goals start in the studio. This only answers or corrects the draft, so it stays folded away. */
export function RevisionForm({ plan, repo }: { plan: PlanView; repo: string }) {
  const studio = useStudio()
  const { room, online } = useSnapshot()
  const [change, setChange] = useRoomForm('plan-change', '')
  const revise = async () => {
    const text = change.trim()
    if (!text) throw new Error(t('请写下想怎么改'))
    const isRevised = await runDraft(studio, { action: 'revise_draft', room, repo, change: text, auto: isAutomatic(studio) })
    if (isRevised) studio.store.clearSentText(room, 'plan-change', text)
  }
  const fields = (
    <>
      <TextArea
        id="plan-change"
        label={t('修改要求')}
        value={change}
        maxLength={4000}
        placeholder={t('想怎么改？例如：先不做第二个任务。没提到的部分保持不变。')}
        onChange={setChange}
        onSubmit={revise}
      />
      <Row>
        <Button icon="pencil" disabled={!online} onPress={revise}>
          {t('重新起草')}
        </Button>
      </Row>
    </>
  )
  if (!plan.question) return <Disclosure summary={t('修改这份草案')}>{fields}</Disclosure>
  return (
    <Card attention className="flex flex-col gap-3">
      <h3 className="text-[17px]">{t('回答或修改')}</h3>
      <Warning>{plan.question}</Warning>
      {fields}
    </Card>
  )
}
