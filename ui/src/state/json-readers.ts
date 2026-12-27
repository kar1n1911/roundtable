/** Defensive accessors for JSON whose shape the type system cannot promise. */
export type JsonRecord = Record<string, unknown>

export function asRecord(value: unknown): JsonRecord | null {
  const isObject = typeof value === 'object' && value !== null && !Array.isArray(value)
  return isObject ? (value as JsonRecord) : null
}

export function asRecords(value: unknown): JsonRecord[] {
  if (!Array.isArray(value)) return []
  return value.map(asRecord).filter((record) => record !== null)
}

export function asText(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function asTextList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []
}
