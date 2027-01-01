// Explorer 文件树装饰贡献(M-Plugin v3.1)。
// 插件提供 fn(entry) → Decoration | null;FileRow 渲染时合并所有装饰应用到行。
//
// V2(2026-05):加 icon 字段,plugin 可替换默认 file-icon(file-icon.tsx
// 按扩展名映射的彩色图标)。常见用例:git modified 状态 / 文件加密标记 /
// 第三方语言扩展自带 icon。

import type { ReactNode } from 'react';
import type { Disposable } from '../types';
import { SnapshotRegistry } from './snapshot-registry';
import { sliceCodeUnits } from '../../../electron/shared/slice-code-units';

export interface DecoratorEntry {
  readonly path: string;
  readonly isDirectory: boolean;
}

export interface Decoration {
  /** 行右侧短标签,如 'M' / '12K' / '+3'. */
  readonly badge?: string;
  /** badge 颜色(任意 CSS color). */
  readonly badgeColor?: string;
  /** 文件名颜色覆盖. */
  readonly textColor?: string;
  /** 追加到 title attr,多个用 · 拼接. */
  readonly tooltip?: string;
  /**
   * V2:替换默认文件图标(getFileIconComponent 按 ext 映射的)。
   * 取首个非空(跟 badge 同款 first-wins)。
   * plugin 可传任意 ReactNode(SVG / <img/> / icon component);建议尺寸
   * 16×16 与默认 ICON_SIZE 一致。
   */
  readonly icon?: ReactNode;
}

export type DecoratorFn = (entry: DecoratorEntry) => Decoration | null;

/** 合并结果:icon 另记它来自哪个 decorator(渲染出错时按其所有者归属插件,BDD: plugin-render-isolation)。 */
export interface MergedDecoration extends Decoration {
  readonly iconSource?: DecoratorFn;
}

// 边界(E54,E47 输入侧对偶):register(fn) 此前信任插件输入,不校验 fn 是函数,也无注册数量上限
//(E47 只限制 decorator 输出字段)。非函数 fn 会在每个可见 FileRow 的 mergeDecorations 中反复抛
// TypeError + 刷 console.warn(虽被 try/catch 兜住);注册成千上万个 decorator 让文件树每行渲染变成
// 无界 O(N) 调用,滚动/展开卡顿。register 入口校验 fn 为函数 + 全局数量上限,非法/超限抛、不入表。
const MAX_DECORATORS = 256;

// 数组型(无 key、同一 fn 可重复注册、上限 MAX_DECORATORS),故不走 KeyedRegistry.registerKeyed;
// 订阅 / 监听器隔离 / 快照缓存与 KeyedRegistry 共用 SnapshotRegistry。
export class ExplorerDecoratorRegistry extends SnapshotRegistry<DecoratorFn> {
  private fns: DecoratorFn[] = [];

  constructor() {
    super('explorer-decorator');
  }

  register(fn: DecoratorFn): Disposable {
    if (typeof fn !== 'function') {
      throw new Error('[explorer-decorator] register expects a function');
    }
    if (this.fns.length >= MAX_DECORATORS) {
      throw new Error(
        `[explorer-decorator] too many decorators registered (>= ${MAX_DECORATORS})`,
      );
    }
    this.fns.push(fn);
    this.changed();
    let disposed = false;
    return {
      dispose: () => {
        if (disposed) return;
        disposed = true;
        const i = this.fns.indexOf(fn);
        if (i >= 0) {
          this.fns.splice(i, 1);
          this.changed();
        }
      },
    };
  }

  protected isEmpty(): boolean {
    return this.fns.length === 0;
  }

  protected buildSnapshot(): readonly DecoratorFn[] {
    const fns = new Array<DecoratorFn>(this.fns.length);
    for (let i = 0; i < this.fns.length; i++) fns[i] = this.fns[i]!;
    return fns;
  }
}

// 边界(E47,插件输出校验):mergeDecorations 此前信任插件 decorator 返回值,badge/tooltip/
// textColor/badgeColor 不校验类型/长度,tooltips 无数量/总长上限,最后 join(' · ') 塞进每个 FileRow
// 的 title。畸形 decorator 可对每个可见文件返回超长 tooltip/badge 或非字符串值 → 虚拟列表滚动反复
// 拼接巨大 title 卡顿;非字符串 badge 进 React 渲染路径触发异常/怪异输出。合并时只接受有限长度
// 字符串,限制 tooltip 数量 + 合并后总长,非法字段丢弃(保留单 decorator try/catch 隔离)。
const DEC_BADGE_MAX = 64; // 短标签('M'/'12K'/'+3')
const DEC_COLOR_MAX = 64; // CSS color 串
const DEC_TOOLTIP_MAX = 1024; // 单 tooltip
const DEC_TOOLTIPS_COUNT_MAX = 32; // tooltip 数量
const DEC_TOOLTIP_TOTAL_MAX = 4096; // 合并后总长

function decString(v: unknown, max: number): string | undefined {
  return typeof v === 'string' && v.length > 0 && v.length <= max
    ? v
    : undefined;
}

/**
 * 合并多个装饰器对同一 entry 的输出。
 * - badge / badgeColor / icon:取首个非空(first-VALID-wins;非法字段丢弃)
 * - textColor:后者赢(最近的合法覆盖)
 * - tooltip:合法项用 ` · ` 拼接(数量 + 总长上限)
 * - 单 fn 抛错 → 跳过该 fn,其它继续
 */
export function mergeDecorations(
  entry: DecoratorEntry,
  fns: readonly DecoratorFn[],
): MergedDecoration | null {
  let badge: string | undefined;
  let badgeColor: string | undefined;
  let textColor: string | undefined;
  let icon: ReactNode | undefined;
  let iconSource: DecoratorFn | undefined;
  let tooltips: string[] | null = null;
  let tooltipCount = 0;

  for (const fn of fns) {
    let dec: Decoration | null;
    try {
      dec = fn(entry);
    } catch (err) {
      console.warn('[explorer-decorator] fn threw', err);
      continue;
    }
    if (!dec || typeof dec !== 'object') continue;
    // 边界(E47):badge 只接受有限长度字符串;非法则丢弃,让后续 decorator 的合法 badge 赢
    //(first-VALID-wins)。badgeColor 与 badge 绑定,独立校验。
    if (badge === undefined) {
      const b = decString(dec.badge, DEC_BADGE_MAX);
      if (b !== undefined) {
        badge = b;
        badgeColor = decString(dec.badgeColor, DEC_COLOR_MAX);
      }
    }
    if (icon === undefined && dec.icon !== undefined) {
      icon = dec.icon;
      iconSource = fn;
    }
    const tc = decString(dec.textColor, DEC_COLOR_MAX);
    if (tc !== undefined) textColor = tc;
    const tip = decString(dec.tooltip, DEC_TOOLTIP_MAX);
    if (tip !== undefined && tooltipCount < DEC_TOOLTIPS_COUNT_MAX) {
      tooltips ??= new Array<string>(DEC_TOOLTIPS_COUNT_MAX);
      tooltips[tooltipCount++] = tip;
    }
  }

  if (
    badge === undefined &&
    textColor === undefined &&
    icon === undefined &&
    tooltipCount === 0
  ) {
    return null;
  }
  // 边界(E47):合并后总长上限 —— 数量(≤32)×单长(≤1024)已有界,再对 join 结果硬截断兜底。
  let tooltip: string | undefined;
  if (tooltipCount > 0) {
    tooltips!.length = tooltipCount;
    const joined = tooltips!.join(' · ');
    tooltip = sliceCodeUnits(joined, DEC_TOOLTIP_TOTAL_MAX);
  }
  return { badge, badgeColor, textColor, icon, tooltip, ...(iconSource ? { iconSource } : {}) };
}
