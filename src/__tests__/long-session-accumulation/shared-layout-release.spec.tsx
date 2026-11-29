// @vitest-environment jsdom
// BDD: long-session-accumulation 契约 2 —— 关闭的 tab / 组不在 motion 共享布局表(sharedNodes)留残留。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render } from '@testing-library/react';
import { domMax, LazyMotion, rootProjectionNode } from 'motion/react';
import { SharedTab } from '@/shell/motion/SharedTab';
import { SHARED_LAYOUT_RELEASE_DELAY_MS } from '@/shell/motion/shared-layout-release';
import { panelTitleLayoutId, tabIndicatorLayoutId } from '@/shell/motion/tokens';

interface TabApi {
  id: string;
  setActive: (v: boolean) => void;
}

const noop = () => ({ dispose: () => {} });

function makeApi(id: string, groupId: string, active: boolean) {
  let activeCb: ((e: { isActive: boolean }) => void) | null = null;
  let visCb: ((e: { isVisible: boolean }) => void) | null = null;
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
    onDidGroupChange: noop,
  };
  const handle: TabApi = {
    id,
    setActive: (v) => {
      api.isActive = v;
      api.isVisible = v;
      activeCb?.({ isActive: v });
      visCb?.({ isVisible: v });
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
  it('唯一 tab 卸载 → 标题与组强调条的条目在延迟后删除(延迟前仍在:motion 自身不删)', async () => {
    const { api } = makeApi('p-close', 'g-close', true);
    const r = render(<LazyMotion features={domMax}>{tab(api)}</LazyMotion>);
    const ids = [panelTitleLayoutId('p-close'), tabIndicatorLayoutId('g-close')];
    for (const id of ids) expect(shared()?.has(id), id).toBe(true);
    r.unmount();
    // 守护 motion 内部行为:卸载后条目仍在(若升级后 motion 自己删了,本修复可去掉)
    for (const id of ids) expect(shared()?.has(id), id).toBe(true);
    await release();
    for (const id of ids) expect(shared()?.has(id), id).toBe(false);
  });

  it('同组还有 tab 接过强调条 → 组强调条条目保留;关掉的 tab 的标题条目删除', async () => {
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
    expect(shared()?.has(panelTitleLayoutId('p-a'))).toBe(false);
  });

  it('拖到别组:新组里同一面板的 tab 接着显示标题 → 标题条目保留(跨组飞行仍有起点栈)', async () => {
    const src = makeApi('p-move', 'g-src', true);
    const r = render(<LazyMotion features={domMax}>{tab(src.api)}</LazyMotion>);
    const dst = makeApi('p-move', 'g-dst', true);
    // 同一面板 id 换组:旧 tab 卸载、新 tab 挂载(dockview 为目标组新建 tab 渲染器)
    r.rerender(
      <LazyMotion features={domMax}>
        <SharedTab key="moved" {...({ api: dst.api, containerApi, params: {} } as unknown as Parameters<typeof SharedTab>[0])} />
      </LazyMotion>,
    );
    await release();
    expect(shared()?.has(panelTitleLayoutId('p-move'))).toBe(true);
    expect(shared()?.has(tabIndicatorLayoutId('g-dst'))).toBe(true);
    expect(shared()?.has(tabIndicatorLayoutId('g-src'))).toBe(false);
  });

  it('投影根经动态 import 的 motion-features 取,不把 motion 投影实现静态拉进 main-app', () => {
    const code = readFileSync(join(process.cwd(), 'src/shell/motion/shared-layout-release.ts'), 'utf8');
    expect(code).toContain("import('../motion-features')");
    expect(code).not.toMatch(/^import\s+(?!type\b)[^;]*from\s+'motion\/react'/m);
  });
});
