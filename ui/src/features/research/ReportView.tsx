/** Published stages of one round, with the actions that build on them. Used by 想法 and 历史. */
import type { Studio } from '../../app/create-studio'
import { useAsyncResource, useRoomForm, useStudio, useStudioState } from '../../app/studio'
import { Checkbox, Segmented } from '../../components/fields'
import { Button, ResourceStatus, Row } from '../../components/ui'
import type { ContinuationKind } from '../../protocol/types'
import { readPlan } from '../../state/room-views'
import { CONTINUATION_LABELS, phaseLabel, shortRound } from '../labels'
import { ReportDocuments, type ReportLayout } from './ReportDocuments'
import { t } from '../../i18n'

const CONTINUATION_KINDS: ContinuationKind[] = ['ask', 'experiment', 'review', 'revise']
const layouts = (): { value: ReportLayout; label: string }[] => [
  { value: 'arena', label: t('并排竞技场') },
  { value: 'reader', label: t('单栏精读') },
]
/** The engine refuses longer ideas. */
const MAX_GOAL_LENGTH = 4000

export interface PublishedRound {
  round: string
  question: string
  phases: string[]
}

async function copyMarkdown({ controller, notify, store }: Studio, report: PublishedRound) {
  const { room } = store.state
  const sections = [`# ${report.question || 'Roundtable'}`]
  for (const phase of report.phases) {
    sections.push(`## ${phaseLabel(phase)}`)
    for (const entry of await controller.loadReport(room, report.round, phase)) {
      sections.push(`### ${entry.label} · ${entry.who}\n\n${entry.body}`)
    }
  }
  await navigator.clipboard.writeText(sections.join('\n\n'))
  notify(t('已复制 {round} 的 Markdown 报告', { round: shortRound(report.round) }))
}

/** Fills in the idea, or a change request while a draft waits. The user still sends it. */
async function planFromReport({ controller, navigate, store }: Studio, report: PublishedRound) {
  const { room, snapshot } = store.state
  const phase = report.phases.at(-1) ?? 'summary'
  const documents = await controller.loadReport(room, report.round, phase)
  const conclusion = documents.map((entry) => entry.body).join('\n\n')
  const goal = t('根据研究结论制定计划。\n\n研究题目：{question}\n\n研究结论：\n{conclusion}', { question: report.question, conclusion })
  const hasDraft = snapshot !== null && readPlan(snapshot)?.status === 'draft'
  store.setForm(room, hasDraft ? 'plan-change' : 'plan', goal.slice(0, MAX_GOAL_LENGTH))
  navigate('plan')
}

function ReportActions({ report, phase }: { report: PublishedRound; phase: string }) {
  const studio = useStudio()
  const { round } = report
  const hasProject = useStudioState((state) => Boolean(state.snapshot?.project))
  const continueWith = (kind: ContinuationKind) => {
    studio.store.update({ continuation: { round, phase, kind } })
    studio.navigate('research')
    // The composer may only appear with the next render.
    setTimeout(() => document.getElementById('research-question')?.focus())
  }
  return (
    <Row>
      {CONTINUATION_KINDS.map((kind) => (
        <Button key={kind} onPress={() => continueWith(kind)}>
          {CONTINUATION_LABELS[kind]}
        </Button>
      ))}
      {hasProject && (
        <Button icon="plan" onPress={() => planFromReport(studio, report)}>
          {t('据此生成计划')}
        </Button>
      )}
    </Row>
  )
}

interface ReportViewProps {
  report: PublishedRound
  /** False while other work runs: a new round cannot start then. */
  canContinue: boolean
  /** Stage to show first, such as the one a follow-up was based on. */
  initialPhase?: string
}

export function ReportView({ report, canContinue, initialPhase = '' }: ReportViewProps) {
  const studio = useStudio()
  const { round, phases } = report
  const room = useStudioState((state) => state.room)
  const [chosenPhase, choosePhase] = useRoomForm(`report-phase:${round}`, initialPhase)
  const [layout, setLayout] = useRoomForm<ReportLayout>('report-layout', 'arena')
  const [named, setNamed] = useRoomForm('report-named', false)
  const phase = phases.includes(chosenPhase) ? chosenPhase : (phases.at(-1) ?? '')
  const { data, failure, retry } = useAsyncResource(`${room}/${round}/${phase}`, () =>
    studio.controller.loadReport(room, round, phase),
  )
  return (
    <section className="flex flex-col gap-3">
      <Row className="justify-between">
        <Segmented
          label={t('已公开的阶段')}
          value={phase}
          options={phases.map((value) => ({ value, label: phaseLabel(value) }))}
          onChange={choosePhase}
        />
        <Button icon="copy" title={t('复制全部已公开阶段')} onPress={() => copyMarkdown(studio, report)}>
          {t('复制 Markdown')}
        </Button>
      </Row>
      {data && data.length > 1 && (
        <Row className="justify-between">
          <Segmented label={t('阅读方式')} value={layout} options={layouts()} onChange={setLayout} />
          <Checkbox label={t('显示作者')} checked={named} onChange={setNamed} />
        </Row>
      )}
      {data ? (
        <ReportDocuments key={phase} documents={data} layout={layout} named={named} />
      ) : (
        <ResourceStatus failure={failure} loadingText={t('正在读取已公开的稿件…')} retry={retry} />
      )}
      {canContinue && <ReportActions report={report} phase={phase} />}
    </section>
  )
}
