// 每个窗口的活动编辑器组:窗口(主窗 / 各 popout 子窗)里最近激活的编辑器组 = 组 MRU 中属于该窗口的第一个。
// VSCode:主窗与各辅助窗口的 EditorPart 各自维护 _activeGroup,`.editor-group-container.active`(tab 栏的 unfocused 样式)
// 按窗口判定 —— 子窗获焦时主窗自己的活动组仍是活动样式。全局 activeGroupId(命令目标等)不变,这里只供 tab 栏视觉判定。
// 编辑器组所在窗口随弹出 / 收回 / 拖到子窗变化;dockview 的组结构事件派发在 location 改完之前,故同步算一次、microtask 再算一次
//(同 main-window-active-panel)。
// BDD: src/__tests__/editor-groups/(README「每窗口活动组」)

import { useSyncExternalStore } from 'react';
import type { DockviewApi } from 'dockview-react';
import { useEditorStore, editorGroupIdsOf } from '@/stores/editor.store';
import { getDockApi, subscribeDockApi } from './dock-api-ref';
import { windowKeyOf } from './group-mru';
import { onPopoutRestoreSettled } from './popout-restore-settle';
import { isEditorGroupId } from '../../../electron/shared/editor-group-id';

type Group = DockviewApi['groups'][number];

/** 编辑器组 id → 所在窗口(windowKeyOf);不在表里的组按主窗。 */
export type EditorGroupWindows = ReadonlyMap<string, string>;

const MAIN = 'main';
const EMPTY: EditorGroupWindows = new Map();
let snapshot: EditorGroupWindows = EMPTY;
const listeners = new Set<() => void>();
let apiSubs: { dispose(): void }[] = [];
const locationSubs = new Map<Group, { dispose(): void }>();
let stopApiWatch: (() => void) | null = null;
let attachedApi: DockviewApi | null = null;

function compute(api: DockviewApi | null): EditorGroupWindows {
  const next = new Map<string, string>();
  for (const panel of api?.panels ?? []) if (isEditorGroupId(panel.id) && panel.group) next.set(panel.id, windowKeyOf(panel.group));
  return next;
}

function recompute(api: DockviewApi | null): void {
  // 组的 location 变化(弹出 / 收回)只在组上派发:跟上新出现的组、放掉已移除的
  const live = new Set(api?.groups ?? []);
  for (const [group, sub] of locationSubs) {
    if (live.has(group)) continue;
    sub.dispose();
    locationSubs.delete(group);
  }
  for (const group of live) {
    const sub = locationSubs.has(group) ? undefined : group.api.onDidLocationChange?.(() => recomputeNowAndSoon(api));
    if (sub) locationSubs.set(group, sub);
  }
  const next = compute(api);
  if (next.size === snapshot.size && [...next].every(([id, key]) => snapshot.get(id) === key)) return;
  snapshot = next.size === 0 ? EMPTY : next;
  for (const listener of [...listeners]) listener();
}

function recomputeNowAndSoon(api: DockviewApi | null): void {
  recompute(api);
  queueMicrotask(() => {
    if (attachedApi === api) recompute(api);
  });
}

function detach(): void {
  for (const sub of apiSubs) sub.dispose();
  apiSubs = [];
  for (const sub of locationSubs.values()) sub.dispose();
  locationSubs.clear();
}

function attach(api: DockviewApi | null): void {
  detach();
  attachedApi = api;
  const sync = (): void => recomputeNowAndSoon(api);
  // 只读视觉判定:取不到的事件(精简的 dock 替身)跳过,不影响其它入口
  const events = api
    ? [api.onDidAddPanel, api.onDidRemovePanel, api.onDidMovePanel, api.onDidAddGroup, api.onDidRemoveGroup, api.onDidLayoutFromJSON]
    : [];
  apiSubs = api
    ? [
        ...events.flatMap((on) => (typeof on === 'function' ? [on.call(api, sync)] : [])),
        {
          dispose: onPopoutRestoreSettled((settled) => {
            if (settled === api) recompute(api);
          }),
        },
      ]
    : [];
  recompute(api);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    stopApiWatch = subscribeDockApi(attach);
    attach(getDockApi());
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stopApiWatch?.();
    stopApiWatch = null;
    detach();
    attachedApi = null;
    snapshot = EMPTY;
  };
}

const getSnapshot = (): EditorGroupWindows => snapshot;

/**
 * groupId 所在窗口的活动编辑器组:[全局活动组, ...组 MRU, ...组顺序] 里第一个与 groupId 同窗的组。
 * 所有组同窗(或不知道所在窗口)时即全局活动组。
 */
export function windowActiveEditorGroupIdOf(
  s: Parameters<typeof editorGroupIdsOf>[0] & { readonly activeGroupId: string; readonly groupMru?: readonly string[] },
  groupId: string,
  windows: EditorGroupWindows,
): string {
  const key = windows.get(groupId) ?? MAIN;
  for (const id of [s.activeGroupId, ...(s.groupMru ?? []), ...editorGroupIdsOf(s)]) {
    if ((windows.get(id) ?? MAIN) === key) return id;
  }
  return groupId;
}

/** groupId 是不是它所在窗口的活动编辑器组(tab 栏 unfocused 样式据此判定)。 */
export function useIsWindowActiveEditorGroup(groupId: string): boolean {
  const windows = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return useEditorStore((s) => windowActiveEditorGroupIdOf(s, groupId, windows) === groupId);
}
