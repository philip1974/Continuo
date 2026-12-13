// 插件页「第三方插件」列表顺序(BDD: src/__tests__/plugins-tab-content/)。
// 对齐 VSCode 扩展视图「已安装」默认排序:运行中的在前,再按显示名 localeCompare;视图打开期间不因状态变化重排,
// 新出现的插件按排序插到它在新排序里前一项之后,消失的移除(下次进入本页重新排序)。
// Ported from microsoft/vscode src/vs/workbench/contrib/extensions/browser/extensionsViews.ts
//(filterInstalledExtensions 的 defaultSort、mergeAddedExtensions),MIT License。
// 「运行中」= Continuo 的 status === 'enabled'(已激活实例;禁用 / 激活失败都不算)。VSCode 的语言包 / 不兼容 / 弃用 /
// 过时 / 待操作分组在 Continuo 无对应(无效插件另成一段排在最前),不移植。
import { useRef } from 'react';
import type { PluginListItem } from '../PluginManager';

/** 默认排序:运行中在前,同组按显示名(manifest.name)以当前界面语言比较;不改入参。 */
export function sortInstalledPlugins(plugins: readonly PluginListItem[], locale: string): PluginListItem[] {
  const running = (p: PluginListItem) => p.status === 'enabled';
  return [...plugins].sort((a, b) => {
    const ra = running(a);
    const rb = running(b);
    if (ra !== rb) return ra ? -1 : 1;
    return a.manifest.name.localeCompare(b.manifest.name, locale);
  });
}

/**
 * 保持已显示顺序:previous 中仍在的 id 原位保留,sorted 中新出现的插到它在 sorted 里前一项(已在结果中的)之后,
 * 前面都没有则放最前(VSCode mergeAddedExtensions)。
 */
export function mergeInstalledOrder(previous: readonly string[], sorted: readonly PluginListItem[]): string[] {
  const live = new Set(sorted.map((p) => p.id));
  const order = previous.filter((id) => live.has(id));
  for (let i = 0; i < sorted.length; i++) {
    const id = sorted[i]!.id;
    if (order.includes(id)) continue;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const prev = order.indexOf(sorted[j]!.id);
      if (prev !== -1) {
        at = prev + 1;
        break;
      }
    }
    order.splice(at, 0, id);
  }
  return order;
}

/** 本页挂载期间的显示顺序:首次按默认排序,之后按 mergeInstalledOrder 保持。 */
export function useInstalledPluginOrder(plugins: readonly PluginListItem[], locale: string): readonly PluginListItem[] {
  const orderRef = useRef<readonly string[] | null>(null);
  const cacheRef = useRef<{ plugins: readonly PluginListItem[]; ordered: readonly PluginListItem[] } | null>(null);
  if (cacheRef.current?.plugins === plugins) return cacheRef.current.ordered;
  const sorted = sortInstalledPlugins(plugins, locale);
  const order = orderRef.current === null ? sorted.map((p) => p.id) : mergeInstalledOrder(orderRef.current, sorted);
  orderRef.current = order;
  const byId = new Map(plugins.map((p) => [p.id, p]));
  const ordered = order.map((id) => byId.get(id)!);
  cacheRef.current = { plugins, ordered };
  return ordered;
}
