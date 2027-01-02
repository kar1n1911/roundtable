/** Failures from the engine: one line that says what happened, often followed by a log. */
const SHORT_LINES = 4
const SHORT_LENGTH = 400

/** Short messages are shown whole, so `log` is empty for them. */
export function splitFailure(text: string): { summary: string; log: string } {
  const message = text.trim()
  const [first, ...rest] = message.split('\n')
  if (rest.length < SHORT_LINES && message.length <= SHORT_LENGTH) return { summary: message, log: '' }
  const summary = first.length > SHORT_LENGTH ? `${first.slice(0, SHORT_LENGTH)}…` : first
  // A single endless line has to stay readable as a whole.
  return { summary, log: summary === first ? rest.join('\n').trim() : message }
}
