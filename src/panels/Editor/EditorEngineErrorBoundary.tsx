// 编辑引擎(CodeEditor / MilkdownEditor lazy chunk)的局部错误边界(perf E2 复审 #3)。
//
// 引擎 chunk 加载失败(缺失/损坏/HMR 失配)会作为渲染错误抛出;没有局部边界时一路冒泡到
// 根节点,整个窗口崩掉。这里只接住引擎区:显示可见错误 + 重试,面板其余部分(tab 栏、模式
// 切换)照常可用。重试由父级换 key 重挂本边界,引擎重新加载(preloadableLazy 不缓存失败的加载)。

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '@/design';
import { t as translate } from '@/i18n';

type Props = {
  readonly onRetry: () => void;
  readonly children: ReactNode;
};

type State = { readonly failed: boolean };

export class EditorEngineErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[editor] engine failed to render', error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    // 文案随 locale:父级 EditorPanel 订阅 locale,重渲时本组件随之重渲。
    // alert 只包失败原因,「重试」在其外:按钮文字不读进警报(同市场索引失败块)。
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-sm text-fg-muted">
        <p role="alert">{translate('panels.editor.engine_load_failed')}</p>
        <Button variant="secondary" size="sm" onClick={this.props.onRetry}>
          {translate('panels.editor.engine_load_retry')}
        </Button>
      </div>
    );
  }
}
