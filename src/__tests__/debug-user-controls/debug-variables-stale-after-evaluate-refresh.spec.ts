// @vitest-environment jsdom
// BDD: debug-user-controls / 控制台求值后重取变量(refreshVariablesAfterEvaluate)不得把求值之前取的变量值留在变量页:
// 1) 求值发起前已在途的作用域加载(请求在求值之前到达 adapter,答的是求值前的值),在重取在途时到达 → bc1f83577 把它当「重取期间才加载、不过时」照留;
// 2) 同一请求在重取写回之后才到达 → 直接写入缓存,之后不再重取;
// 3) 两次求值重叠,先发起的那次重取晚到 → 用第一次求值后的值覆盖第二次求值后的值。
// VSCode updateViews 重新取已展开节点,最终显示最后一次求值之后的值(边界审计第 224 轮)。
import { afterEach, expect, it, vi } from 'vitest';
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
const valuesOf = (ref: number) =>
  useDebugStore
    .getState()
    .sessions.get('s1')
    ?.variableRefs.get(ref)
    ?.map((variable) => `${variable.name}=${variable.value}`);

async function stopAndLoadLocal(): Promise<void> {
  startDebugStoreSync();
  h.events[0]!({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
  await flushMicrotasks(10);
  await useDebugStore.getState().loadVariables('s1', 44);
}

it('求值前已在途的作用域加载,在重取在途时到达:重取写回后显示求值之后的值', async () => {
  let globalValue = '7';
  const firstGlobal = deferred<unknown>();
  const localRefetch = deferred<unknown>();
  let localCalls = 0;
  h.getVariables.mockImplementation((input: { variablesReference: number }) => {
    if (input.variablesReference === 45) {
      if (h.getVariables.mock.calls.filter(([c]) => c.variablesReference === 45).length === 1) return firstGlobal.promise;
      return Promise.resolve(page('g', globalValue));
    }
    localCalls += 1;
    return localCalls === 1 ? Promise.resolve(page('x', '1')) : localRefetch.promise;
  });
  const evaluation = deferred<unknown>();
  h.evaluate.mockImplementation(() => {
    globalValue = '8'; // adapter 依序处理:Global 的请求先到,答求值前的 g=7
    return evaluation.promise;
  });
  await stopAndLoadLocal();

  void useDebugStore.getState().loadVariables('s1', 45); // 展开 Global(在途)
  const evaluating = useDebugStore.getState().evaluate('s1', 'g = 8');
  evaluation.resolve({ ok: true, data: { result: '8' } });
  await flushMicrotasks(10); // 重取 Local 在途
  firstGlobal.resolve(page('g', '7'));
  await flushMicrotasks(10);
  localRefetch.resolve(page('x', '1'));
  await evaluating;
  await flushMicrotasks(10);

  expect(valuesOf(45)).toEqual(['g=8']);
});

it('求值前已在途的作用域加载,在重取写回之后到达:最终显示求值之后的值', async () => {
  let globalValue = '7';
  const firstGlobal = deferred<unknown>();
  let localCalls = 0;
  h.getVariables.mockImplementation((input: { variablesReference: number }) => {
    if (input.variablesReference === 45) {
      if (h.getVariables.mock.calls.filter(([c]) => c.variablesReference === 45).length === 1) return firstGlobal.promise;
      return Promise.resolve(page('g', globalValue));
    }
    localCalls += 1;
    return Promise.resolve(page('x', '1'));
  });
  h.evaluate.mockImplementation(async () => {
    globalValue = '8';
    return { ok: true, data: { result: '8' } };
  });
  await stopAndLoadLocal();

  void useDebugStore.getState().loadVariables('s1', 45);
  await useDebugStore.getState().evaluate('s1', 'g = 8');
  firstGlobal.resolve(page('g', '7'));
  await flushMicrotasks(20);

  expect(localCalls).toBe(2);
  expect(valuesOf(45)).toEqual(['g=8']);
});

it('两次求值重叠,先发起的重取晚到:最终显示第二次求值之后的值', async () => {
  const refetches: Array<Deferred<unknown>> = [];
  let localCalls = 0;
  h.getVariables.mockImplementation(() => {
    localCalls += 1;
    if (localCalls === 1) return Promise.resolve(page('x', '0'));
    const d = deferred<unknown>();
    refetches.push(d);
    return d.promise;
  });
  h.evaluate.mockImplementation(async () => ({ ok: true, data: { result: 'ok' } }));
  await stopAndLoadLocal();

  const first = useDebugStore.getState().evaluate('s1', 'x = 1');
  await flushMicrotasks(10);
  const second = useDebugStore.getState().evaluate('s1', 'x = 2');
  await flushMicrotasks(10);
  expect(refetches).toHaveLength(2);
  refetches[1]!.resolve(page('x', '2'));
  await second;
  refetches[0]!.resolve(page('x', '1')); // 第一次求值后取的(adapter 依序处理,答 x=1)
  await first;
  await flushMicrotasks(10);

  expect(valuesOf(44)).toEqual(['x=2']);
});
