// 转到定义有多个结果时的选择器状态(VSCode 默认 peek 列出全部定义;本项目没有 peek,用 Quick Pick 式选择器):共享 picker 切片 +
// 结果列表。打开时关掉其它选择器(同一时刻只有一个)。BDD: src/__tests__/editor-go-to-definition/
// 「查找文件引用」的结果同用这个列表(VSCode 放在「引用」视图;BDD: src/__tests__/markdown-file-references/)。

import { create } from 'zustand';
import { createPickerSlice, type PickerSlice } from '../picker/picker-slice';
import { useQuickOpenStore } from '../quick-open/store';
import { useCommandPaletteStore } from '../command-palette/store';
import { useOpenRecentStore } from '../open-recent/store';
import { useThemePickerStore } from '../theme-picker/store';
import { useLocalePickerStore } from '@/plugins/locale-picker/store';
import { useSwitchWindowStore } from '../switch-window/store';
import type { TsLocation } from '../../../electron/shared/ts-language';

/** 列表是什么:转到定义的多个结果 / 查找文件引用的结果(name = 被引用的文件名,标题用)。 */
export type LocationListKind = { readonly kind: 'definitions' } | { readonly kind: 'references'; readonly name: string };

export interface DefinitionPickerState extends PickerSlice {
  locations: readonly TsLocation[];
  list: LocationListKind;
  /** 结果还在计算(查找文件引用扫描期间先打开选择器显示「正在查找」)。 */
  loading: boolean;
  /** 本次打开的票据(showPending 发,fulfill 核对:期间关掉 / 换了一次查询 → 迟到的结果丢弃)。 */
  ticket: number;
  show: (locations: readonly TsLocation[]) => void;
  /** 先打开(加载中),返回票据。 */
  showPending: (list: LocationListKind) => number;
  /** 交付结果:票据已失效(关掉 / 换了)→ false;没有结果 → 关闭选择器(调用方提示),返回 true。 */
  fulfill: (ticket: number, locations: readonly TsLocation[]) => boolean;
}

const DEFINITIONS: LocationListKind = { kind: 'definitions' };

function closeOtherPickers(): void {
  useQuickOpenStore.getState().close();
  useCommandPaletteStore.getState().close();
  useOpenRecentStore.getState().close();
  useThemePickerStore.getState().close();
  useLocalePickerStore.getState().close();
  useSwitchWindowStore.getState().close();
}

export const useDefinitionPickerStore = create<DefinitionPickerState>((set, get) => {
  const slice = createPickerSlice(set);
  return {
    ...slice,
    locations: [],
    list: DEFINITIONS,
    loading: false,
    ticket: 0,
    show: (locations) => {
      closeOtherPickers();
      slice.open();
      set((s) => ({ locations, list: DEFINITIONS, loading: false, ticket: s.ticket + 1 }));
    },
    showPending: (list) => {
      closeOtherPickers();
      slice.open();
      const ticket = get().ticket + 1;
      set({ locations: [], list, loading: true, ticket });
      return ticket;
    },
    fulfill: (ticket, locations) => {
      const s = get();
      if (!s.isOpen || s.ticket !== ticket) return false;
      if (locations.length === 0) {
        s.close();
        set({ loading: false });
        return true;
      }
      set({ locations, loading: false });
      return true;
    },
  };
});
