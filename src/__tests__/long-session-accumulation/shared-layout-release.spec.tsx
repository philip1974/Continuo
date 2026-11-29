// @vitest-environment jsdom
// BDD: long-session-accumulation 契约 2 —— 关闭的 tab / 组不在 motion 共享布局表(sharedNodes)留残留。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render } from '@testing-library/react';
import { domMax, LazyMotion, rootProjectionNode } from 'motion/react';
import { SharedTab } from '@/shell/motion/SharedTab';
import { SHARED_LAYOUT_RELEASE_DELAY_MS } from '@/shell/motion/shared-layout-release';
import { tabIndicatorLayoutId } from '@/shell/motion/tokens';
import { makeChildDocument } from '../_helpers/child-document';

interface TabApi {
  id: string;
  setActive: (v: boolean) => void;
  /** dockview 把面板挪到别的组:api.group 先换,再派发 onDidGroupChange(tab 组件与 DOM 复用,不重挂载) */
  moveToGroup: (groupId: string) => void;
}

const noop = () => ({ dispose: () => {} });

function makeApi(id: string, groupId: string, active: boolean) {
  let activeCb: ((e: { isActive: boolean }) => void) | null = null;
  let visCb: ((e: { isVisible: boolean }) => void) | null = null;
  const groupCbs = new Set<() => void>();
  const api = {
    id,
    title: id,
    isActive: active,
    isVisible: active,
    group: { id: groupId, api: { isMaximized: () => false }, panels: [] },
    close: vi.fn(),
    setActive: vi.fn(),
    onDidActiveChange: (cb: (e: { isActive: boolean }) => void) => ((activeCb = cb), noop()),
    onDidVisibilityChange: (cb: (e: { isVisible: boolean }) => void) => ((visCb = cb), noop()),
    onDidTitleChange: noop,
    onDidGroupChange: (cb: () => void) => (groupCbs.add(cb), { dispose: () => groupCbs.delete(cb) }),
  };
  const handle: TabApi = {
    id,
    setActive: (v) => {
      api.isActive = v;
      api.isVisible = v;
      activeCb?.({ isActive: v });
      visCb?.({ isVisible: v });
    },
    moveToGroup: (g) => {
      api.group = { ...api.group, id: g };
      for (const cb of groupCbs) cb();
    },
  };
  return { api, handle };
}

const containerApi = { onDidMaximizedGroupChange: noop, exitMaximizedGroup: vi.fn() };

function tab(api: ReturnType<typeof makeApi>['api']) {
  const props = { api, containerApi, params: {} } as unknown as Parameters<typeof SharedTab>[0];
  return <SharedTab key={api.id} {...props} />;
}

/** 推进到延迟检查并等它经动态 import 取到投影根后执行完。 */
async function release(): Promise<void> {
  vi.advanceTimersByTime(SHARED_LAYOUT_RELEASE_DELAY_MS);
  await vi.dynamicImportSettled();
  await new Promise<void>((r) => queueMicrotask(r));
}

const shared = () => rootProjectionNode.current?.sharedNodes;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('关闭的 tab / 组释放 motion 共享布局条目', () => {
  it('唯一 tab 卸载 → 组强调条的条目在延迟后删除(延迟前仍在:motion 自身不删)', async () => {
    const { api } = makeApi('p-close', 'g-close', true);
    const r = render(<LazyMotion features={domMax}>{tab(api)}</LazyMotion>);
    const id = tabIndicatorLayoutId('g-close');
    expect(shared()?.has(id)).toBe(true);
    r.unmount();
    // 守护 motion 内部行为:卸载后条目仍在(若升级后 motion 自己删了,本修复可去掉)
    expect(shared()?.has(id)).toBe(true);
    await release();
    expect(shared()?.has(id)).toBe(false);
  });

  it('同组还有 tab 接过强调条 → 组强调条条目保留', async () => {
    const a = makeApi('p-a', 'g-keep', true);
    const b = makeApi('p-b', 'g-keep', false);
    const r = render(<LazyMotion features={domMax}>{[tab(a.api), tab(b.api)]}</LazyMotion>);
    // 关掉 a:b 成为活动 tab,同一次更新里挂上强调条
    act(() => {
      a.handle.setActive(false);
      b.handle.setActive(true);
    });
    r.rerender(<LazyMotion features={domMax}>{[tab(b.api)]}</LazyMotion>);
    await release();
    expect(shared()?.has(tabIndicatorLayoutId('g-keep'))).toBe(true);
  });

  it('挪到别组(同一 tab 组件不重挂载)→ 旧组条目延迟后删除、新组条目保留;之后关闭 → 新组条目也删除', async () => {
    const t = makeApi('p-move', 'g-src', true);
    const r = render(<LazyMotion features={domMax}>{tab(t.api)}</LazyMotion>);
    act(() => t.handle.moveToGroup('g-dst'));
    await release();
    expect(shared()?.has(tabIndicatorLayoutId('g-src'))).toBe(false);
    expect(shared()?.has(tabIndicatorLayoutId('g-dst'))).toBe(true);
    r.unmount();
    await release();
    expect(shared()?.has(tabIndicatorLayoutId('g-dst'))).toBe(false);
  });

  it('popout 子窗(另一个 realm 的元素):关掉组里一个 tab 后,别的 tab 仍挂着的强调条条目保留', async () => {
    const child = makeChildDocument();
    try {
      const a = makeApi('p-pa', 'g-pop', true);
      const b = makeApi('p-pb', 'g-pop', false);
      const r = render(<LazyMotion features={domMax}>{[tab(a.api), tab(b.api)]}</LazyMotion>, {
        container: child.host,
      });
      act(() => {
        a.handle.setActive(false);
        b.handle.setActive(true);
      });
      // 前提:强调条是子窗 realm 的元素(主窗 Element 认不出)
      const ind = child.host.querySelector('.bg-accent');
      expect(ind).not.toBeNull();
      expect(ind instanceof Element).toBe(false);
      r.rerender(<LazyMotion features={domMax}>{[tab(b.api)]}</LazyMotion>);
      await release();
      expect(shared()?.has(tabIndicatorLayoutId('g-pop'))).toBe(true);
      r.unmount();
    } finally {
      child.dispose();
    }
  });

  it('投影根经动态 import 的 motion-features 取,不把 motion 投影实现静态拉进 main-app', () => {
    const code = readFileSync(join(process.cwd(), 'src/shell/motion/shared-layout-release.ts'), 'utf8');
    expect(code).toContain("import('../motion-features')");
    expect(code).not.toMatch(/^import\s+(?!type\b)[^;]*from\s+'motion\/react'/m);
  });
});
