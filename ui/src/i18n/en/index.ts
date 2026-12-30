/** English texts by their Chinese original. The names in braces are filled in by `t`. */
import { COMMON } from './common'
import { CONVERGENCE } from './convergence'
import { MEMBERS } from './members'
import { PLAN } from './plan'
import { RESEARCH } from './research'
import { SETTINGS } from './settings'

export const EN = { ...COMMON, ...CONVERGENCE, ...RESEARCH, ...PLAN, ...MEMBERS, ...SETTINGS } as const
