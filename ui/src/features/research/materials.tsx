/** Attachments of the next study: picking files and previewing the text that will be sent. */
import { useRef, useState } from 'react'
import { useStudio, useStudioState } from '../../app/studio'
import { Button, CodeBlock, Disclosure } from '../../components/ui'
import { MAX_MATERIALS, addMaterial } from '../../materials/extract-material'
import { errorMessage } from '../../state/errors'
import { t } from '../../i18n'

export interface MaterialReader {
  /** True while text is being extracted; a study must not start then. */
  reading: boolean
  addFiles(files: File[]): Promise<void>
}

export function useMaterialReader(): MaterialReader {
  const { store } = useStudio()
  const [reading, setReading] = useState(false)

  async function addFiles(files: File[]): Promise<void> {
    if (reading || !files.length) return
    const { room } = store.state
    const failures: string[] = []
    setReading(true)
    try {
      for (const file of files) {
        try {
          const materials = await addMaterial(store.state.materials, file)
          // The user moved on to another room while the file was being read.
          if (store.state.room !== room) return
          store.update({ materials })
        } catch (error) {
          failures.push(`${file.name} · ${errorMessage(error)}`)
        }
      }
    } finally {
      setReading(false)
    }
    if (failures.length) throw new Error(failures.join('\n'))
  }

  return { reading, addFiles }
}

export function MaterialButton({ reading, addFiles }: MaterialReader) {
  const { run } = useStudio()
  const input = useRef<HTMLInputElement>(null)
  const count = useStudioState((state) => state.materials.length)
  const label = count ? t('材料 {count}/{MAX_MATERIALS}', { count, MAX_MATERIALS }) : t('材料')
  return (
    <>
      <Button
        icon="file"
        disabled={reading}
        title={t('.docx 或 UTF-8 文本，每份最多 6 MiB，可直接拖入')}
        onPress={() => input.current?.click()}
      >
        {reading ? t('正在提取文字…') : label}
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label={t('添加材料')}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          // Without this, picking the same file again would not fire a change.
          event.target.value = ''
          void run(() => addFiles(files))
        }}
      />
    </>
  )
}

export function MaterialList() {
  const { store } = useStudio()
  const materials = useStudioState((state) => state.materials)
  if (!materials.length) return null
  return (
    <ul className="flex max-h-48 flex-col overflow-y-auto">
      {materials.map((material) => (
        <li key={material.name} className="material flex items-start gap-2">
          <Disclosure
            className="min-w-0 flex-1"
            summary={t('{name} · {count} 字符{value}', { name: material.name, count: material.text.length, value: material.clipped ? t(' · 已节选') : '' })}
          >
            <CodeBlock>{material.text}</CodeBlock>
          </Disclosure>
          <Button
            variant="ghost"
            onPress={() => store.update({ materials: materials.filter((item) => item !== material) })}
          >
            {t('移除')}
          </Button>
        </li>
      ))}
    </ul>
  )
}
