/** Workflow, seats and recovery of the next study. */
import { useSnapshot, useStudioState } from '../../app/studio'
import { Checkbox, SelectField } from '../../components/fields'
import { Hint, Row, Warning } from '../../components/ui'
import { engineText } from '../../state/errors'
import {
  DEFAULT_SETUP,
  type StudySetup,
  emptyWorkflow,
  setupFromWorkflow,
  unavailableSeats,
} from './study-setup'
import { WorkflowEditor } from './WorkflowEditor'
import { t } from '../../i18n'

const NEW_WORKFLOW = 'new'

interface StudySettingsProps {
  setup: StudySetup
  onChange(setup: StudySetup): void
}

function SeatPicker({ setup, onChange }: StudySettingsProps) {
  const snapshot = useSnapshot()
  const enabled = snapshot.peers.filter((member) => !member.paused).map((member) => member.who)
  const missing = unavailableSeats(setup, snapshot)
  const { manualSeats } = setup
  const toggle = (who: string, isSelected: boolean) => {
    const others = (manualSeats ?? []).filter((seat) => seat !== who)
    onChange({ ...setup, manualSeats: isSelected ? [...others, who] : others })
  }
  return (
    <>
      <Row className="gap-x-4">
        <Checkbox
          id="study-manual-seats"
          label={t('手动选择本轮成员')}
          checked={manualSeats !== null}
          onChange={(manual) => onChange({ ...setup, manualSeats: manual ? enabled : null })}
        />
        {manualSeats &&
          enabled.map((who) => (
            <Checkbox
              key={who}
              label={who}
              checked={manualSeats.includes(who)}
              onChange={(isSelected) => toggle(who, isSelected)}
            />
          ))}
      </Row>
      {missing.length > 0 && <Warning>{t('缺少席位 {names}，请重新选择。', { names: missing.join(t('、')) })}</Warning>}
    </>
  )
}

export function StudySettings({ setup, onChange }: StudySettingsProps) {
  const workflows = useStudioState((state) => state.workflows)
  const { workflow } = setup
  const selectWorkflow = (id: string) => {
    const template = workflows.find((candidate) => candidate.id === id)
    if (id === NEW_WORKFLOW) onChange({ ...DEFAULT_SETUP, workflow: emptyWorkflow() })
    else onChange(template ? setupFromWorkflow(template) : DEFAULT_SETUP)
  }
  const options = [
    { value: '', label: t('自由研究') },
    ...workflows.map(({ id, name, builtin }) => ({
      value: id,
      label: builtin ? engineText(name) : t('我的 · {name}', { name }),
    })),
    { value: NEW_WORKFLOW, label: t('新建工作流…') },
  ]
  return (
    <div className="flex flex-col gap-3 border-b border-line pb-3">
      <SelectField
        id="study-workflow"
        label={t('工作流')}
        className="max-w-72"
        value={workflow ? workflow.id || NEW_WORKFLOW : ''}
        options={options}
        onChange={selectWorkflow}
      />
      {workflow?.requirement && <Hint>{engineText(workflow.requirement)}</Hint>}
      {workflow && <WorkflowEditor setup={setup} workflow={workflow} onChange={onChange} />}
      <Checkbox
        id="study-recover"
        label={t('失败后自动恢复')}
        checked={setup.recover}
        onChange={(recover) => onChange({ ...setup, recover })}
      />
      <SeatPicker setup={setup} onChange={onChange} />
    </div>
  )
}
