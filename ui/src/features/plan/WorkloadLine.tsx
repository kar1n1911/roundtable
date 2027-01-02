/** One line under the task heading: how the work of the plan is split between the members. */
import { workloadText } from '../../state/plan-workload'
import type { PlanView } from '../../state/room-views'

export function WorkloadLine({ plan }: { plan: PlanView }) {
  const line = workloadText(plan.status, plan.workload)
  if (!line) return null
  return (
    <p className="text-[13px] break-words text-muted tabular-nums" title={line.hint}>
      <span className="mr-2 font-medium text-ink">{line.label}</span>
      {line.text}
    </p>
  )
}
