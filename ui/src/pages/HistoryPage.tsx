/** 「研究历史」: published rounds, how they build on each other, and their reports. */
import { useEffect } from 'react'
import { useIsRoomLocked, useRoomForm, useStudio, useStudioState } from '../app/studio'
import { PageFrame } from '../components/PageFrame'
import { Badge, Button, Hint, Prose, Row } from '../components/ui'
import {
  CONTINUATION_LABELS,
  phaseLabel,
  shortRound,
  shorten,
  sourceLabel,
} from '../features/labels'
import { ReportView } from '../features/research/ReportView'
import type { StudyHistoryItem } from '../protocol/types'
import { t } from '../i18n'

interface LineageProps {
  item: StudyHistoryItem
  history: StudyHistoryItem[]
  onOpen(round: string, phase?: string): void
}

/** The round this one started from, and the rounds that started from it. */
function Lineage({ item, history, onOpen }: LineageProps) {
  const { source } = item
  const followUps = history.filter((candidate) => candidate.source?.round === item.round)
  return (
    <>
      {source && (
        <Button
          variant="ghost"
          icon="link"
          disabled={!history.some((candidate) => candidate.round === source.round)}
          onPress={() => onOpen(source.round, source.phase)}
        >
          {t('来源 · {source}', { source: sourceLabel(source) })}
        </Button>
      )}
      {followUps.map((followUp) => (
        <Button
          key={followUp.round}
          variant="ghost"
          icon="arrowRight"
          onPress={() => onOpen(followUp.round)}
        >
          {t('后续 · {source} · {round}', { source: followUp.source && CONTINUATION_LABELS[followUp.source.kind], round: shortRound(followUp.round) })}
        </Button>
      ))}
    </>
  )
}

function RoundRow({ item, history, onOpen }: LineageProps) {
  const lastPhase = item.phases.at(-1)
  const isComplete = item.phases.includes('summary')
  return (
    <li className="flex flex-col gap-2 border-t border-line py-4">
      <Row className="font-mono text-xs text-muted">
        {shortRound(item.round)}
        {!isComplete && (
          <Badge tone="warn">
            {lastPhase ? t('没有综合报告，停在{phase}', { phase: phaseLabel(lastPhase) }) : t('没有公开稿件')}
          </Badge>
        )}
      </Row>
      <Prose className="font-heading text-[17px]">{shorten(item.question, 160)}</Prose>
      <Row>
        <Button disabled={!lastPhase} onPress={() => onOpen(item.round)}>
          {t('查看报告')}
        </Button>
        <Lineage item={item} history={history} onOpen={onOpen} />
      </Row>
    </li>
  )
}

export function HistoryPage() {
  const { controller, run } = useStudio()
  const history = useStudioState((state) => state.history)
  const locked = useIsRoomLocked()
  const [openRound, setOpenRound] = useRoomForm('history-round', { round: '', phase: '' })
  useEffect(() => {
    void run(() => controller.loadHistory())
  }, [controller, run])

  const open = (round: string, phase = '') => setOpenRound({ round, phase })
  const item = history.find((candidate) => candidate.round === openRound.round)
  if (!item) {
    return (
      <PageFrame>
        {!history.length && <Hint>{t('当前房间还没有已公开的研究。')}</Hint>}
        <ul>
          {history.map((entry) => (
            <RoundRow key={entry.round} item={entry} history={history} onOpen={open} />
          ))}
        </ul>
      </PageFrame>
    )
  }
  return (
    <PageFrame wide>
      <Row>
        <Button icon="chevronLeft" onPress={() => open('')}>
          {t('全部研究')}
        </Button>
        <Lineage item={item} history={history} onOpen={open} />
      </Row>
      <h2 className="text-[22px] leading-snug break-words whitespace-pre-wrap">{item.question}</h2>
      <ReportView
        key={`${item.round}/${openRound.phase}`}
        report={item}
        initialPhase={openRound.phase}
        canContinue={!locked}
      />
    </PageFrame>
  )
}
