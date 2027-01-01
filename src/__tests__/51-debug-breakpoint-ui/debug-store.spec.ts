import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  capGroupsNewestFirst,
  DEBUG_VIEW_SNAPSHOT_BREAKPOINTS_MAX,
  type DebugBreakpoint,
  type DebugViewEvent,
} from '../../../electron/shared/debug-view-channels';

const debugApi = vi.hoisted(() => ({
  events: [] as Array<(event: DebugViewEvent) => void>,
  onEvent: vi.fn((cb: (event: DebugViewEvent) => void) => {
    debugApi.events.push(cb);
    return () => {
      debugApi.events = debugApi.events.filter((item) => item !== cb);
    };
  }),
  subscribe: vi.fn(async () => ({ ok: true as const, data: { sessions: [] } })),
  getStack: vi.fn(async () => ({
    ok: true as const,
    data: {
      frames: [
        {
          id: 7,
          name: 'main',
          source_path: '/repo/a.ts',
          line: 14,
          column: 1,
        },
      ],
      // 首帧的作用域随栈帧一次返回(面板不能切帧,首帧 id 是 main 自己刚取到的,不必再绕 renderer 一趟)。
      scopes: [{ name: 'Local', variables_reference: 44, expensive: false }],
    },
  })),
  getVariables: vi.fn(async () => ({
    ok: true as const,
    data: {
      variables: [{ name: 'sum', value: '21', variables_reference: 0 }],
      truncated: false,
    },
  })),
}));

vi.mock('../../lib/co-api', () => ({
  coApi: { debug: debugApi },
}));

import {
  resetDebugStoreForTest,
  startDebugStoreSync,
  useDebugStore,
} from '../../stores/debug.store';
import { flushMicrotasks } from '../_helpers/async';

afterEach(() => {
  resetDebugStoreForTest();
  debugApi.events = [];
  vi.clearAllMocks();
});

describe('topic51 Op4 · debug.store renderer shadow', () => {
  it('subscribes to debug events and mirrors breakpoint changes', async () => {
    startDebugStoreSync();

    debugApi.events[0]!({
      type: 'breakpoints-changed',
      sessionId: 's1',
      file: '/repo/a.ts',
      breakpoints: [{ file: '/repo/a.ts', line: 14, verified: true }],
    });

    const session = useDebugStore.getState().sessions.get('s1');
    expect(debugApi.onEvent).toHaveBeenCalledTimes(1);
    expect(session?.breakpoints).toEqual([
      { file: '/repo/a.ts', line: 14, verified: true },
    ]);
  });

  // 面板会话标题用会话名(main 随 breakpoints-changed / stopped 事件与快照发 label),不显示内部 id。
  it('事件的 label 记为会话名;后续不带 label 的事件不清掉它;非字符串 label 忽略', () => {
    startDebugStoreSync();
    const emit = debugApi.events[0]!;
    emit({ type: 'breakpoints-changed', sessionId: 's1', label: 'prog.js', file: '/a.ts', breakpoints: [] });
    expect(useDebugStore.getState().sessions.get('s1')?.label).toBe('prog.js');
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'step' });
    expect(useDebugStore.getState().sessions.get('s1')?.label).toBe('prog.js');
    emit({ type: 'stopped', sessionId: 's2', label: 42, stopSeq: 1, reason: 'step' } as unknown as DebugViewEvent);
    expect(useDebugStore.getState().sessions.get('s2')).toBeDefined();
    expect(useDebugStore.getState().sessions.get('s2')).not.toHaveProperty('label');
  });

  // 启动入口与 DebugPanel(StrictMode 双挂载)都会调用:重复调用不重复订阅。
  it('startDebugStoreSync 幂等:多次调用只订阅一次', () => {
    startDebugStoreSync();
    startDebugStoreSync();
    expect(debugApi.onEvent).toHaveBeenCalledTimes(1);
    expect(debugApi.subscribe).toHaveBeenCalledTimes(1);
  });

  // main 每次推该 source 的完整集合(adapter 校正后的行号):renderer 整组替换该 file 的记录、其它文件保留。
  // 按 file+校正后行号增量合并时,同一逻辑断点第二次被校正到不同行会留下旧红点。
  it('breakpoints-changed 按 source 整组替换:其它文件保留,重新校正的行不留旧红点', () => {
    startDebugStoreSync();
    const emit = debugApi.events[0]!;
    emit({
      type: 'breakpoints-changed',
      sessionId: 's1',
      file: '/repo/a.ts',
      breakpoints: [{ file: '/repo/a.ts', line: 4, verified: true }],
    });
    emit({
      type: 'breakpoints-changed',
      sessionId: 's1',
      file: '/repo/b.ts',
      breakpoints: [{ file: '/repo/b.ts', line: 3, verified: true }],
    });
    // 同一逻辑断点(请求第 3 行)这次被校正到第 5 行,并新增第 7 行。
    emit({
      type: 'breakpoints-changed',
      sessionId: 's1',
      file: '/repo/a.ts',
      breakpoints: [
        { file: '/repo/a.ts', line: 5, verified: true },
        { file: '/repo/a.ts', line: 7, verified: false },
      ],
    });

    expect(useDebugStore.getState().sessions.get('s1')?.breakpoints).toEqual([
      { file: '/repo/b.ts', line: 3, verified: true },
      { file: '/repo/a.ts', line: 5, verified: true },
      { file: '/repo/a.ts', line: 7, verified: false },
    ]);
    // 组以符号链接拼写登记时 main 带上真实路径(realFile):原样保留(编辑器据此在真实路径 tab 上显示);非字符串忽略
    emit({
      type: 'breakpoints-changed',
      sessionId: 's1',
      file: '/repo/link.ts',
      breakpoints: [
        { file: '/repo/link.ts', realFile: '/repo/real.ts', line: 2, verified: true },
        { file: '/repo/link.ts', realFile: 9, line: 3, verified: true } as unknown as DebugBreakpoint,
      ],
    });
    expect(useDebugStore.getState().sessions.get('s1')?.breakpoints.slice(-2)).toEqual([
      { file: '/repo/link.ts', realFile: '/repo/real.ts', line: 2, verified: true },
      { file: '/repo/link.ts', line: 3, verified: true },
    ]);
  });

  it('on stopped pulls stack/scopes and makes the most recent stopped session active', async () => {
    startDebugStoreSync();

    debugApi.events[0]!({
      type: 'stopped',
      sessionId: 's1',
      stopSeq: 1,
      reason: 'breakpoint',
    });
    await flushMicrotasks(2);

    const state = useDebugStore.getState();
    const session = state.sessions.get('s1');
    expect(state.activeSessionId).toBe('s1');
    expect(session?.stopped).toMatchObject({
      file: '/repo/a.ts',
      line: 14,
      reason: 'breakpoint',
    });
    expect(session?.frames[0]?.name).toBe('main');
    expect(session?.scopes[0]?.name).toBe('Local');
  });

  // 第 349 轮 B 组:标签帧提示须随帧保留到面板(此前 asFrame 丢掉,面板把 js-debug 的 `await` 分隔帧画成普通帧)。
  it('栈帧保留规范取值的 presentation_hint;非规范值 / 非字符串丢弃', async () => {
    debugApi.getStack.mockImplementationOnce(async () => ({
      ok: true as const,
      data: {
        frames: [
          { id: 1, name: 'inner', source_path: '/repo/a.ts', line: 4, column: 1 },
          { id: 2, name: 'await', line: 0, column: 0, presentation_hint: 'label' },
          { id: 3, name: 'outer', source_path: '/repo/a.ts', line: 8, presentation_hint: 'subtle' },
          { id: 4, name: 'x', line: 0, presentation_hint: 'separator' },
          { id: 5, name: 'y', line: 0, presentation_hint: 2 },
        ],
        scopes: [],
      },
    }) as never);
    startDebugStoreSync();
    debugApi.events[0]!({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    await flushMicrotasks(2);

    const frames = useDebugStore.getState().sessions.get('s1')?.frames ?? [];
    expect(frames.map((frame) => frame.presentation_hint)).toEqual([undefined, 'label', 'subtle', undefined, undefined]);
    expect(frames[1]).toEqual({ id: 2, name: 'await', line: 0, presentation_hint: 'label' });
    expect(frames[3]).not.toHaveProperty('presentation_hint');
  });

  // 边界审计第 102 轮:首帧是 node 内部帧 → 停靠位置取第一个有可用源码的帧(此前取首帧:编辑器不定位、会话头显示内部路径)
  it('首帧没有可用源码 → stopped 位置取第一个带绝对路径源码的帧', async () => {
    debugApi.getStack.mockImplementationOnce(async () => ({
      ok: true as const,
      data: {
        frames: [
          { id: 1, name: 'processTicks', source_path: '<node_internals>/internal/process/task_queues', line: 3 },
          { id: 2, name: 'handler', source_path: '/repo/a.ts', line: 21 },
        ],
        scopes: [],
      },
    }) as never);
    startDebugStoreSync();
    debugApi.events[0]!({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'pause' });
    await flushMicrotasks(2);
    expect(useDebugStore.getState().sessions.get('s1')?.stopped).toMatchObject({ file: '/repo/a.ts', line: 21 });
  });

  it('continued clears stopped state and invalidates variable cache', async () => {
    startDebugStoreSync();
    const emit = debugApi.events[0]!;
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    await flushMicrotasks(2);
    await useDebugStore.getState().loadVariables('s1', 44);
    expect(debugApi.getVariables).toHaveBeenCalledTimes(1);

    emit({ type: 'continued', sessionId: 's1' });
    await useDebugStore.getState().loadVariables('s1', 44);

    const session = useDebugStore.getState().sessions.get('s1');
    expect(session?.stopped).toBeUndefined();
    expect(session?.frames).toEqual([]);
    expect(debugApi.getVariables).toHaveBeenCalledTimes(2);
  });

  // 连续 step(stopped → continued → stopped)时,上一停在途的请求晚到,不能写进新一停。
  it('上一停迟到的 stack 不覆盖新一停的栈帧与停靠行', async () => {
    startDebugStoreSync();
    const emit = debugApi.events[0]!;
    const frame = (line: number) => ({
      ok: true as const,
      data: {
        frames: [{ id: line, name: `at-${line}`, source_path: '/repo/a.ts', line, column: 1 }],
        scopes: [],
      },
    });
    let releaseOld: (() => void) | null = null;
    debugApi.getStack.mockImplementationOnce(
      () => new Promise((r) => { releaseOld = () => r(frame(14)); }),
    );
    debugApi.getStack.mockImplementationOnce(async () => frame(99));

    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'step' });
    emit({ type: 'continued', sessionId: 's1' });
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 2, reason: 'step' });
    await flushMicrotasks(2);
    await flushMicrotasks(2);
    expect(useDebugStore.getState().sessions.get('s1')?.stopped?.line).toBe(99);

    releaseOld!();
    await flushMicrotasks(2);
    await flushMicrotasks(2);
    const session = useDebugStore.getState().sessions.get('s1');
    expect(session?.stopped?.line).toBe(99);
    expect(session?.frames[0]?.name).toBe('at-99');
  });

  it('上一停迟到的 variables 不写到新一停同号 reference 下', async () => {
    startDebugStoreSync();
    const emit = debugApi.events[0]!;
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'step' });
    await flushMicrotasks(2);

    let releaseOld: (() => void) | null = null;
    debugApi.getVariables.mockImplementationOnce(
      () =>
        new Promise((r) => {
          releaseOld = () =>
            r({
              ok: true as const,
              data: { variables: [{ name: 'old', value: '1', variables_reference: 0 }], truncated: false },
            });
        }),
    );
    const pending = useDebugStore.getState().loadVariables('s1', 44);

    emit({ type: 'continued', sessionId: 's1' });
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 2, reason: 'step' });
    await flushMicrotasks(2);
    releaseOld!();
    await pending;

    expect(useDebugStore.getState().sessions.get('s1')?.variableRefs.get(44)).toBeUndefined();
  });

  it('terminated removes the session shadow and falls back to another stopped session', async () => {
    startDebugStoreSync();
    const emit = debugApi.events[0]!;

    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    emit({ type: 'stopped', sessionId: 's2', stopSeq: 1, reason: 'breakpoint' });
    await flushMicrotasks(2);
    expect(useDebugStore.getState().activeSessionId).toBe('s2');

    emit({ type: 'terminated', sessionId: 's2' });

    const state = useDebugStore.getState();
    expect(state.sessions.has('s2')).toBe(false);
    expect(state.activeSessionId).toBe('s1');
  });

  // main 在 debuggee 自然结束时直接发 terminated(停住时被 kill 不一定先有 continued),teardown 时还会再发一次。
  it('停住时自然结束:terminated(无 continued)清掉停点与断点;teardown 再发的 terminated 幂等', async () => {
    startDebugStoreSync();
    const emit = debugApi.events[0]!;
    emit({
      type: 'breakpoints-changed',
      sessionId: 's1',
      file: '/repo/a.ts',
      breakpoints: [{ file: '/repo/a.ts', line: 14, verified: true }],
    });
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    await flushMicrotasks(2);
    expect(useDebugStore.getState().activeSessionId).toBe('s1');

    emit({ type: 'terminated', sessionId: 's1' });
    expect(useDebugStore.getState().sessions.has('s1')).toBe(false);
    expect(useDebugStore.getState().activeSessionId).toBeNull();

    const before = useDebugStore.getState();
    emit({ type: 'terminated', sessionId: 's1' });
    await flushMicrotasks(2);
    expect(useDebugStore.getState()).toBe(before);
  });

  it('reuses variables within the same paused epoch and refetches after a new stop', async () => {
    startDebugStoreSync();
    const emit = debugApi.events[0]!;
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    await flushMicrotasks(2);

    await useDebugStore.getState().loadVariables('s1', 44);
    await useDebugStore.getState().loadVariables('s1', 44);
    expect(debugApi.getVariables).toHaveBeenCalledTimes(1);

    emit({ type: 'stopped', sessionId: 's1', stopSeq: 2, reason: 'step' });
    await flushMicrotasks(2);
    await useDebugStore.getState().loadVariables('s1', 44);

    expect(debugApi.getVariables).toHaveBeenCalledTimes(2);
  });

  // 终审:renderer 重载(Cmd+R)后 store 为空,main 只推增量事件 → 用 subscribe 快照恢复停点与断点。
  describe('subscribe 快照 hydrate(renderer 重载后恢复)', () => {
    const snapshot = {
      sessions: [
        {
          session_id: 's1',
          label: 'app',
          state: 'stopped',
          owner_window_id: 1,
          stopped_reason: 'breakpoint',
          stop: { stopSeq: 3, reason: 'breakpoint' },
          breakpointsBySource: [
            { file: '/repo/a.ts', breakpoints: [{ file: '/repo/a.ts', line: 14, verified: true }] },
            { file: '/repo/b.ts', breakpoints: [{ file: '/repo/b.ts', line: 2, verified: false, message: 'pending' }] },
          ],
        },
        {
          session_id: 's2',
          state: 'running',
          owner_window_id: 1,
          breakpointsBySource: [],
        },
      ],
    };

    it('快照里的停点、断点进 store,并拉取该停点的栈帧 / 作用域', async () => {
      debugApi.subscribe.mockResolvedValueOnce({ ok: true, data: snapshot } as never);
      startDebugStoreSync();

      await vi.waitFor(() =>
        expect(useDebugStore.getState().sessions.get('s1')?.frames).toHaveLength(1),
      );
      const state = useDebugStore.getState();
      const s1 = state.sessions.get('s1');
      expect(s1?.breakpoints).toEqual([
        { file: '/repo/a.ts', line: 14, verified: true },
        { file: '/repo/b.ts', line: 2, verified: false, message: 'pending' },
      ]);
      expect(s1?.stopped).toMatchObject({ reason: 'breakpoint', stopSeq: 3, file: '/repo/a.ts', line: 14 });
      expect(s1?.scopes).toEqual([{ name: 'Local', variables_reference: 44, expensive: false }]);
      expect(state.activeSessionId).toBe('s1');
      expect(s1?.label).toBe('app');
      expect(state.sessions.get('s2')?.stopped).toBeUndefined();
      expect(state.sessions.get('s2')).not.toHaveProperty('label');
      expect(debugApi.getStack).toHaveBeenCalledWith({ sessionId: 's1' });

      // 之后的事件照常增量。
      debugApi.events[0]!({ type: 'continued', sessionId: 's1' });
      expect(useDebugStore.getState().sessions.get('s1')?.stopped).toBeUndefined();
    });

    it('快照到达前已收到的事件更新:不被快照覆盖,也不复活已结束的会话', async () => {
      let resolveSubscribe!: (value: unknown) => void;
      debugApi.subscribe.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveSubscribe = resolve;
        }) as never,
      );
      startDebugStoreSync();
      const emit = debugApi.events[0]!;
      // 快照计算之后、送达之前:a.ts 断点被改、s1 已继续、s2 已结束。
      emit({
        type: 'breakpoints-changed',
        sessionId: 's1',
        file: '/repo/a.ts',
        breakpoints: [{ file: '/repo/a.ts', line: 20, verified: true }],
      });
      emit({ type: 'continued', sessionId: 's1' });
      emit({ type: 'terminated', sessionId: 's2' });
      resolveSubscribe({ ok: true, data: snapshot });
      await flushMicrotasks(2);
      await flushMicrotasks(2);

      const state = useDebugStore.getState();
      // 快照里本端没收到过事件的文件(b.ts,更早发出)排在前,刚收到事件的 a.ts 在后 —— 与 main 快照顺序一致
      //(从未发过事件 / 更早发过的在前,最新的在后),超上限时据此最新优先截断。
      expect(state.sessions.get('s1')?.breakpoints).toEqual([
        { file: '/repo/b.ts', line: 2, verified: false, message: 'pending' },
        { file: '/repo/a.ts', line: 20, verified: true },
      ]);
      expect(state.sessions.get('s1')?.stopped).toBeUndefined();
      expect(state.sessions.has('s2')).toBe(false);
      expect(debugApi.getStack).not.toHaveBeenCalled();
    });

    it('快照形态校验:畸形条目丢弃,断点数按上限截断', async () => {
      const many = Array.from({ length: DEBUG_VIEW_SNAPSHOT_BREAKPOINTS_MAX + 10 }, (_, i) => ({
        file: '/repo/a.ts',
        line: i + 1,
        verified: true,
      }));
      debugApi.subscribe.mockResolvedValueOnce({
        ok: true,
        data: {
          sessions: [
            null,
            { session_id: 42 },
            {
              session_id: 's3',
              state: 'running',
              owner_window_id: 1,
              stop: { stopSeq: 'x', reason: 'breakpoint' },
              breakpointsBySource: [
                { file: '/repo/a.ts', breakpoints: [...many, { file: '/repo/a.ts', line: 'bad' }] },
                { file: 7, breakpoints: [] },
              ],
            },
          ],
        },
      } as never);
      startDebugStoreSync();
      await flushMicrotasks(2);
      await flushMicrotasks(2);

      const state = useDebugStore.getState();
      expect([...state.sessions.keys()]).toEqual(['s3']);
      expect(state.sessions.get('s3')?.stopped).toBeUndefined();
      expect(state.sessions.get('s3')?.breakpoints).toHaveLength(DEBUG_VIEW_SNAPSHOT_BREAKPOINTS_MAX);
    });
  });
});

// 边界(E168-E175 push ingress 守卫族):debug 事件与 subscribe 快照同形,快照逐字段校验并截断,事件此前直接
// 进 store。畸形事件 drop + warn,不抛、不污染 store;断点数按同一上限截断。
describe('debug 事件入口校验', () => {
  const emit = (event: unknown) => debugApi.events[0]!(event as DebugViewEvent);

  it('畸形事件(null / 缺字段 / 类型不对)→ drop,不抛,store 不变', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    startDebugStoreSync();
    expect(() => emit(null)).not.toThrow();
    emit({ type: 'breakpoints-changed', sessionId: 's1', file: '/a.ts', breakpoints: 'x' });
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 'one', reason: 'step' });
    emit({ type: 'continued' });
    emit({ type: 'unknown', sessionId: 's1' });
    expect(useDebugStore.getState().sessions.size).toBe(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('breakpoints-changed:逐个校验断点(丢弃畸形项)并按上限截断', () => {
    startDebugStoreSync();
    const many = Array.from({ length: DEBUG_VIEW_SNAPSHOT_BREAKPOINTS_MAX + 5 }, (_, i) => ({
      file: '/a.ts',
      line: i + 1,
      verified: true,
    }));
    emit({
      type: 'breakpoints-changed',
      sessionId: 's1',
      file: '/a.ts',
      breakpoints: [{ file: '/a.ts', line: 'bad', verified: true }, ...many],
    });
    const bps = useDebugStore.getState().sessions.get('s1')?.breakpoints ?? [];
    expect(bps).toHaveLength(DEBUG_VIEW_SNAPSHOT_BREAKPOINTS_MAX);
    expect(bps.every((bp) => typeof bp.line === 'number')).toBe(true);
  });
});

describe('debug 事件入口校验 — 字段与会话级上限', () => {
  const emit = (event: unknown) => debugApi.events[0]!(event as DebugViewEvent);

  it('断点的 column 字段保留(main breakpointSnapshot 会带)', () => {
    startDebugStoreSync();
    emit({
      type: 'breakpoints-changed',
      sessionId: 's1',
      file: '/a.ts',
      breakpoints: [{ file: '/a.ts', line: 3, column: 5, verified: true }],
    });
    expect(useDebugStore.getState().sessions.get('s1')?.breakpoints).toEqual([
      { file: '/a.ts', line: 3, column: 5, verified: true },
    ]);
  });

  it('跨文件累计的断点总数按会话上限截断(同 subscribe 快照口径)', () => {
    startDebugStoreSync();
    const half = Math.ceil(DEBUG_VIEW_SNAPSHOT_BREAKPOINTS_MAX / 2) + 10;
    for (const file of ['/a.ts', '/b.ts']) {
      emit({
        type: 'breakpoints-changed',
        sessionId: 's1',
        file,
        breakpoints: Array.from({ length: half }, (_, i) => ({ file, line: i + 1, verified: true })),
      });
    }
    expect(useDebugStore.getState().sessions.get('s1')?.breakpoints.length).toBe(
      DEBUG_VIEW_SNAPSHOT_BREAKPOINTS_MAX,
    );
  });
});

describe('会话断点超限时最新优先', () => {
  const emit = (event: unknown) => debugApi.events[0]!(event as DebugViewEvent);
  it('已满上限后新文件的断点完整保留,截掉的是其它文件的旧记录', () => {
    startDebugStoreSync();
    emit({
      type: 'breakpoints-changed',
      sessionId: 's1',
      file: '/old.ts',
      breakpoints: Array.from({ length: DEBUG_VIEW_SNAPSHOT_BREAKPOINTS_MAX }, (_, i) => ({
        file: '/old.ts',
        line: i + 1,
        verified: true,
      })),
    });
    emit({
      type: 'breakpoints-changed',
      sessionId: 's1',
      file: '/new.ts',
      breakpoints: [{ file: '/new.ts', line: 7, verified: true }],
    });
    const bps = useDebugStore.getState().sessions.get('s1')?.breakpoints ?? [];
    expect(bps).toHaveLength(DEBUG_VIEW_SNAPSHOT_BREAKPOINTS_MAX);
    expect(bps.some((bp) => bp.file === '/new.ts' && bp.line === 7)).toBe(true);
  });
});

// 会话断点总数上限按「最新优先」截断,main(viewSnapshot)与 renderer(事件 / 快照 / 合并)共用 capGroupsNewestFirst:
// 文件按最后一次发事件先后排列,预算从最后一组往前分配,组内保留前段。此前 renderer 事件路径留下的是最早的文件,
// 与 main 快照相反 → 重载前后看到的断点不同。
describe('断点上限:最新优先(main / renderer 同一规则)', () => {
  const bps = (file: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({ file, line: i + 1, verified: true }));
  const countByFile = (list: readonly { file: string }[]) => {
    const out: Record<string, number> = {};
    for (const bp of list) out[bp.file] = (out[bp.file] ?? 0) + 1;
    return out;
  };

  it('capGroupsNewestFirst:预算从末组往前分配,组内取前段,整组被截掉的不返回,顺序不变', () => {
    expect(capGroupsNewestFirst([[1, 2, 3], [4, 5], [6]], 4)).toEqual([[1], [4, 5], [6]]);
    expect(capGroupsNewestFirst([[1, 2], [3, 4]], 2)).toEqual([[3, 4]]);
    expect(capGroupsNewestFirst([[1], [2]], 10)).toEqual([[1], [2]]);
  });

  it('事件累计超上限:保留最近发过事件的文件(A600 → B600 → C300 ⇒ A100 / B600 / C300)', () => {
    startDebugStoreSync();
    const emit = debugApi.events[0]!;
    for (const [file, n] of [['/a.ts', 600], ['/b.ts', 600], ['/c.ts', 300]] as const) {
      emit({ type: 'breakpoints-changed', sessionId: 's1', file, breakpoints: bps(file, n) });
    }
    const list = useDebugStore.getState().sessions.get('s1')!.breakpoints;
    expect(list).toHaveLength(DEBUG_VIEW_SNAPSHOT_BREAKPOINTS_MAX);
    expect(countByFile(list)).toEqual({ '/a.ts': 100, '/b.ts': 600, '/c.ts': 300 });
  });

  it('快照到达前已收到事件:合并后同样按上限最新优先截断(不超上限)', async () => {
    let resolveSubscribe!: (value: unknown) => void;
    debugApi.subscribe.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSubscribe = resolve;
      }) as never,
    );
    startDebugStoreSync();
    debugApi.events[0]!({ type: 'breakpoints-changed', sessionId: 's1', file: '/c.ts', breakpoints: bps('/c.ts', 300) });
    resolveSubscribe({
      ok: true,
      data: {
        sessions: [
          {
            session_id: 's1',
            breakpointsBySource: [
              { file: '/a.ts', breakpoints: bps('/a.ts', 600) },
              { file: '/b.ts', breakpoints: bps('/b.ts', 400) },
            ],
          },
        ],
      },
    });
    await flushMicrotasks(2);
    await flushMicrotasks(2);
    const list = useDebugStore.getState().sessions.get('s1')!.breakpoints;
    expect(list).toHaveLength(DEBUG_VIEW_SNAPSHOT_BREAKPOINTS_MAX);
    expect(countByFile(list)).toEqual({ '/a.ts': 300, '/b.ts': 400, '/c.ts': 300 });
  });
});

// activeSessionId 始终是「最近停下的会话」(updateActiveSession 的派生)。快照里带来的已停会话实际停得比订阅之后
// 收到 stopped 事件的会话早 → 排在其前。此前快照会话被赋更大的序号(active 靠「已有则保留」才没变),排序依据与
// active 不一致。
describe('activeSessionId:快照会话排在事件会话之前', () => {
  it('快照到达前 A 已停(事件),快照带来已停 B → active 仍是 A;A continue 后才轮到 B', async () => {
    let resolveSubscribe!: (value: unknown) => void;
    debugApi.subscribe.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSubscribe = resolve;
      }) as never,
    );
    startDebugStoreSync();
    const emit = debugApi.events[0]!;
    emit({ type: 'stopped', sessionId: 'a', stopSeq: 1, reason: 'breakpoint' });
    resolveSubscribe({
      ok: true,
      data: { sessions: [{ session_id: 'b', stop: { stopSeq: 4, reason: 'breakpoint' }, breakpointsBySource: [] }] },
    });
    await flushMicrotasks(2);
    await flushMicrotasks(2);
    const state = useDebugStore.getState();
    expect(state.activeSessionId).toBe('a');
    expect(state.sessions.get('a')!.lastStoppedOrder).toBeGreaterThan(state.sessions.get('b')!.lastStoppedOrder);

    emit({ type: 'continued', sessionId: 'a' });
    expect(useDebugStore.getState().activeSessionId).toBe('b');
  });
});


// 面板变量分页:main 每页最多 DEBUG_VARIABLE_COUNT_DEFAULT 条,满页回 truncated + next_start(同 MCP debug.variables)。
// store 记下每个 reference 的 next_start,loadMoreVariables 从那里取下一页并追加进同一 reference 的缓存。
describe('变量分页(加载更多)', () => {
  const page = (names: readonly string[], nextStart?: number) => ({
    ok: true as const,
    data: {
      variables: names.map((name) => ({ name, value: name, variables_reference: 0 })),
      truncated: nextStart !== undefined,
      ...(nextStart !== undefined ? { next_start: nextStart } : {}),
    },
  });

  async function stopped(stopSeq = 1): Promise<(event: DebugViewEvent) => void> {
    startDebugStoreSync();
    const emit = debugApi.events[0]!;
    emit({ type: 'stopped', sessionId: 's1', stopSeq, reason: 'breakpoint' });
    await flushMicrotasks(2);
    return emit;
  }

  it('满页 → 记下 next_start;loadMoreVariables 带 start 取下一页并追加,末页后不再有下一页', async () => {
    await stopped();
    debugApi.getVariables.mockResolvedValueOnce(page(['a', 'b'], 2) as never);
    debugApi.getVariables.mockResolvedValueOnce(page(['c']) as never);

    await useDebugStore.getState().loadVariables('s1', 44);
    expect(useDebugStore.getState().sessions.get('s1')?.variableNextStart?.get(44)).toBe(2);

    await useDebugStore.getState().loadMoreVariables('s1', 44);
    expect(debugApi.getVariables).toHaveBeenLastCalledWith({ sessionId: 's1', variablesReference: 44, start: 2 });
    const session = useDebugStore.getState().sessions.get('s1');
    expect(session?.variableRefs.get(44)?.map((v) => v.name)).toEqual(['a', 'b', 'c']);
    expect(session?.variableNextStart?.get(44)).toBeUndefined();
  });

  it('不满页 → 无 next_start,loadMoreVariables 不发请求', async () => {
    await stopped();
    await useDebugStore.getState().loadVariables('s1', 44);
    expect(useDebugStore.getState().sessions.get('s1')?.variableNextStart?.get(44)).toBeUndefined();
    await useDebugStore.getState().loadMoreVariables('s1', 44);
    expect(debugApi.getVariables).toHaveBeenCalledTimes(1);
  });

  it('发起后进入下一停 → 迟到的追加页不回写', async () => {
    const emit = await stopped();
    debugApi.getVariables.mockResolvedValueOnce(page(['a'], 1) as never);
    await useDebugStore.getState().loadVariables('s1', 44);

    let release: (() => void) | null = null;
    debugApi.getVariables.mockImplementationOnce(
      () => new Promise((r) => { release = () => r(page(['late'])); }) as never,
    );
    const pending = useDebugStore.getState().loadMoreVariables('s1', 44);
    emit({ type: 'continued', sessionId: 's1' });
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 2, reason: 'step' });
    await flushMicrotasks(2);
    debugApi.getVariables.mockResolvedValueOnce(page(['fresh'], 1) as never);
    await useDebugStore.getState().loadVariables('s1', 44);
    release!();
    await pending;

    const session = useDebugStore.getState().sessions.get('s1');
    expect(session?.variableRefs.get(44)?.map((v) => v.name)).toEqual(['fresh']);
    expect(session?.variableNextStart?.get(44)).toBe(1);
  });

  it('加载更多在途时首页缓存被求值后的重取整体换掉(next_start 相同)→ 迟到的旧页不追加,仍可再加载更多', async () => {
    await stopped();
    debugApi.getVariables.mockResolvedValueOnce(page(['a', 'b'], 2) as never);
    await useDebugStore.getState().loadVariables('s1', 44);
    let release: (() => void) | null = null;
    debugApi.getVariables.mockImplementationOnce(
      () => new Promise((r) => { release = () => r(page(['b', 'c'])); }) as never,
    );
    const pending = useDebugStore.getState().loadMoreVariables('s1', 44);
    // 同 refreshVariablesAfterEvaluate 的回写:新数组、next_start 不变
    useDebugStore.setState((state) => {
      const current = state.sessions.get('s1')!;
      const variableRefs = new Map(current.variableRefs);
      variableRefs.set(44, [
        { name: 'z', value: 'z', variables_reference: 0 },
        { name: 'a', value: 'a', variables_reference: 0 },
      ]);
      return { sessions: new Map(state.sessions).set('s1', { ...current, variableRefs }) };
    });
    release!();
    await pending;
    const session = useDebugStore.getState().sessions.get('s1');
    expect(session?.variableRefs.get(44)?.map((v) => v.name)).toEqual(['z', 'a']);
    expect(session?.variableNextStart?.get(44)).toBe(2);
  });

  it('continued / 新一停清空 next_start', async () => {
    const emit = await stopped();
    debugApi.getVariables.mockResolvedValueOnce(page(['a'], 1) as never);
    await useDebugStore.getState().loadVariables('s1', 44);
    emit({ type: 'continued', sessionId: 's1' });
    expect(useDebugStore.getState().sessions.get('s1')?.variableNextStart?.get(44)).toBeUndefined();
  });
});
