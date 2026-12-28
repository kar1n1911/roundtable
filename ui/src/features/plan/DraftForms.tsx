/** From idea to draft: the generator, the banner while a model drafts, and changes in words. */
import { useRoomForm, useSnapshot, useStudio, useStudioState } from '../../app/studio'
import { SelectField, TextArea } from '../../components/fields'
import { Button, Card, Hint, Row, Warning } from '../../components/ui'
import type { PlanView } from '../../state/room-views'
import { runDraft, stopDraft } from './plan-drafting'
import { t } from '../../i18n'

/** An empty value asks the engine to detect the runner from the project. */
const testRunners = () => [
  { value: '', label: t('自动推断') },
  ...['node', 'npm', 'python', 'cargo', 'go'].map((value) => ({ value, label: value })),
]

export function DraftingBanner() {
  const studio = useStudio()
  const { room, online } = useSnapshot()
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
    </Card>
  )
}

export function GenerateForm({ repo, title }: { repo: string; title: string }) {
  const studio = useStudio()
  const { room, online } = useSnapshot()
  const [goal, setGoal] = useRoomForm('plan', '')
  const [testRunner, setTestRunner] = useRoomForm('plan-runner', '')
  const generate = async () => {
    const text = goal.trim()
    if (!text) throw new Error(t('请先写下想改善什么'))
    const payload = { action: 'generate_draft', room, repo, goal: text, test_runner: testRunner } as const
    if (await runDraft(studio, payload)) studio.store.clearSentText(room, 'plan', text)
  }
  return (
    <Card className="flex flex-col gap-3">
      <h3 className="text-[17px]">{title}</h3>
      <TextArea
        id="plan-goal"
        label={t('想法')}
        value={goal}
        maxLength={4000}
        rows={4}
        placeholder={t('哪里不方便，或者想做成什么样？圆桌会提出目标、任务和验收标准。')}
        onChange={setGoal}
        onSubmit={generate}
      />
      <Row className="items-end justify-between">
        <SelectField
          id="plan-runner"
          label={t('测试方式')}
          value={testRunner}
          options={testRunners()}
          onChange={setTestRunner}
        />
        <Button variant="primary" trailingIcon="arrowRight" disabled={!online} onPress={generate}>
          {t('生成草案')}
        </Button>
      </Row>
    </Card>
  )
}

export function RevisionForm({ plan, repo }: { plan: PlanView; repo: string }) {
  const studio = useStudio()
  const { room, online } = useSnapshot()
  const [change, setChange] = useRoomForm('plan-change', '')
  const revise = async () => {
    const text = change.trim()
    if (!text) throw new Error(t('请写下想怎么改'))
    const isRevised = await runDraft(studio, { action: 'revise_draft', room, repo, change: text })
    if (isRevised) studio.store.clearSentText(room, 'plan-change', text)
  }
  return (
    <Card attention={plan.question !== ''} className="flex flex-col gap-3">
      <h3 className="text-[17px]">{plan.question ? t('回答或修改') : t('提出修改')}</h3>
      {plan.question && <Warning>{plan.question}</Warning>}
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
    </Card>
  )
}
