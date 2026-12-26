// @vitest-environment jsdom
// BDD: debug-user-controls / 控制台求值后重取变量(refreshVariablesAfterEvaluate)在途时,用户展开了另一个作用域:该作用域的变量已显示,
// 重取结果写回时把缓存整体换成「重取前就已加载的作用域 + 控制台结果树」,刚加载的作用域被丢掉 → 变量树消失、又变回「Load …」按钮。
// VSCode updateViews 只重新取已展开节点,不会把用户刚展开的作用域收回去(边界审计第 223 轮)。
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { deferred, flushMicrotasks, type Deferred } from '../_helpers/async';

const h = vi.hoisted(() => ({
  events: [] as Array<(event: unknown) => void>,
  evaluate: vi.fn(),
  getVariables: vi.fn(),
}));

vi.mock('../../lib/co-api', () => ({
  coApi: {
    debug: {
      onEvent: vi.fn((cb: (event: unknown) => void) => {
        h.events.push(cb);
        return () => undefined;
      }),
      subscribe: vi.fn(async () => ({ ok: true, data: { sessions: [], userBreakpoints: [] } })),
      getStack: vi.fn(async () => ({
        ok: true,
        data: {
          frames: [{ id: 7, name: 'f', source_path: '/repo/a.js', line: 2 }],
          scopes: [
            { name: 'Local', variables_reference: 44, expensive: false },
            { name: 'Global', variables_reference: 45, expensive: true },
          ],
        },
      })),
      getVariables: h.getVariables,
      control: vi.fn(),
      evaluate: h.evaluate,
    },
  },
}));
vi.mock('@/plugins/co-app', () => ({
  coApp: {
    editor: { openFile: vi.fn() },
    commands: { getAll: () => [], get: () => undefined, subscribe: () => () => undefined },
  },
}));

import { DebugPanel, resetDebugConsoleHistoryForTest, resetDebugPanelViewForTest } from '../../panels/Debug/DebugPanel';
import { resetDebugStoreForTest, startDebugStoreSync, useDebugStore } from '../../stores/debug.store';
import { setLocale } from '../../i18n';

afterEach(() => {
  cleanup();
  resetDebugConsoleHistoryForTest();
  resetDebugStoreForTest();
  resetDebugPanelViewForTest();
  h.events = [];
  vi.clearAllMocks();
});

it('求值后重取变量在途时加载的作用域:重取写回后仍显示其变量,不变回「Load」按钮', async () => {
  setLocale('en');
  const localPages: Array<Deferred<unknown>> = [];
  const globalPage = deferred<unknown>();
  h.getVariables.mockImplementation((input: { variablesReference: number }) => {
    if (input.variablesReference === 45) return globalPage.promise;
    const page = deferred<unknown>();
    localPages.push(page);
    return page.promise;
  });
  const evaluation = deferred<unknown>();
  h.evaluate.mockReturnValue(evaluation.promise);

  startDebugStoreSync();
  await act(async () => {
    h.events[0]!({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    await flushMicrotasks(5);
  });
  render(<DebugPanel />);
  fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
  // Local 自动加载
  await act(async () => {
    localPages[0]!.resolve({ ok: true, data: { variables: [{ name: 'x', value: '1', variables_reference: 0 }] } });
    await flushMicrotasks(5);
  });
  expect(screen.getByRole('treeitem', { name: 'x: 1' })).toBeTruthy();

  // 控制台求值(在途)
  fireEvent.click(screen.getByRole('tab', { name: 'Debug Console' }));
  const input = screen.getByRole('textbox', { name: 'Evaluate expression' });
  fireEvent.change(input, { target: { value: 'x = 42' } });
  await act(async () => {
    fireEvent.keyDown(input, { key: 'Enter' });
    await flushMicrotasks(5);
  });

  // 回到变量页,展开 Global(在途)
  fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Load Global' }));
    await flushMicrotasks(5);
  });

  // 求值返回 → 重取 Local(在途);Global 的应答先到
  await act(async () => {
    evaluation.resolve({ ok: true, data: { result: '42' } });
    await flushMicrotasks(10);
  });
  expect(localPages).toHaveLength(2);
  await act(async () => {
    globalPage.resolve({ ok: true, data: { variables: [{ name: 'g', value: '7', variables_reference: 0 }] } });
    await flushMicrotasks(10);
  });
  expect(screen.getByRole('treeitem', { name: 'g: 7' })).toBeTruthy();

  // 重取 Local 的应答到达
  await act(async () => {
    localPages[1]!.resolve({ ok: true, data: { variables: [{ name: 'x', value: '42', variables_reference: 0 }] } });
    await flushMicrotasks(10);
  });
  expect(screen.getByRole('treeitem', { name: 'x: 42' })).toBeTruthy();
  expect(useDebugStore.getState().sessions.get('s1')!.variableRefs.has(45)).toBe(true);
  expect(screen.getByRole('treeitem', { name: 'g: 7' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Load Global' })).toBeNull();
});
