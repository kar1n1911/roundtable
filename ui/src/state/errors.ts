/** Error messages, and the few other texts that the engine writes in Chinese. */
import { translateEngineText } from '../i18n/engine'

/** For names, reasons and forecasts from the engine. Text it does not know is shown as it is. */
export function engineText(text: string): string {
  return translateEngineText(text)
}

export function errorMessage(error: unknown): string {
  return engineText(error instanceof Error ? error.message : String(error))
}
