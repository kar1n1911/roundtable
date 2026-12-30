import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStudioState } from '../../app/studio'
import { Card, Hint } from '../../components/ui'
import { useRun } from './bits'
import { NODE_HEIGHT, layoutFlow } from './flow-layout'
import { isSameSelection } from './run-view'
import { explanationsOf, parseTarget, pendingFor } from './stage-target'
import { StepBody, StepFlags } from './StepBody'
import { t } from '../../i18n'

/** The graph fills its box, and scrolls sideways when the steps need more room. */
function useWidth() {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const measure = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(element)
      setWidth(element.clientWidth - Number.parseFloat(paddingLeft) - Number.parseFloat(paddingRight))
    }
    // Measured before the first paint, so the graph never shows up at a wrong size.
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return { box, width }
}

function stageLabel(column: number, columns: number): string | undefined {
  if (column === columns - 1) return t('统一结果')
  return [t('目标'), t('独立提案'), t('收敛分歧'), t('分工与复核')][column]
}

export function FlowGraph() {
  const { run, selection, select } = useRun()
  const { box, width } = useWidth()
  const asking = useStudioState((state) => state.convergence.asking)
  const revised = parseTarget(run.revisedTarget)
  const layout = useMemo(() => layoutFlow(run, width), [run, width])
  const step = (layout.width - layout.nodeWidth) / (layout.columns - 1)
  return (
    <Card className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-[15px]">{t('收敛过程')}</h2>
        <Hint>{t('点击任一步骤，查看原文、追问或修改')}</Hint>
      </div>
      <div className="cv-flow" ref={box}>
        <div style={{ width: layout.width }}>
          <div className="cv-stages">
            {Array.from({ length: layout.columns }, (_, column) => (
              <span key={column} style={{ left: column * step }}>
                {stageLabel(column, layout.columns)}
              </span>
            ))}
          </div>
          <div className="relative" style={{ height: layout.height }}>
            <svg className="cv-edges" width={layout.width} height={layout.height} aria-hidden="true">
              {layout.edges.map((edge) => (
                <path
                  key={edge.id}
                  d={edge.path}
                  className={`cv-edge cv-edge-${edge.kind}`}
                  data-state={edge.state}
                  data-company={edge.company}
                />
              ))}
            </svg>
            {/* HTML nodes over the SVG keep line breaks, focus and screen readers working. */}
            {layout.nodes.map((node) => (
              <button
                key={node.id}
                type="button"
                className="cv-step"
                data-kind={node.kind}
                data-state={node.state}
                aria-pressed={isSameSelection(node, selection)}
                style={{ left: node.x, top: node.y, width: layout.nodeWidth, height: NODE_HEIGHT }}
                onClick={() => select({ kind: node.kind, name: node.name })}
              >
                <StepBody node={node} />
                <StepFlags
                  isRevised={isSameSelection(node, revised)}
                  isAsking={pendingFor(asking, run, node) !== null}
                  answers={explanationsOf(run, node).length}
                />
              </button>
            ))}
          </div>
        </div>
      </div>
    </Card>
  )
}
