/** What the studio shows before the first run: an idea without a project, or an unknown project. */
import { useSnapshot, useStudioState } from '../../app/studio'
import { Icon } from '../../components/icons'
import { Badge, Button, Card, Hint, Prose, Row } from '../../components/ui'
import type { ProjectBrief } from '../../protocol/types'
import { hasNobody } from '../convergence/seat-choice'
import { useNewRun } from '../convergence/use-new-run'
import { t } from '../../i18n'

export function IdeaIntro() {
  const steps = [t('独立提案'), t('收敛分歧'), t('分工与复核'), t('统一蓝图')]
  return (
    <header className="flex flex-col gap-3 pt-[16vh]">
      <h2 className="text-[28px] leading-tight">{t('从一个想法开始')}</h2>
      <Hint>{t('几个模型各自提案、互相质疑，收敛成一份蓝图。你确认之前，不会在磁盘上创建任何文件。')}</Hint>
      <ol className="intro-steps">
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </header>
  )
}

/** The summary is cut off by length, so its Markdown is incomplete and only the words are shown. */
const plainText = (source: string) => source.replace(/^#+\s*/gm, '').replace(/\n{2,}/g, '\n')

function BriefFacts({ brief }: { brief: ProjectBrief }) {
  const { gitBranch, fileCount, manifests, topEntries, readmeSummary } = brief
  return (
    <>
      <Row className="gap-x-5 text-[13px]">
        <span className="flex items-center gap-1.5">
          <Icon name="branch" size={14} />
          {gitBranch ?? t('没有 Git 分支')}
        </span>
        <span className="flex items-center gap-1.5">
          <Icon name="file" size={14} />
          {t('扫描到 {count} 个文件', { count: fileCount })}
        </span>
      </Row>
      {readmeSummary && <Prose className="intro-readme">{plainText(readmeSummary)}</Prose>}
      {manifests.length > 0 && (
        <Row>
          <span className="text-xs text-muted">{t('技术栈清单')}</span>
          {manifests.slice(0, 12).map((name) => (
            <Badge key={name} tone="info">
              {name}
            </Badge>
          ))}
          {manifests.length > 12 && <Hint>+{manifests.length - 12}</Hint>}
        </Row>
      )}
      {topEntries.length > 0 && (
        <Row>
          <span className="text-xs text-muted">{t('顶层内容')}</span>
          {topEntries.map((name) => (
            <code key={name} className="intro-entry">
              {name}
            </code>
          ))}
        </Row>
      )}
    </>
  )
}

export function ProjectIntro() {
  const { project, online } = useSnapshot()
  const brief = useStudioState((state) => state.convergence.brief)
  const { analyze, seats } = useNewRun()
  return (
    <Card id="project-intro" className="flex flex-col gap-4">
      <header className="flex flex-col gap-1.5">
        <Row>
          <Badge tone="warn">{t('发现已有项目 · 尚未建立圆桌基线')}</Badge>
        </Row>
        <h2 className="text-[24px] leading-tight break-words">{brief?.projectName ?? project?.name}</h2>
        <code className="text-xs break-all text-muted">{brief?.projectPath ?? project?.path}</code>
      </header>
      {brief && <BriefFacts brief={brief} />}
      <Row className="gap-x-4 border-t border-line pt-4">
        <Button variant="primary" icon="search" disabled={!online || hasNobody(seats)} onPress={analyze}>
          {t('先分析项目本身')}
        </Button>
        <Hint>{t('多个模型只读分析架构和风险，收敛成一份项目基线。之后的目标都可以以它为起点。')}</Hint>
      </Row>
    </Card>
  )
}
