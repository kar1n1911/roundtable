/** How different views became one decision, topic by topic. */
import { Markdown } from '../../components/Markdown'
import { Disclosure, Hint } from '../../components/ui'
import { Peer, listSource, useRun } from './bits'
import { splitPositions } from './run-view'
import { t } from '../../i18n'

export function ResolutionTable() {
  const { run } = useRun()
  const { disputesResolved, agreements, phase } = run.rfc.status
  if (phase !== 'Ratified' && !disputesResolved.length && !agreements.length) return null
  const peers = [...new Set([...run.proposals.map(({ spec }) => spec.peer), ...run.nodes.map(({ meta }) => meta.name)])]
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-[17px]">{t('分歧消解对照表')}</h2>
      {disputesResolved.length === 0 ? (
        <Hint>{t('这次运行没有需要消解的分歧。')}</Hint>
      ) : (
        <table className="cv-resolutions">
          <thead>
            <tr>
              <th>{t('议题')}</th>
              <th>{t('各方立场')}</th>
              <th>{t('统一决定')}</th>
            </tr>
          </thead>
          <tbody>
            {disputesResolved.map((dispute, index) => (
              <tr key={index}>
                <th scope="row">{dispute.topic}</th>
                <td data-label={t('各方立场')}>
                  {splitPositions(dispute.positions, peers).map((position, row) => (
                    <div key={row} className="not-first:mt-2">
                      {position.peer && <Peer name={position.peer} />}
                      <Markdown source={position.text} />
                    </div>
                  ))}
                </td>
                <td data-label={t('统一决定')} className="cv-decision">
                  <Markdown source={dispute.resolution} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {agreements.length > 0 && (
        <Disclosure summary={t('达成一致的 {count} 点', { count: agreements.length })}>
          <Markdown source={listSource(agreements)} />
        </Disclosure>
      )}
    </section>
  )
}
