// 内置面板的局部错误边界(BDD: src/__tests__/dock-panel-error-boundary/)。
//
// 内置面板多是懒加载 chunk(preloadableLazy):chunk 缺失 / 损坏 / 渲染抛错没有局部边界时一路冒泡到根,整个窗口白屏、
// 无法就地恢复。对齐 VSCode ErrorPlaceholderEditor:只有出错的面板显示错误 +「重试」,其余界面照常可用。
// 重试 = 换 key 重挂内容(preloadableLazy 不缓存失败的加载 → 重新 import)。第三方插件面板走 PluginRenderBoundary。
// 模式同 EditorEngineErrorBoundary。

import { Component, Fragment, useRef, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '@/design';
import { focusWithinOrLost } from '@/design/focus-within-or-lost';
import { useT } from '@/i18n/react';

interface Props {
  /** 用于日志的面板 type。 */
  readonly type: string;
  /** 点「重试」后把焦点交给重挂出的面板内容(内容可能还要等 chunk 加载,由调用方等落点出现)。 */
  readonly refocus?: () => void;
  readonly children?: ReactNode;
}

interface State {
  readonly failed: boolean;
  readonly attempt: number;
}

export class PanelErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false, attempt: 0 };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(`[dock] panel "${this.props.type}" failed to render`, error, info.componentStack);
  }

  private refocusPending = false;

  private readonly retry = (handBackFocus: boolean): void => {
    this.refocusPending = handBackFocus;
    this.setState((s) => ({ failed: false, attempt: s.attempt + 1 }));
  };

  // 重挂已提交(错误块已卸载)后再交焦点。
  override componentDidUpdate(): void {
    if (!this.refocusPending || this.state.failed) return;
    this.refocusPending = false;
    this.props.refocus?.();
  }

  override render(): ReactNode {
    if (this.state.failed) return <PanelErrorFallback onRetry={this.retry} />;
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
  }
}

function PanelErrorFallback({ onRetry }: { onRetry: (handBackFocus: boolean) => void }) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const retry = () => {
    const root = rootRef.current;
    // 错误块随即被卸载、焦点会掉到 body:焦点在错误块内(点了「重试」)才交给重挂出的内容,不抢用户移走的焦点。
    onRetry(root !== null && focusWithinOrLost(root.ownerDocument, root));
  };
  return (
    // alert 只包失败原因,「重试」在其外:按钮文字不读进警报(同市场索引失败块)。
    <div
      ref={rootRef}
      className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-fg-muted"
    >
      <p role="alert">{t('dock.panel.load_failed')}</p>
      <Button variant="secondary" size="sm" onClick={retry}>
        {t('dock.panel.load_retry')}
      </Button>
    </div>
  );
}
