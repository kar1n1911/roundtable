/** Where a study starts: the question, attachments, input budget and settings. */
import { type DragEvent, useState } from 'react'
import { useRoomForm, useSnapshot, useStudio, useStudioState } from '../../app/studio'
import { Segmented, TextArea } from '../../components/fields'
import { Icon } from '../../components/icons'
import { Button, Card, Row } from '../../components/ui'
import type { ContinuationSource, ResearchCommand } from '../../protocol/types'
import { joinParts, sourceLabel } from '../labels'
import { MaterialButton, MaterialList, useMaterialReader } from './materials'
import { StudySettings } from './StudySettings'
import { DEFAULT_SETUP, setupSummary, studyOptions } from './study-setup'

const BUDGETS = [
  { value: '0', label: 'Auto', title: '按材料长度自动决定' },
  { value: '32', label: '32', title: '精简 · 32 KiB' },
  { value: '64', label: '64', title: '标准 · 64 KiB' },
  { value: '96', label: '96 KiB', title: '扩展 · 96 KiB' },
]

/** The engine adds the workflow's brief or the follow-up instruction, so the text may be empty. */
function checkQuestion(text: string, source: ContinuationSource | null, hasWorkflow: boolean): void {
  if (text) return
  if (source?.kind === 'ask') throw new Error('请填写追问内容')
  if (!source && !hasWorkflow) throw new Error('先说说你的想法')
}

function OriginBar({ source }: { source: ContinuationSource }) {
  const { store } = useStudio()
  return (
    <Row className="origin rounded-card bg-accent-tint px-3 py-1.5">
      <Icon name="link" size={14} />
      <strong className="font-medium">{sourceLabel(source)}</strong>
      <span className="flex-1 text-xs text-muted">仅继承原题和此阶段的公开稿</span>
      <Button variant="ghost" onPress={() => store.update({ continuation: null })}>
        移除来源
      </Button>
    </Row>
  )
}

function TooFewMembers() {
  const { navigate } = useStudio()
  return (
    <Row className="text-muted">
      独立研究至少需要两位成员。
      <Button icon="members" onPress={() => navigate('members')}>
        去组队
      </Button>
    </Row>
  )
}

export function StudyComposer() {
  const { store, controller, confirm, run } = useStudio()
  const snapshot = useSnapshot()
  const { room } = snapshot
  const continuation = useStudioState((state) => state.continuation)
  const materials = useStudioState((state) => state.materials)
  const [question, setQuestion] = useRoomForm('research', '')
  const [setup, setSetup] = useRoomForm('study-setup', DEFAULT_SETUP)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [dropping, setDropping] = useState(false)
  const reader = useMaterialReader()
  const enabledCount = snapshot.peers.filter((member) => !member.paused).length
  const canStart = snapshot.online && enabledCount >= 2 && !reader.reading

  async function start(payload: ResearchCommand, sentText: string): Promise<void> {
    await controller.execute({ domain: 'research', payload })
    store.clearSentText(room, 'research', sentText)
    store.setForm(room, 'study-setup', undefined)
    if (store.state.room === room) store.update({ materials: [], continuation: null })
  }

  function submit(): unknown {
    if (!canStart) return undefined
    const text = question.trim()
    const options = studyOptions(setup, snapshot, materials.length)
    checkQuestion(text, continuation, options.workflow !== undefined)
    const payload: ResearchCommand = {
      action: 'start',
      room,
      question: text,
      materials,
      ...options,
      ...(continuation ? { continuation } : {}),
    }
    if (!continuation && !materials.length) return start(payload, text)

    // Files and earlier reports leave this machine, so name the recipients first.
    const receivers = options.participants?.length
      ? options.participants.join('、')
      : '圆桌自动选出的成员'
    const sent = joinParts(
      continuation && `${sourceLabel(continuation)} 的原题和公开稿`,
      materials.length > 0 && `${materials.length} 份材料的提取文字`,
    )
    return confirm({
      message: `将把${sent}发送给${receivers}，可能按预算节选。确认发起研究？`,
      confirmLabel: '发起研究',
      onConfirm: () => start(payload, text),
    })
  }

  const dropFiles = (event: DragEvent) => {
    event.preventDefault()
    setDropping(false)
    const files = Array.from(event.dataTransfer.files)
    void run(() => reader.addFiles(files))
  }
  return (
    <div
      className={dropping ? 'rounded-card outline-2 outline-accent outline-dashed' : ''}
      onDragOver={(event) => {
        event.preventDefault()
        setDropping(true)
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={dropFiles}
    >
      <Card className="flex flex-col gap-2">
        {continuation && <OriginBar source={continuation} />}
        <MaterialList />
        {settingsOpen && <StudySettings setup={setup} onChange={setSetup} />}
        <TextArea
          id="research-question"
          label="研究题目"
          className="input-bare"
          value={question}
          maxLength={4000}
          placeholder={continuation ? '补充要求或问题…' : '说说你的想法，或者哪里让你觉得不方便…'}
          onChange={setQuestion}
          onSubmit={submit}
        />
        <Row>
          <MaterialButton {...reader} />
          <Button
            icon="settings"
            variant={settingsOpen ? 'selected' : 'outline'}
            onPress={() => setSettingsOpen(!settingsOpen)}
          >
            {joinParts('设置', setupSummary(setup))}
          </Button>
          <Segmented
            label="每次调用的输入预算"
            value={String(setup.budget)}
            options={BUDGETS}
            onChange={(value) => setSetup({ ...setup, budget: Number(value) })}
          />
          <span className="flex-1" />
          <Button variant="primary" trailingIcon="arrowUp" disabled={!canStart} onPress={submit}>
            开始研究
          </Button>
        </Row>
        {enabledCount < 2 && <TooFewMembers />}
      </Card>
    </div>
  )
}
