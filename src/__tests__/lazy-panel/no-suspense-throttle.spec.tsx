// @vitest-environment jsdom
// BDD:懒加载面板 / 编辑引擎首次挂载不经 Suspense 挂起 —— 不吃 React 19 的 300ms 回退节流。见同目录 README。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Component, Suspense, createElement, useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { preloadableLazy } from '@/lib/lazy-panel';

afterEach(cleanup);

function Counter({ label }: { label: string }) {
  const [n, setN] = useState(0);
  return createElement('button', { type: 'button', onClick: () => setN(n + 1) }, `${label}:${n}`);
}

const withSuspense = (node: ReactNode) => createElement(Suspense, { fallback: 'suspended' }, node);

class Boundary extends Component<{ children?: ReactNode }, { error: string | null }> {
  override state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  override render() {
    return this.state.error === null ? this.props.children : createElement('p', { role: 'alert' }, this.state.error);
  }
}

describe('preloadableLazy:首次挂载不挂起', () => {
  it('已预取 → 首次渲染同步出内容', async () => {
    const { Component: C, preload } = preloadableLazy(() => Promise.resolve({ default: Counter }));
    await preload();
    render(withSuspense(createElement(C, { label: 'a' })));
    expect(screen.queryByText('suspended')).toBeNull();
    expect(screen.getByRole('button').textContent).toBe('a:0');
  });

  it('未预取 → 不触发 Suspense 回退(加载期间渲染空),加载完以普通更新换上;父组件重渲染不重挂', async () => {
    let resolve!: (m: { default: typeof Counter }) => void;
    const { Component: C } = preloadableLazy(() => new Promise<{ default: typeof Counter }>((r) => (resolve = r)));
    const { rerender } = render(withSuspense(createElement(C, { label: 'b' })));
    expect(screen.queryByText('suspended')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    await act(async () => resolve({ default: Counter }));
    expect(screen.queryByText('suspended')).toBeNull();
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByRole('button').textContent).toBe('b:1');
    rerender(withSuspense(createElement(C, { label: 'b' })));
    expect(screen.getByRole('button').textContent).toBe('b:1');
  });

  it('加载失败 → 抛给最近的错误边界;失败不缓存,重挂后重新加载成功', async () => {
    let calls = 0;
    const { Component: C } = preloadableLazy(() => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error('chunk failed')) : Promise.resolve({ default: Counter });
    });
    const view = (key: number) => createElement(Boundary, { key }, createElement(C, { label: 'c' }));
    const { rerender } = render(view(1));
    expect((await screen.findByRole('alert')).textContent).toBe('chunk failed');
    rerender(view(2));
    expect((await screen.findByRole('button')).textContent).toBe('c:0');
    expect(calls).toBe(2);
  });
});

// 防回归:渲染层懒加载一律经 preloadableLazy。直接用 React.lazy 的新面板 / 引擎首次渲染会挂起,
// 内容被 React 的回退节流推迟约 300ms(预取也救不了)。
describe('src 下不得直接用 React.lazy', () => {
  const root = join(__dirname, '../..');
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        if (name !== '__tests__' && name !== 'node_modules') walk(p);
      } else if (/\.(ts|tsx)$/.test(name) && !/\.(spec|test)\.tsx?$/.test(name)) {
        files.push(p);
      }
    }
  };
  walk(root);

  it('除 lib/lazy-panel.tsx 外,没有文件 import react 的 lazy 或调用 React.lazy', () => {
    const offenders = files
      .filter((p) => !p.endsWith(join('lib', 'lazy-panel.tsx')))
      .filter((p) => {
        const code = readFileSync(p, 'utf8');
        return (
          /import\s*\{[^}]*\blazy\b[^}]*\}\s*from\s*['"]react['"]/.test(code) ||
          /\bReact\.lazy\s*\(/.test(code) ||
          /\bReactNS\.lazy\s*\(/.test(code)
        );
      })
      .map((p) => relative(root, p));
    expect(files.length).toBeGreaterThan(100); // 自检:确实扫到了源码
    expect(offenders).toEqual([]);
  });

  it('lib/lazy-panel.tsx 本身也不用 React.lazy(未加载时不经 Suspense)', () => {
    const code = readFileSync(join(root, 'lib/lazy-panel.tsx'), 'utf8');
    expect(code).not.toMatch(/import\s*\{[^}]*\blazy\b[^}]*\}\s*from\s*['"]react['"]/);
  });
});
