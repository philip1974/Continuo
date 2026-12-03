// @vitest-environment jsdom
// BDD: markdown-outline 第 4 条「大纲偏好跨窗口」(第 220 轮 B 组)—— 展开 / 跟随光标 / 排序是全局偏好(同一份 localStorage):
// 一个窗口只改其中一项不覆盖别的窗口改过的其它项;别的窗口的修改同步进本窗口(内存与 UI 一致,之后的写入也不带回旧值)。
// 两个窗口 = 两份独立加载的 outline-store 模块,共用 localStorage;跨窗口的 storage 事件由测试派发(同一 document 的写不触发它)。
import { beforeEach, describe, expect, it, vi } from 'vitest';

type OutlineStoreModule = typeof import('@/panels/Outline/outline-store');

async function openWindow(): Promise<OutlineStoreModule> {
  vi.resetModules();
  return import('@/panels/Outline/outline-store');
}

function deliverStorageEvent(key: string): void {
  window.dispatchEvent(new StorageEvent('storage', { key }));
}

beforeEach(() => {
  localStorage.clear();
});

describe('大纲偏好跨窗口', () => {
  it('W1 选「按名称排序」后 W2 只展开大纲:存储里 sortBy 仍是 name,W2 内存同步为 name', async () => {
    const w1 = await openWindow();
    const w2 = await openWindow();
    const key = w1.OUTLINE_PREFS_KEY;

    w1.useOutlineStore.getState().setSortBy('name');
    deliverStorageEvent(key);
    expect(w2.useOutlineStore.getState().sortBy).toBe('name');

    w2.useOutlineStore.getState().setExpanded(true);
    deliverStorageEvent(key);
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ expanded: true, followCursor: true, sortBy: 'name' });
    expect(w1.useOutlineStore.getState().expanded).toBe(true);
  });

  it('没收到 storage 事件时写入也只改变动的那一项(先读最新值合并)', async () => {
    const w1 = await openWindow();
    const w2 = await openWindow();
    const key = w1.OUTLINE_PREFS_KEY;

    w1.useOutlineStore.getState().setFollowCursor(false);
    w2.useOutlineStore.getState().setSortBy('name');
    w2.useOutlineStore.getState().requestFocus();
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ expanded: true, followCursor: false, sortBy: 'name' });
  });

  it('别的窗口收起大纲 → 本窗同步收起,未兑现的聚焦请求作废(同手动收起)', async () => {
    const w1 = await openWindow();
    const w2 = await openWindow();
    w1.useOutlineStore.getState().setExpanded(true);
    deliverStorageEvent(w1.OUTLINE_PREFS_KEY);
    w2.useOutlineStore.getState().requestFocus();
    expect(w2.useOutlineStore.getState().focusHandled).toBe(0);

    w1.useOutlineStore.getState().setExpanded(false);
    deliverStorageEvent(w1.OUTLINE_PREFS_KEY);
    const s = w2.useOutlineStore.getState();
    expect(s.expanded).toBe(false);
    expect(s.focusHandled).toBe(s.focusRequest);
  });
});
