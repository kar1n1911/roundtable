/** The 13 bundled team presets, and the JSON format teams are shared in. */
import chatgpt from '../../../../templates/chatgpt.json'
import claude from '../../../../templates/claude.json'
import codex from '../../../../templates/codex.json'
import gemini from '../../../../templates/gemini.json'
import mixed from '../../../../templates/mixed.json'
import openai from '../../../../templates/openai.json'
import sevenChatgpt from '../../../../templates/seven-chatgpt.json'
import sevenClaude from '../../../../templates/seven-claude.json'
import sevenCloud from '../../../../templates/seven-cloud.json'
import sevenCodex from '../../../../templates/seven-codex.json'
import sevenGemini from '../../../../templates/seven-gemini.json'
import sevenHybrid from '../../../../templates/seven-hybrid.json'
import sevenOpenai from '../../../../templates/seven-openai.json'
import type { MemberRecord } from '../../protocol/types'
import { asRecord, asRecords, asText } from '../../state/json-readers'
import { effortKey } from '../labels'
import { t } from '../../i18n'

export interface TeamMember {
  who: string
  role: string
  provider: string
  model: string
  effort: string
  port?: number
}

export interface TeamFile {
  version: number
  name: string
  members: TeamMember[]
}

const MAX_TEAM_JSON_LENGTH = 60_000

export const TEAM_PRESETS: TeamFile[] = [
  chatgpt,
  codex,
  claude,
  gemini,
  openai,
  mixed,
  sevenHybrid,
  sevenCloud,
  sevenOpenai,
  sevenChatgpt,
  sevenCodex,
  sevenClaude,
  sevenGemini,
]

/** Checks the outline for the preview. The engine validates every field on import. */
export function parseTeamFile(json: string): TeamFile {
  if (json.length > MAX_TEAM_JSON_LENGTH) throw new Error(t('团队配置不能超过 60000 字符'))
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    throw new Error(t('团队 JSON 格式错误'))
  }
  const team = asRecord(parsed)
  const members = asRecords(team?.members)
  if (team?.version !== 1 || !members.length) throw new Error(t('需要 version 1 和非空 members 数组'))
  if (!asText(team.name).trim()) throw new Error(t('请填写团队名'))
  return {
    version: 1,
    name: asText(team.name),
    members: members.map((member, index) => {
      const who = asText(member.who)
      if (!who) throw new Error(t('第 {value} 位成员缺少名称', { value: index + 1 }))
      return {
        who,
        role: asText(member.role),
        provider: asText(member.provider),
        model: asText(member.model),
        effort: asText(member.effort) || 'auto',
        ...(typeof member.port === 'number' ? { port: member.port } : {}),
      }
    }),
  }
}

/** Bound Orca sessions belong to one room and are left out. */
export function exportTeam(members: MemberRecord[], name: string): TeamFile {
  const portable = members.filter((member) => !member.session)
  if (!portable.length) throw new Error(t('没有可导出的独立模型成员'))
  return {
    version: 1,
    name,
    members: portable.map((member) => ({
      who: member.who,
      role: member.role,
      provider: member.provider,
      model: member.model,
      effort: effortKey(member.effort),
      ...(member.port ? { port: member.port } : {}),
    })),
  }
}
