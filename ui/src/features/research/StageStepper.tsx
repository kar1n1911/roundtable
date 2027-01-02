/** The pipeline of a blind study: four numbered stages and the running time. */
import { useEffect, useState } from 'react'
import { Icon } from '../../components/icons'
import type { StudyPhase } from '../../protocol/types'
import type { StudyView } from '../../state/room-views'
import { joinParts, phaseLabel } from '../labels'
import { t } from '../../i18n'

const ALL_STAGES: StudyPhase[] = ['answer', 'review', 'verify', 'summary']
const QUICK_STAGES: StudyPhase[] = ['answer', 'summary']
/** When this page first saw each round, for engines that do not report the elapsed time. */
const firstSeen = new Map<string, number>()

function stageStatus(stage: StudyPhase, study: StudyView, isWaiting: boolean): string {
  if (study.published.includes(stage)) return t('已公开')
  if (stage === study.phase) {
    const progress = study.total !== null && t('{submitted} / {total} 已交', { submitted: study.submitted ?? 0, total: study.total })
    return joinParts(isWaiting && t('等待额度'), progress) || t('进行中')
  }
  // No seat raised a dispute, so the round went straight to the summary.
  const skippedVerify = stage === 'verify' && ['summary', 'done'].includes(study.phase)
  return skippedVerify ? t('无需复核') : t('等待')
}

function clock(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = Math.floor(totalSeconds % 60)
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function ElapsedTimer({ study }: { study: StudyView }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  if (!firstSeen.has(study.round)) firstSeen.set(study.round, Date.now())
  const seenSeconds = (now - firstSeen.get(study.round)!) / 1000
  const seconds = Math.max(0, study.elapsedSeconds ?? seenSeconds)
  const title = study.elapsedSeconds === null ? t('从本页首次看到这一轮开始计时') : t('本轮用时')
  return (
    <span className="font-mono text-muted tabular-nums" title={title}>
      {clock(seconds)}
    </span>
  )
}

export function StageStepper({ study, isWaiting }: { study: StudyView; isWaiting: boolean }) {
  const stages = study.mode === 'quick' ? QUICK_STAGES : ALL_STAGES
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h3 className="text-[15px]">{t('研究进度')}</h3>
        {study.active && !isWaiting && <ElapsedTimer study={study} />}
      </div>
      <ol className="grid grid-cols-2 gap-3 md:flex md:items-start">
        {stages.map((stage, index) => {
          const isPublished = study.published.includes(stage)
          const isCurrent = study.active && stage === study.phase
          const barColor = isPublished || isCurrent ? 'bg-accent' : 'bg-line'
          return (
            <li
              key={stage}
              className="flex flex-1 flex-col gap-1"
              aria-current={isCurrent ? 'step' : undefined}
            >
              <span className={`h-[3px] rounded-full ${barColor} ${isCurrent && !isWaiting ? 'pulse' : ''}`} />
              <span className="flex items-center gap-1.5">
                <span className="font-mono text-xs text-muted">0{index + 1}</span>
                <span className={isPublished || isCurrent ? 'font-medium' : 'text-muted'}>
                  {phaseLabel(stage)}
                </span>
                {isPublished && <Icon name="check" size={13} />}
              </span>
              <span className="text-xs text-muted">{stageStatus(stage, study, isWaiting)}</span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
