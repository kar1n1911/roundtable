/** Every action of the controllers, newest first. */
import { Disclosure } from '../../components/ui'
import { engineText } from '../../state/errors'
import { formatEventTime } from '../labels'
import { useRun } from './bits'
import { t } from '../../i18n'

/** Failures read "Stage object: reason", and only the reason has a translation. */
function eventText(message: string): string {
  const split = message.indexOf(': ')
  if (split < 0) return engineText(message)
  return message.slice(0, split + 2) + engineText(message.slice(split + 2))
}

export function EventTimeline() {
  const { events } = useRun().run
  if (!events.length) return null
  return (
    <Disclosure className="cv-fold cv-events" summary={t('协调事件 {count} 条', { count: events.length })}>
      <ol>
        {events.toReversed().map((event) => (
          <li key={event.seq} data-level={event.level}>
            <time className="shrink-0 font-mono text-muted">{formatEventTime(event.at)}</time>
            <div className="min-w-0">
              <b className="font-medium">{event.reason}</b>{' '}
              <span className="text-muted">
                {event.kind}/{event.object}
              </span>
              <p className="break-words">{eventText(event.message)}</p>
            </div>
          </li>
        ))}
      </ol>
    </Disclosure>
  )
}
