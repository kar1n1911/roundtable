/** Import and export of whole teams. */
import { useRef } from 'react'
import { useRoomForm, useSnapshot, useStudio } from '../../app/studio'
import { Checkbox, SelectField, TextArea } from '../../components/fields'
import { Badge, Button, Card, Disclosure, Row, Warning } from '../../components/ui'
import type { RoleId } from '../../protocol/types'
import { engineText, errorMessage } from '../../state/errors'
import { ROLE_LABELS, effortLabel, joinParts } from '../labels'
import {
  TEAM_PRESETS,
  type TeamFile,
  type TeamMember,
  exportTeam,
  parseTeamFile,
} from './team-presets'
import { t } from '../../i18n'

const CUSTOM_PRESET = 'custom'
const presetOptions = () => [
  ...TEAM_PRESETS.map((preset, index) => ({ value: String(index), label: engineText(preset.name) })),
  { value: CUSTOM_PRESET, label: t('自定义 JSON') },
]

function formatTeam(team: TeamFile): string {
  return JSON.stringify(team, null, 2)
}

function readTeam(json: string): { team: TeamFile | null; failure: string } {
  try {
    return { team: parseTeamFile(json), failure: '' }
  } catch (error) {
    return { team: null, failure: errorMessage(error) }
  }
}

function PreviewRow({ member, isTaken }: { member: TeamMember; isTaken: boolean }) {
  return (
    <li>
      <Row className="border-t border-line py-2">
        <strong className="font-medium">{member.who}</strong>
        <Badge>{ROLE_LABELS[member.role as RoleId] ?? member.role}</Badge>
        <span className="font-mono text-xs text-muted">
          {joinParts(
            member.provider,
            member.port !== undefined && `:${member.port}`,
            member.model || t('默认模型'),
            t('思考 {effort}', { effort: effortLabel(member.effort) }),
          )}
        </span>
        {isTaken && <Badge tone="warn">{t('房间中已有同名成员')}</Badge>}
      </Row>
    </li>
  )
}

function TeamPreview({ team, locked }: { team: TeamFile; locked: boolean }) {
  const { controller, confirm } = useStudio()
  const { room, peers } = useSnapshot()
  const [onlyImported, setOnlyImported] = useRoomForm('preset-only-imported', false)
  const takenNames = new Set(peers.map((member) => member.who.toLowerCase()))
  const isTaken = (member: TeamMember) => takenNames.has(member.who.toLowerCase())
  const hasConflict = team.members.some(isTaken)
  const askToImport = () => {
    const effect = onlyImported ? t('其他成员会被暂停。') : t('其他成员保持不变。')
    const payload = {
      action: 'import_preset',
      room,
      preset_json: formatTeam(team),
      activate_only_imported: onlyImported,
    } as const
    confirm({
      message: t('导入「{name}」的 {count} 位成员？{effect}成员回应时会消耗对应账号的额度。', { name: team.name, count: team.members.length, effect }),
      confirmLabel: t('导入'),
      onConfirm: () => controller.execute({ domain: 'member', payload }),
    })
  }
  return (
    <>
      <ul>
        {team.members.map((member, index) => (
          <PreviewRow key={index} member={member} isTaken={isTaken(member)} />
        ))}
      </ul>
      {hasConflict && <Warning>{t('有重名成员，请先解绑原成员，或在 JSON 中改名。')}</Warning>}
      <Checkbox
        id="preset-only-imported"
        label={t('仅启用这支团队，暂停其他成员')}
        checked={onlyImported}
        onChange={setOnlyImported}
      />
      <Row>
        <Button variant="primary" icon="team" disabled={locked || hasConflict} onPress={askToImport}>
          {t('导入团队')}
        </Button>
      </Row>
    </>
  )
}

export function TeamPresets({ locked }: { locked: boolean }) {
  const { notify, run } = useStudio()
  const snapshot = useSnapshot()
  const fileInput = useRef<HTMLInputElement>(null)
  const [selected, setSelected] = useRoomForm('preset-selected', '0')
  const [json, setJson] = useRoomForm('preset-json', formatTeam(TEAM_PRESETS[0]))
  const { team, failure } = readTeam(json)

  function selectPreset(value: string): void {
    setSelected(value)
    const preset = TEAM_PRESETS[Number(value)]
    if (preset) setJson(formatTeam(preset))
  }

  function loadCustom(text: string): void {
    setSelected(CUSTOM_PRESET)
    setJson(text)
  }

  async function copyTeam(): Promise<void> {
    const name = t('{name} 团队', { name: snapshot.project?.name ?? snapshot.room })
    const exported = formatTeam(exportTeam(snapshot.peers, name))
    loadCustom(exported)
    await navigator.clipboard.writeText(exported)
    notify(t('已复制当前团队的 JSON'))
  }

  return (
    <Card className="flex flex-col gap-3">
      <h3 className="text-[17px]">{t('团队预设')}</h3>
      <Row className="items-end">
        <SelectField
          id="preset-select"
          label={t('选择团队')}
          value={selected}
          options={presetOptions()}
          onChange={selectPreset}
        />
        <Button icon="upload" onPress={() => fileInput.current?.click()}>
          {t('导入 JSON 文件')}
        </Button>
        <Button icon="copy" disabled={!snapshot.peers.length} onPress={copyTeam}>
          {t('导出当前团队')}
        </Button>
      </Row>
      <input
        ref={fileInput}
        type="file"
        accept=".json,application/json"
        hidden
        aria-label={t('团队 JSON 文件')}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void run(async () => loadCustom(await file.text()))
        }}
      />
      <Disclosure summary={t('编辑 JSON')}>
        <TextArea
          id="preset-json"
          label={t('团队 JSON')}
          className="font-mono text-xs"
          rows={10}
          value={json}
          onChange={loadCustom}
        />
      </Disclosure>
      {team ? <TeamPreview team={team} locked={locked} /> : <Warning>{failure}</Warning>}
    </Card>
  )
}
