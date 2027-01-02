/** The beginning of a long text. `StepPreview.swift` follows the same rules. */
import type { StepBlock } from './step-text'

const PREVIEW_BLOCKS = 12
const PREVIEW_LENGTH = 1200

const lengthOf = (blocks: StepBlock[]) => blocks.reduce((sum, { text }) => sum + text.length, 0)

export const isLongText = (blocks: StepBlock[]): boolean =>
  blocks.length > PREVIEW_BLOCKS || lengthOf(blocks) > PREVIEW_LENGTH

export function previewSteps(blocks: StepBlock[]): StepBlock[] {
  const preview: StepBlock[] = []
  let left = PREVIEW_LENGTH
  for (const block of blocks.slice(0, PREVIEW_BLOCKS)) {
    if (block.text.length > left) {
      if (left > 0) preview.push({ ...block, text: `${block.text.slice(0, left).trimEnd()}…` })
      break
    }
    preview.push(block)
    left -= block.text.length
  }
  return preview
}
