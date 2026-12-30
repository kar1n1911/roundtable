/** A command or hint with a button that copies it and says so in place. */
import { useEffect, useState } from 'react'
import { Button } from '../../components/ui'
import { t } from '../../i18n'
import { engineText } from '../../state/errors'

const FEEDBACK_MS = 1600

export function CopyableText({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), FEEDBACK_MS)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = async () => {
    await navigator.clipboard.writeText(text)
    setCopied(true)
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="min-w-0 flex-1 basis-48 rounded-md bg-raised px-2.5 py-1.5 text-[12.5px] break-words select-text">
        {engineText(text)}
      </code>
      <Button icon={copied ? 'check' : 'copy'} onPress={copy}>
        {copied ? t('已复制') : label}
      </Button>
    </div>
  )
}
