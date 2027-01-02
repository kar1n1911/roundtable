/** Dense text from models: every numbered step, group heading and note gets a row of its own. */
import { useMemo } from 'react'
import { Markdown, renderInline } from './Markdown'
import { type StepBlock, hasSteps, splitSteps } from './step-text'
import { Badge, Prose } from './ui'

interface StepTextProps {
  source: string
  /** The text may hold Markdown. Plans are plain text, where `*` and `\` mean themselves. */
  markdown?: boolean
  className?: string
}

function Block({ block, markdown }: { block: StepBlock; markdown: boolean }) {
  const text = markdown && block.kind !== 'text' ? renderInline(block.text) : block.text
  switch (block.kind) {
    case 'text':
      return markdown ? <Markdown source={block.text} /> : <Prose>{text}</Prose>
    case 'heading':
      return <div className="step-heading">{text}</div>
    case 'step':
      return (
        <div className="step-row" style={{ marginLeft: `calc(${block.depth} * (1.64em + 8px))` }}>
          <span className="step-marker">{block.marker}</span>
          <span className="step-body">{text}</span>
        </div>
      )
    case 'callout':
      return (
        <div className="step-row step-callout">
          <Badge tone="info">{block.label}</Badge>
          <span className="step-body">{text}</span>
        </div>
      )
  }
}

interface StepBlocksProps {
  blocks: StepBlock[]
  markdown?: boolean
  className?: string
}

export function StepBlocks({ blocks, markdown = false, className = '' }: StepBlocksProps) {
  return (
    <div className={`step-text ${className}`}>
      {blocks.map((block, index) => (
        <Block key={index} block={block} markdown={markdown} />
      ))}
    </div>
  )
}

export function StepText({ source, markdown = false, className = '' }: StepTextProps) {
  const blocks = useMemo(() => splitSteps(source), [source])
  if (!blocks.length) return null
  if (!hasSteps(blocks)) return markdown ? <Markdown source={source} /> : <Prose className={className}>{source}</Prose>
  return <StepBlocks blocks={blocks} markdown={markdown} className={className} />
}
