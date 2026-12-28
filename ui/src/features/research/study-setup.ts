/** Settings of the next study, and the checks before it starts. */
import type {
  RoomSnapshot,
  StartResearchCommand,
  WorkflowMode,
  WorkflowTemplate,
} from '../../protocol/types'
import { joinParts } from '../labels'
import { localizedLabels, t } from '../../i18n'

export interface StudySetup {
  workflow: WorkflowTemplate | null
  /** Input budget per call in KiB. 0 lets the engine decide. */
  budget: number
  recover: boolean
  /** Null leaves the choice of seats to Roundtable. */
  manualSeats: string[] | null
}

export const DEFAULT_SETUP: StudySetup = {
  workflow: null,
  budget: 0,
  recover: true,
  manualSeats: null,
}

export const MODE_DESCRIPTIONS = localizedLabels<WorkflowMode>({
  quick: '作答 → 汇总',
  auto: '作答 → 审查 → 按分歧复核 → 汇总',
  full: '作答 → 审查 → 强制复核 → 汇总',
})

type TextKey = 'name' | 'brief' | 'requirement' | 'output'

/** The limits match the engine. */
export const workflowFields = (): { key: TextKey; label: string; hint: string; max: number }[] => [
  { key: 'name', label: t('模板名称'), hint: t('输入新名称可另存'), max: 40 },
  { key: 'brief', label: t('研究目标'), hint: t('每轮都会附加的研究要求'), max: 600 },
  { key: 'requirement', label: t('材料说明'), hint: t('说明需要哪些文件或项目资料'), max: 240 },
  { key: 'output', label: t('交付格式'), hint: t('报告结构、语言和验收要求'), max: 400 },
]

export function emptyWorkflow(): WorkflowTemplate {
  return {
    id: '',
    builtin: false,
    name: '',
    brief: '',
    requirement: '',
    minFiles: 0,
    mode: 'auto',
    output: '',
    participants: [],
    budget: 0,
    recover: true,
  }
}

export function setupFromWorkflow(template: WorkflowTemplate): StudySetup {
  return {
    workflow: { ...template },
    budget: template.budget,
    recover: template.recover,
    manualSeats: template.participants.length ? [...template.participants] : null,
  }
}

/** The template with the seats, budget and recovery chosen next to it. */
export function workflowFromSetup(setup: StudySetup): WorkflowTemplate | null {
  const { workflow, budget, recover, manualSeats } = setup
  return workflow && { ...workflow, budget, recover, participants: manualSeats ?? [] }
}

/** Names the first empty field, or returns an empty string when the template is complete. */
export function missingWorkflowField(workflow: WorkflowTemplate): string {
  return workflowFields().find((field) => !workflow[field.key].trim())?.label ?? ''
}

export function unavailableSeats(setup: StudySetup, snapshot: RoomSnapshot): string[] {
  const enabled = snapshot.peers.filter((member) => !member.paused).map((member) => member.who)
  return (setup.manualSeats ?? []).filter((who) => !enabled.includes(who))
}

type StudyOptions = Pick<
  StartResearchCommand,
  'workflow' | 'participants' | 'budget_kib' | 'recover'
>

/** Returns the settings in command form, or throws the reason a study cannot start. */
export function studyOptions(
  setup: StudySetup,
  snapshot: RoomSnapshot,
  materialCount: number,
): StudyOptions {
  const missingSeats = unavailableSeats(setup, snapshot)
  if (missingSeats.length) throw new Error(t('缺少席位 {names}，请重新选择', { names: missingSeats.join(t('、')) }))
  if (setup.manualSeats && setup.manualSeats.length < 2) {
    throw new Error(t('独立研究至少需要两位成员'))
  }
  const workflow = workflowFromSetup(setup)
  if (workflow) {
    const missingField = missingWorkflowField(workflow)
    if (missingField) throw new Error(t('请补全工作流的{missingField}', { missingField }))
    if (materialCount < workflow.minFiles) {
      throw new Error(t('此工作流至少需要 {minFiles} 份材料', { minFiles: workflow.minFiles }))
    }
  }
  return {
    recover: setup.recover,
    participants: setup.manualSeats ?? [],
    ...(workflow ? { workflow } : {}),
    ...(setup.budget ? { budget_kib: setup.budget } : {}),
  }
}

/** Short text for the settings button, such as `论文审查 · 3 人`. */
export function setupSummary({ workflow, manualSeats }: StudySetup): string {
  return joinParts(workflow && (workflow.name || t('新工作流')), manualSeats && t('{count} 人', { count: manualSeats.length }))
}
