/** English texts by their Chinese original. The names in braces are filled in by `t`. */
import { AUTOMATION } from './automation'
import { COMMON } from './common'
import { CONVERGENCE } from './convergence'
import { CUSTOM_PROVIDER } from './custom-provider'
import { MEMBERS } from './members'
import { PLAN } from './plan'
import { QUOTA } from './quota'
import { RESEARCH } from './research'
import { SETTINGS } from './settings'
import { STUDIO } from './studio'
import { WORKBENCH } from './workbench'

export const EN = {
  ...COMMON,
  ...CONVERGENCE,
  ...RESEARCH,
  ...PLAN,
  ...AUTOMATION,
  ...QUOTA,
  ...MEMBERS,
  ...SETTINGS,
  ...CUSTOM_PROVIDER,
  ...STUDIO,
  ...WORKBENCH,
} as const
