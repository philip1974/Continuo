// 懒加载面板 / 编辑引擎组件(preloadableLazy)+ 把组件包装成 PanelSpec.factory / SettingTab.render 可直接传的函数(lazyPanel)。
//
// 为什么不用 React.lazy:React 19 对 Suspense 回退节流 —— 回退提交后 300ms 内解析出的内容推迟到满 300ms 才揭示
//(react-dom-client 的 globalMostRecentFallbackTime + 300,只作用于 retry lane),且每次回退都重置计时:编辑器面板挂起
// → 300ms 后揭示 → 引擎再挂起 → 又 300ms,期间编辑器组空白。预取过 chunk 也没用:React.lazy 首次渲染照样挂起。
// preloadableLazy 已加载 → 同步渲染;未加载 → 先渲染空、加载完以普通更新换上(不走 Suspense,不受节流)。
// 渲染层的懒加载一律经它(BDD: src/__tests__/lazy-panel/ 静态守护:src 下不得再直接用 React.lazy)。

import {
  Suspense,
  createElement,
  useEffect,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';

const EMPTY_LAZY_PANEL_PROPS: Record<string, never> = {};

export interface PreloadableLazy<C> {
  /** 组件:模块已加载 → 同步渲染;否则先渲染空、加载完换上(加载失败抛给最近的错误边界,重挂后重新加载)。 */
  readonly Component: C;
  /** 预取模块(重复调用共用同一次加载;失败不缓存,下次重新 import)。与 Component 共用这一加载器 → 同一 chunk。 */
  readonly preload: () => Promise<unknown>;
}

type LoadState<T> = { impl: T } | { error: unknown } | null;

/** 懒加载组件:预取完成后挂载直接渲染已加载的组件;否则加载完以普通状态更新换上(不经 Suspense 挂起)。 */
export function preloadableLazy<C extends ComponentType<never>>(
  load: () => Promise<{ default: C }>,
): PreloadableLazy<C> {
  // 内部按「接受任意 props 的组件」处理,对外保持调用方组件的类型(同 React.lazy 的 T extends ComponentType<any>)。
  type Loaded = ComponentType<object>;
  let loaded: Loaded | null = null;
  let pending: Promise<{ default: Loaded }> | null = null;
  const preload = (): Promise<{ default: Loaded }> => {
    pending ??= (load as unknown as () => Promise<{ default: Loaded }>)().then(
      (m) => {
        loaded = m.default;
        return m;
      },
      (err: unknown) => {
        pending = null;
        throw err;
      },
    );
    return pending;
  };
  function PreloadableComponent(props: object): ReactNode {
    // 已加载后组件类型固定不变(状态里只存一次),父组件重渲染不重挂
    const [state, setState] = useState<LoadState<Loaded>>(() => (loaded ? { impl: loaded } : null));
    useEffect(() => {
      if (state !== null) return;
      let live = true;
      preload().then(
        (m) => {
          if (live) setState({ impl: m.default });
        },
        (error: unknown) => {
          if (live) setState({ error });
        },
      );
      return () => {
        live = false;
      };
    }, [state]);
    if (state === null) return null;
    if ('error' in state) throw state.error;
    return createElement(state.impl, props);
  }
  return { Component: PreloadableComponent as unknown as C, preload };
}

export function lazyPanel<P = unknown>(
  Lazy: ComponentType<P>,
): (props?: unknown) => ReactNode {
  // Suspense 边界兜住面板内部(插件 / 子组件)可能的挂起;preloadableLazy 本身不挂起。
  return function LazyPanel(props?: unknown) {
    return createElement(
      Suspense,
      { fallback: null },
      createElement(
        Lazy as ComponentType<Record<string, never>>,
        (props ?? EMPTY_LAZY_PANEL_PROPS) as Record<string, never>,
      ),
    );
  };
}
