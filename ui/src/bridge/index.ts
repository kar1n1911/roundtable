import { createHttpBridge } from './http-bridge'
import { createOrcaBridge, hasOrcaHost } from './orca-bridge'
import { createTauriBridge, hasTauriHost } from './tauri-bridge'
import type { HostBridge } from './types'

export type * from './types'

/** Detects the host in order of specificity: desktop app, Orca editor, then plain web page. */
export async function createHostBridge(): Promise<HostBridge> {
  if (hasTauriHost()) return createTauriBridge()
  if (hasOrcaHost()) return createOrcaBridge()
  return createHttpBridge()
}
