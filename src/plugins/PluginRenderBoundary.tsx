// 第三方插件贡献界面的局部错误边界(BDD: src/__tests__/plugin-render-isolation/)。
//
// 插件的状态栏项 / 面板 / 设置页 / 各处 icon 在宿主 React 树里渲染;没有局部边界时,任一插件组件渲染抛错一路冒泡到
// 根,整个主窗白屏(状态栏项每次启动都渲染 → 每次启动都白屏)。对齐 VSCode:扩展出错不拖垮工作台,只有出错的视图
// 就地显示错误。模式同 EditorEngineErrorBoundary;接住后按贡献的所有者上报 PluginManager(标 failed,通知由
// plugin-failure-notify 统一出口去重发一次)。内置插件(`core:`)贡献不包。

import { Component, useRef, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '@/design';
import { focusWithinOrLost } from '@/design/focus-within-or-lost';
import { useT } from '@/i18n';
import { notifyThrownError } from '@/notifications/notify-thrown-error';
import { getUserPluginManager } from './PluginManager';
import { contributionPluginId, isThirdPartyContribution } from './scoped-app';
import { useUserPluginList } from './use-user-plugin-list';

type Variant = 'inline' | 'block';

interface Props {
  /** 注册表里的贡献 spec(或 decorator 函数):据此判断是否第三方、归属哪个插件;换新对象(重新注册)即复位。 */
  readonly owner: object;
  /** inline:状态栏项 / 图标位,紧凑错误图标;block:面板 / 设置页,带「禁用插件」「重载」的错误块。 */
  readonly variant: Variant;
  /**
   * block 错误块的「禁用插件」/「重载」完成后错误块被替换(占位 / 恢复的内容),焦点随之掉到 body —— 此时调用,把焦点
   * 交给替换出的内容(对齐 VSCode:操作后焦点落在替换出的视图)。焦点已被移到别处则不调用。
   */
  readonly refocus?: () => void;
  readonly children?: ReactNode;
}

interface BoundaryProps extends Props {
  readonly pluginId: string | null;
}

interface State {
  readonly failed: boolean;
  readonly owner: object;
}

class Boundary extends Component<BoundaryProps, State> {
  override state: State = { failed: false, owner: this.props.owner };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  // 同一渲染位换了新 spec(插件重载 / 重新启用后重新注册)→ 复位,渲染新贡献。
  static getDerivedStateFromProps(props: BoundaryProps, state: State): Partial<State> | null {
    return props.owner === state.owner ? null : { failed: false, owner: props.owner };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(`[plugin] ${this.props.pluginId ?? '(unknown)'} contribution failed to render`, error, info.componentStack);
    if (this.props.pluginId !== null) getUserPluginManager()?.markRenderFailed(this.props.pluginId, error);
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <RenderErrorFallback pluginId={this.props.pluginId} variant={this.props.variant} refocus={this.props.refocus} />
    );
  }
}

export function PluginRenderBoundary({ owner, variant, refocus, children }: Props): ReactNode {
  if (!isThirdPartyContribution(owner)) return children;
  return (
    <Boundary owner={owner} variant={variant} refocus={refocus} pluginId={contributionPluginId(owner)}>
      {children}
    </Boundary>
  );
}

// lucide circle-alert 字形
const ERROR_ICON = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="10" />
    <line x1="12" x2="12" y1="8" y2="12" />
    <line x1="12" x2="12.01" y1="16" y2="16" />
  </svg>
);

function RenderErrorFallback({
  pluginId,
  variant,
  refocus,
}: {
  pluginId: string | null;
  variant: Variant;
  refocus: (() => void) | undefined;
}) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const plugins = useUserPluginList();
  const name = pluginId === null ? null : (plugins.find((p) => p.id === pluginId)?.manifest.name ?? pluginId);
  const message =
    name === null ? t('plugins_tab.render_error.unknown') : t('plugins_tab.render_error.title', { name });
  if (variant === 'inline') {
    return (
      <span role="img" aria-label={message} title={message} className="inline-flex shrink-0 items-center text-error">
        {ERROR_ICON}
      </span>
    );
  }
  const run = (op: (id: string) => Promise<unknown> | undefined) => () => {
    if (pluginId === null) return;
    const root = rootRef.current;
    // 面板焦点根:贡献先注销、错误块随之卸载时,面板把丢失的焦点暂交给它(占位此时尚未变成「已禁用」,没有控件)。
    const panelRoot = root?.closest('[data-panel-focus-root]') ?? null;
    void Promise.resolve(op(pluginId))
      .catch((err: unknown) => notifyThrownError(err))
      .finally(() => {
        if (!refocus || !root) return;
        // 等替换出的内容提交到 DOM 后再交焦点;焦点仍在错误块内、已丢失(错误块被卸载)或停在面板根上才交,不抢用户移走的焦点。
        // 用错误块所在文档的窗口排帧(面板可能在 popout 窗口)。
        (root.ownerDocument.defaultView ?? window).requestAnimationFrame(() => {
          const doc = root.ownerDocument;
          if (focusWithinOrLost(doc, root) || (panelRoot !== null && doc.activeElement === panelRoot)) refocus();
        });
      });
  };
  return (
    // alert 只包失败原因,「禁用插件」「重载」在其外:按钮文字不读进警报(同市场索引失败块)。
    <div ref={rootRef} className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-fg-muted">
      <p role="alert" className="flex items-center gap-2 text-error">
        {ERROR_ICON}
        <span>{message}</span>
      </p>
      {pluginId !== null && (
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={run((id) => getUserPluginManager()?.disable(id))}>
            {t('plugins_tab.btn.disable_plugin')}
          </Button>
          <Button variant="secondary" size="sm" onClick={run((id) => getUserPluginManager()?.reload(id))}>
            {t('plugins_tab.btn.reload')}
          </Button>
        </div>
      )}
    </div>
  );
}
