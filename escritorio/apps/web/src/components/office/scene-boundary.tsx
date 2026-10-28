'use client';

import { Component, type ErrorInfo, type ReactNode } from 'react';

import { EmptyState } from '@/components/feedback/empty-state';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { ImageOff } from 'lucide-react';

// Catches a failure of the scene host (WebGL/PixiJS did not start): the scene becomes the text
// `escritorio.no-webgl.*`, the accessible list opens in its place (`onFailure`), and the HUD and panel keep working
// (docs/design/ux/escritorio.md section 11, "Cena indisponível"). The error itself is not shown (it may carry paths).
interface Props {
  readonly children: ReactNode;
  readonly onFailure: () => void;
}
interface State {
  readonly failed: boolean;
}

export class SceneBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    this.props.onFailure();
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="flex h-full items-center justify-center bg-scene-backdrop">
        <EmptyState
          icon={ImageOff}
          title={t('escritorio.no-webgl.title')}
          description={t('escritorio.no-webgl.body')}
          action={
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                this.setState({ failed: false });
              }}
            >
              {t('common.retry')}
            </Button>
          }
        />
      </div>
    );
  }
}
