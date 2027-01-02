/** The only place for input: about the project, or about the stage selected in the graph. */
import { useRoomForm, useSnapshot, useStudio, useStudioState } from '../../app/studio'
import { Icon } from '../../components/icons'
import { Button, Card, Hint, Row } from '../../components/ui'
import type { RunSnapshot } from '../../protocol/types'
import { AutoModeSwitch } from '../automation/AutoModeSwitch'
import { replacingRun } from '../quota/replacing'
import { shorten } from '../labels'
import { shortName } from '../settings/provider-view'
import { type Attachment, withAttachments } from './attachments'
import { ComposerBox, focusComposer } from './ComposerBox'
import { type Selection, isRunActive } from './run-view'
import { impactOf, stageTitle } from './stage-target'
import { type SeatChoice, hasNobody } from './seat-choice'
import { useAttachments, useNewRun } from './use-new-run'
import { t } from '../../i18n'

/** The connected models that take part, all of them unless the user leaves some out. */
function SeatPicker({ seats }: { seats: SeatChoice }) {
  const { openSettings } = useStudio()
  const { pinned, usable, selected, toggle } = seats
  if (pinned.length) {
    return (
      <Button variant="ghost" icon="members" title={t('本房间使用自定的席位，点击修改')} onPress={() => openSettings('seats')}>
        <span className="max-w-[260px] truncate">{pinned.join(t('、'))}</span>
      </Button>
    )
  }
  if (hasNobody(seats)) {
    return (
      <Button trailingIcon="arrowRight" onPress={() => openSettings('providers')}>
        {t('去连接 Claude / Codex')}
      </Button>
    )
  }
  return usable.map((provider) => {
    const isSelected = selected.includes(provider.id)
    const isOnly = isSelected && selected.length === 1
    return (
      <button
        key={provider.id}
        type="button"
        className="omni-chip omni-model"
        data-model={provider.id}
        aria-pressed={isSelected}
        title={isOnly ? t('只有一个模型时，由它分饰两个角色互相质疑') : t('点击选择是否参与')}
        onClick={() => toggle(provider.id)}
      >
        {isSelected && <Icon name="check" size={12} />}
        {shortName(provider)}
      </button>
    )
  })
}

const starters = () => [
  t('一个把会议录音整理成待办的小工具'),
  t('给小团队用的轻量库存和订单系统'),
  t('一个比较多份合同差异的命令行程序'),
]

/** `isFirst`: nothing is on screen that a new goal could follow. */
export function ProjectComposer({ isFirst = false }: { isFirst?: boolean }) {
  const { project, online } = useSnapshot()
  const { text, setText, files, setFiles, seats, analyze, start } = useNewRun()
  const [previous, savePrevious] = useRoomForm<{ text: string; files: Attachment[] } | null>('previous-idea', null)
  const isUntouched = project !== null && isFirst
  const disabled = !online || hasNobody(seats)
  const submit = isUntouched ? analyze : start
  const placeholders = {
    idea: t('描述想做的东西：给谁用，解决什么问题'),
    untouched: t('想重点了解什么？留空则分析整个项目，也可以直接写新目标'),
    next: t('写下新目标，几个模型会独立作答，再收敛成一个结果'),
  }
  const quota = t('会消耗所选模型账号的额度')
  return (
    <ComposerBox
      label={t('目标')}
      placeholder={placeholders[isUntouched ? 'untouched' : isFirst ? 'idea' : 'next']}
      value={text}
      onChange={setText}
      files={files}
      onFilesChange={setFiles}
      // An empty Enter must not spend quota.
      onSubmit={() => (disabled || !text.trim() ? undefined : submit())}
      tools={
        <>
          <SeatPicker seats={seats} />
          <AutoModeSwitch />
        </>
      }
      actions={
        <>
          {isUntouched && text.trim() && (
            <Button disabled={disabled} title={quota} onPress={start}>
              {t('作为新目标执行')}
            </Button>
          )}
          <Button variant="primary" trailingIcon="arrowUp" disabled={disabled} title={quota} onPress={submit}>
            {isUntouched ? t('分析项目') : t('开始收敛')}
          </Button>
        </>
      }
    >
      {isFirst && !project && !text && (
        <Row>
          {previous && !files.length && (
            <button type="button" className="omni-chip" onClick={() => {
              setText(previous.text)
              setFiles(previous.files)
              savePrevious(null)
              focusComposer()
            }}>
              {t('恢复上次草稿')}
            </button>
          )}
          {starters().map((idea) => (
            <button
              key={idea}
              type="button"
              className="omni-chip"
              onClick={() => {
                setText(idea)
                focusComposer()
              }}
            >
              {idea}
            </button>
          ))}
        </Row>
      )}
    </ComposerBox>
  )
}

interface StageComposerProps {
  run: RunSnapshot
  target: Selection
  /** The answer appears with the stage, not here. */
  onAsk(): void
  onClear(): void
}

function StageComposer({ run, target, onAsk, onClear }: StageComposerProps) {
  const studio = useStudio()
  const { convergence, run: runTask, store } = studio
  const { room, online } = useSnapshot()
  const asking = useStudioState((state) => state.convergence.asking)
  const form = `omni-stage:${target.kind}/${target.name}`
  const [text, setText] = useRoomForm(form, '')
  const [files, setFiles] = useAttachments()
  const sent = text.trim()
  const canAsk = online && (asking === null || asking.answerLost)
  const impact = impactOf(run, target)

  const ask = (question: string) => {
    onAsk()
    return convergence.explain(run, target, question)
  }
  const explain = async () => {
    if (!canAsk) return
    if (!sent) throw new Error(t('请先写下问题'))
    // The stage shows the question while it waits, so the box is free for the next one.
    setText('')
    setFiles([])
    try {
      await ask(withAttachments(sent, files))
    } catch (error) {
      if (!store.form(room, form)) {
        store.setForm(room, form, sent)
        store.setForm(room, 'omni-files', files)
      }
      throw error
    }
  }
  const revise = async () => {
    if (!sent) throw new Error(t('请写下想怎么改'))
    await replacingRun(studio, async () => {
      await convergence.revise(run, target, withAttachments(sent, files))
      store.clearSentText(room, form, sent)
      store.setForm(room, 'omni-files', undefined)
    })
  }
  return (
    <ComposerBox
      label={t('问题或修改要求')}
      placeholder={t('追问这一阶段，或写下想怎么改')}
      value={text}
      onChange={setText}
      files={files}
      onFilesChange={setFiles}
      onSubmit={explain}
      tools={sent && <Hint>{t('修改：{impact}', { impact })}</Hint>}
      actions={
        <>
          <Button icon="refresh" disabled={!online} title={t('{impact}。原来的结果会保留。', { impact })} onPress={revise}>
            {t('按此修改重算')}
          </Button>
          <Button
            variant="primary"
            icon="discussion"
            disabled={!canAsk}
            title={t('由一位成员只读作答，不改变结果（Enter）')}
            onPress={explain}
          >
            {t('追问解释')}
          </Button>
        </>
      }
    >
      <Row>
        <span className="omni-target">
          <span className="truncate">{t('针对：{stage}', { stage: shorten(stageTitle(run, target), 40) })}</span>
          <button type="button" aria-label={t('不再针对此阶段')} title={t('不再针对此阶段')} onClick={onClear}>
            <Icon name="close" size={12} />
          </button>
        </span>
        {[t('为什么这样取舍？'), t('有哪些边界风险？'), t('依据来自哪里？')].map((question) => (
          <button key={question} type="button" className="omni-chip omni-question" disabled={!canAsk} onClick={() => void runTask(() => ask(question))}>
            {question}
          </button>
        ))}
      </Row>
    </ComposerBox>
  )
}

function RunningBar() {
  const { convergence } = useStudio()
  const online = useSnapshot().online
  return (
    <div id="omni-composer">
      <Card>
        <Row className="justify-between">
          <Hint>{t('正在收敛，切换项目不会中止。')}</Hint>
          <Button variant="danger" icon="stop" disabled={!online} onPress={() => convergence.cancel()}>
            {t('停止运行')}
          </Button>
        </Row>
      </Card>
    </div>
  )
}

/** Without a `target`, the text is about the project as a whole. */
export function OmniComposer(props: Omit<StageComposerProps, 'target'> & { target: Selection | null }) {
  const { target } = props
  const isActive = useStudioState((state) => isRunActive(state.convergence))
  if (isActive) return <RunningBar />
  // The engine explains and changes only runs that have ended.
  return target && !props.run.waiting ? <StageComposer {...props} target={target} /> : <ProjectComposer />
}
