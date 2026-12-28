/** Shows a rendering error in place of the part that failed. */
import { Component, type ReactNode } from 'react'
import { errorMessage } from '../state/errors'
import { Button, Prose, Warning } from './ui'
import { t } from '../i18n'

export class ErrorBoundary extends Component<{ children: ReactNode }, { failure: string | null }> {
  state = { failure: null }

  static getDerivedStateFromError(error: unknown): { failure: string } {
    return { failure: errorMessage(error) }
  }

  render(): ReactNode {
    if (this.state.failure === null) return this.props.children
    return (
      <div role="alert" className="flex flex-col items-start gap-3 p-6">
        <Prose>{t('这部分界面没能显示。')}</Prose>
        <Warning>{this.state.failure}</Warning>
        <Button icon="refresh" onPress={() => this.setState({ failure: null })}>
          {t('重新显示')}
        </Button>
      </div>
    )
  }
}
