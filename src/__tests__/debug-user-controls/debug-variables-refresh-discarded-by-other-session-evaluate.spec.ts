// @vitest-environment jsdom
// BDD: debug-user-controls / 控制台求值后重取变量(refreshVariablesAfterEvaluate)只该被「同一会话」之后的求值取代:
// 会话 s1 求值 `x = 42` 后的重取在途时,用户在另一个会话 s2 的控制台求值 → 变量代际是全局的,s1 的重取写回被丢弃,
// 而 s2 的求值只重取 s2 → s1 变量页一直显示求值前的 x=1,直到下一停。VSCode updateViews 每次求值都按会话重取,s1 显示 x=42(边界审计第 225 轮)。
import { afterEach, expect, it, vi } from 'vitest';
import { deferred, flushMicrotasks } from '../_helpers/async';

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
          scopes: [{ name: 'Local', variables_reference: 44, expensive: false }],
        },
      })),
      getVariables: h.getVariables,
      control: vi.fn(),
      evaluate: h.evaluate,
    },
  },
}));

import { resetDebugStoreForTest, startDebugStoreSync, useDebugStore } from '../../stores/debug.store';

afterEach(() => {
  resetDebugStoreForTest();
  h.events = [];
  vi.clearAllMocks();
});

const page = (name: string, value: string) => ({
  ok: true,
  data: { variables: [{ name, value, variables_reference: 0 }] },
});
const valuesOf = (sessionId: string, ref: number) =>
  useDebugStore
    .getState()
    .sessions.get(sessionId)
    ?.variableRefs.get(ref)
    ?.map((variable) => `${variable.name}=${variable.value}`);

it('s1 求值后的重取在途时在 s2 求值:s1 最终显示求值之后的值', async () => {
  const values = new Map([
    ['s1', '1'],
    ['s2', '5'],
  ]);
  const s1Refetch = deferred<unknown>();
  let s1Calls = 0;
  h.getVariables.mockImplementation((input: { sessionId: string }) => {
    if (input.sessionId === 's1') {
      s1Calls += 1;
      if (s1Calls === 2) return s1Refetch.promise;
    }
    return Promise.resolve(page(input.sessionId === 's1' ? 'x' : 'y', values.get(input.sessionId)!));
  });
  h.evaluate.mockImplementation(async (input: { sessionId: string; expression: string }) => {
    if (input.sessionId === 's1') values.set('s1', '42');
    return { ok: true, data: { result: 'ok' } };
  });

  startDebugStoreSync();
  h.events[0]!({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
  h.events[0]!({ type: 'stopped', sessionId: 's2', stopSeq: 1, reason: 'breakpoint' });
  await flushMicrotasks(10);
  await useDebugStore.getState().loadVariables('s1', 44);
  await useDebugStore.getState().loadVariables('s2', 44);
  expect(valuesOf('s1', 44)).toEqual(['x=1']);

  const evaluating = useDebugStore.getState().evaluate('s1', 'x = 42');
  await flushMicrotasks(10);
  expect(s1Calls).toBe(2); // s1 的重取已发出(在途)
  await useDebugStore.getState().evaluate('s2', 'y');
  s1Refetch.resolve(page('x', '42')); // adapter 在 s1 求值之后答的
  await evaluating;
  await flushMicrotasks(10);

  expect(valuesOf('s1', 44)).toEqual(['x=42']);
});
