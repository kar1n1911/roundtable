/** Form for a research workflow template. */
import { useStudio } from '../../app/studio'
import { SelectField, TextField } from '../../components/fields'
import { Button, Disclosure, Hint, Row } from '../../components/ui'
import type { WorkflowMode, WorkflowTemplate } from '../../protocol/types'
import {
  DEFAULT_SETUP,
  MODE_DESCRIPTIONS,
  type StudySetup,
  WORKFLOW_FIELDS,
  missingWorkflowField,
  setupFromWorkflow,
  workflowFromSetup,
} from './study-setup'

const MODE_OPTIONS: { value: WorkflowMode; label: string }[] = [
  { value: 'auto', label: '按分歧复核' },
  { value: 'full', label: '强制复核' },
  { value: 'quick', label: '快速汇总 · 跳过审查' },
]
const FILE_COUNTS = ['0', '1', '2', '3', '4', '5', '6'].map((value) => ({ value, label: value }))

interface WorkflowEditorProps {
  setup: StudySetup
  workflow: WorkflowTemplate
  onChange(setup: StudySetup): void
}

export function WorkflowEditor({ setup, workflow, onChange }: WorkflowEditorProps) {
  const { controller, store, confirm, notify } = useStudio()
  const change = (changes: Partial<WorkflowTemplate>) =>
    onChange({ ...setup, workflow: { ...workflow, ...changes } })

  async function save(): Promise<void> {
    const value = workflowFromSetup(setup)
    if (!value) return
    const missing = missingWorkflowField(value)
    if (missing) throw new Error(`请填写${missing}`)
    const name = value.name.trim()
    const nameTaken = store.state.workflows.some(
      (item) => item.name === name && (value.builtin || item.id !== value.id),
    )
    if (nameTaken) throw new Error('模板名称已存在，请换一个名称')
    // Editing a built-in template saves a copy; the original stays available.
    const id = value.builtin ? '' : value.id
    const items = await controller.saveWorkflow({ ...value, id, name, builtin: false })
    const saved = items.find((item) => item.name === name)
    if (saved) onChange(setupFromWorkflow(saved))
    notify('模板已保存到当前房间')
  }

  function askToDelete(): void {
    confirm({
      message: `删除模板「${workflow.name}」？已生成的报告会保留。`,
      confirmLabel: '删除',
      tone: 'danger',
      onConfirm: async () => {
        await controller.deleteWorkflow(workflow.id)
        onChange(DEFAULT_SETUP)
      },
    })
  }

  const isOwnTemplate = Boolean(workflow.id) && !workflow.builtin
  return (
    // A new template has nothing to show until it is filled in, so it starts open.
    <Disclosure
      key={workflow.id}
      summary={`${MODE_DESCRIPTIONS[workflow.mode]} · 编辑模板`}
      defaultOpen={!workflow.id}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {WORKFLOW_FIELDS.map((field) => (
          <TextField
            key={field.key}
            id={`workflow-${field.key}`}
            label={field.label}
            value={workflow[field.key]}
            placeholder={field.hint}
            maxLength={field.max}
            onChange={(value) => change({ [field.key]: value })}
          />
        ))}
        <SelectField
          id="workflow-mode"
          label="研究阶段"
          value={workflow.mode}
          options={MODE_OPTIONS}
          onChange={(value) => change({ mode: value as WorkflowMode })}
        />
        <SelectField
          id="workflow-min-files"
          label="最少附件数"
          value={String(workflow.minFiles)}
          options={FILE_COUNTS}
          onChange={(value) => change({ minFiles: Number(value) })}
        />
      </div>
      <Row>
        <Button onPress={save}>{isOwnTemplate ? '保存模板' : '另存为我的模板'}</Button>
        {isOwnTemplate && (
          <Button variant="danger" icon="trash" onPress={askToDelete}>
            删除模板
          </Button>
        )}
      </Row>
      <Hint>保存选席、预算和恢复设置，不保存附件和输入内容。</Hint>
    </Disclosure>
  )
}
