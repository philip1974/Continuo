// @vitest-environment jsdom
// BDD: e2e 测试钩子在 App 的 effect(快捷键监听注册)之后才就绪(见 README.md)
import { describe, expect, it } from 'vitest';
import React, { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { renderWithMountedSignal } from '@/lib/render-with-mounted-signal';

function makeChild(log: string[]): React.FC {
  return function Child() {
    useEffect(() => {
      log.push('child-effect');
    }, []);
    return React.createElement('div');
  };
}

describe('renderWithMountedSignal', () => {
  it('子树 effect(如在 document 上注册 keydown 监听)全部跑完后才调 onMounted', () => {
    const log: string[] = [];
    const root = createRoot(document.createElement('div'));
    act(() => renderWithMountedSignal(root, React.createElement(makeChild(log)), () => log.push('mounted')));
    expect(log).toEqual(['child-effect', 'mounted']);
    act(() => root.unmount());
  });

  it('StrictMode 下 effect 重复执行也只调一次,且在子树 effect 之后', () => {
    const log: string[] = [];
    const root = createRoot(document.createElement('div'));
    act(() =>
      renderWithMountedSignal(
        root,
        React.createElement(React.StrictMode, null, React.createElement(makeChild(log))),
        () => log.push('mounted'),
      ),
    );
    expect(log.filter((e) => e === 'mounted')).toHaveLength(1);
    expect(log.indexOf('mounted')).toBeGreaterThan(log.indexOf('child-effect'));
    act(() => root.unmount());
  });

  it('首次挂载之前不调用', () => {
    let calls = 0;
    const root = createRoot(document.createElement('div'));
    act(() => {
      renderWithMountedSignal(root, React.createElement('div'), () => calls++);
      expect(calls).toBe(0);
    });
    expect(calls).toBe(1);
    act(() => root.unmount());
  });
});
