/** 「过往记录」: studies and discussions from before the studio, to read in a dialog. */
import { useEffect } from 'react'
import { useRoomForm, useSnapshot, useStudio, useStudioState } from '../../app/studio'
import { Modal } from '../../components/Modal'
import { NoticeBar } from '../../components/NoticeBar'
import { PageFrame } from '../../components/PageFrame'
import { Badge, Button, Disclosure, Hint, IconButton, Prose, Row } from '../../components/ui'
import {
  CONTINUATION_LABELS,
  phaseLabel,
  shortRound,
  shorten,
  sourceLabel,
} from '../labels'
import { Timeline } from './Timeline'
import { ReportView } from '../research/ReportView'
import { StudyProgress } from '../research/StudyProgress'
import type { StudyHistoryItem } from '../../protocol/types'
import { readStudy } from '../../state/room-views'
import { t } from '../../i18n'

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

function RecordList() {
  const { controller, run } = useStudio()
  const history = useStudioState((state) => state.history)
  const snapshot = useSnapshot()
  const study = readStudy(snapshot)
  const [openRound, setOpenRound] = useRoomForm('history-round', { round: '', phase: '' })
  useEffect(() => {
    void run(() => controller.loadHistory())
  }, [controller, run])

  const open = (round: string, phase = '') => setOpenRound({ round, phase })
  const item = history.find((candidate) => candidate.round === openRound.round)
  if (!item) {
    return (
      <PageFrame>
        <Hint>{t('这里只供查阅。新的目标和提问从工作台输入。')}</Hint>
        {/* A study started elsewhere locks the room, so it can be stopped from here. */}
        {study?.active && (
          <>
            <h2 className="text-[22px] leading-snug break-words">{study.question || t('正在研究')}</h2>
            <StudyProgress study={study} />
          </>
        )}
        {!history.length && !snapshot.events.length && <Hint>{t('这个房间没有过往记录。')}</Hint>}
        <ul>
          {history.map((entry) => (
            <RoundRow key={entry.round} item={entry} history={history} onOpen={open} />
          ))}
        </ul>
        {snapshot.events.length > 0 && (
          <Disclosure summary={t('讨论记录 · {count} 条', { count: snapshot.events.length })}>
            <Timeline events={snapshot.events} />
          </Disclosure>
        )}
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
      />
    </PageFrame>
  )
}

export function RecordsModal() {
  const { store } = useStudio()
  const isOpen = useStudioState((state) => state.recordsOpen && state.snapshot !== null)
  if (!isOpen) return null
  const close = () => store.update({ recordsOpen: false })
  return (
    <Modal label={t('过往记录')} onClose={close} className="mt-[7vh] w-[min(980px,94vw)] max-w-none">
      <div className="flex h-[min(760px,84vh)] flex-col">
        <header className="flex shrink-0 items-center justify-between py-2 pr-2 pl-5">
          <h2 className="text-[17px]">{t('过往记录')}</h2>
          <IconButton icon="close" label={t('关闭')} onPress={close} />
        </header>
        <NoticeBar />
        <RecordList />
      </div>
    </Modal>
  )
}
