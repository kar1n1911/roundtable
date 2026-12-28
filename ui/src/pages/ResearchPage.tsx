/** 「想法 · 盲审」: start a blind study, follow its stages, compare what it published. */
import { useIsRoomLocked, useRoomForm, useSnapshot, useStudio } from '../app/studio'
import { Icon } from '../components/icons'
import { PageFrame } from '../components/PageFrame'
import { Button, Card, Hint, Row } from '../components/ui'
import { ROOM_STATUS_LABELS, formatDuration, joinParts, shorten, sourceLabel } from '../features/labels'
import { ReportView } from '../features/research/ReportView'
import { StudyComposer } from '../features/research/StudyComposer'
import { StudyProgress } from '../features/research/StudyProgress'
import type { RoomSnapshot } from '../protocol/types'
import { engineText } from '../state/errors'
import { type StudyView, planAttention, readPlan, readStudy } from '../state/room-views'
import { t } from '../i18n'

const projectIdeas = () => [
  t('第一次打开这个项目，我不知道该从哪里开始。'),
  t('说明主要模块如何配合，指出最值得先改进的一处。'),
  t('找出测试最薄弱的关键功能，说明风险。'),
]
const generalIdeas = () => [
  t('比较两个设计方案的限制、实现成本和验收标准。'),
  t('检查研究计划中的对照组、统计假设和潜在混杂因素。'),
  t('审查所附材料中证据最薄弱的三个结论。'),
]

function EmptyState({ hasProject }: { hasProject: boolean }) {
  const [, setQuestion] = useRoomForm('research', '')
  const prefill = (idea: string) => {
    setQuestion(idea)
    document.getElementById('research-question')?.focus()
  }
  return (
    <div className="flex flex-col gap-5 pt-[8vh]">
      <div className="flex flex-col gap-1.5">
        <h2 className="text-[28px] leading-tight">{t('有什么想法？')}</h2>
        <Hint>{t('几位成员会先独立作答，再匿名互审、复核分歧，最后汇总成报告。')}</Hint>
      </div>
      <ul className="flex flex-col">
        {(hasProject ? projectIdeas() : generalIdeas()).map((idea) => (
          <li key={idea} className="border-t border-line last:border-b">
            <button
              type="button"
              className="flex w-full items-center justify-between gap-3 py-3 text-left hover:text-accent"
              onClick={() => prefill(idea)}
            >
              {idea}
              <Icon name="arrowRight" size={14} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function PlanReminder({ snapshot }: { snapshot: RoomSnapshot }) {
  const { navigate } = useStudio()
  const plan = readPlan(snapshot)
  const attention = planAttention(plan)
  if (!plan || !attention) return null
  const goal = plan.spec ? shorten(plan.spec.goal, 70) : ''
  return (
    <Card attention>
      <Row className="justify-between">
        <span>{joinParts(t('计划 v{version} {label}', { version: plan.version, label: ROOM_STATUS_LABELS[attention] }), goal)}</span>
        <Button variant="primary" trailingIcon="arrowRight" onPress={() => navigate('plan')}>
          {t('查看计划')}
        </Button>
      </Row>
    </Card>
  )
}

function Study({ study, canContinue }: { study: StudyView; canContinue: boolean }) {
  const details = joinParts(
    study.phase === 'cancelled' && t('已取消'),
    !study.active && study.elapsedSeconds !== null && formatDuration(study.elapsedSeconds),
    study.calls !== null && t('{calls} 次调用', { calls: study.calls }),
    study.source && t('来源 {source}', { source: sourceLabel(study.source) }),
    engineText(study.staffing),
  )
  const report = { round: study.round, question: study.question, phases: study.published }
  return (
    <>
      <header className="flex flex-col gap-1">
        <h2 className="text-[22px] leading-snug break-words whitespace-pre-wrap">
          {study.question || t('正在研究')}
        </h2>
        {details && <Hint>{details}</Hint>}
      </header>
      <StudyProgress study={study} />
      {study.published.length > 0 && (
        <ReportView key={study.round} report={report} canContinue={canContinue} />
      )}
    </>
  )
}

export function ResearchPage() {
  const snapshot = useSnapshot()
  const locked = useIsRoomLocked()
  const study = readStudy(snapshot)
  const footer = locked ? <Hint>{t('当前工作进行中，切换页面不会中止。')}</Hint> : <StudyComposer />
  return (
    <PageFrame wide footer={footer}>
      <PlanReminder snapshot={snapshot} />
      {study ? (
        <Study study={study} canContinue={!locked} />
      ) : (
        <EmptyState hasProject={snapshot.project !== null} />
      )}
    </PageFrame>
  )
}
