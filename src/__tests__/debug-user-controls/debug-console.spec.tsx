// @vitest-environment jsdom
// 调试控制台:output 事件进 store(上限)、分色显示、求值、会话结束后保留;user-breakpoints-changed / started 入 store。
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DebugViewEvent } from '../../../electron/shared/debug-view-channels';
import { DEBUG_OUTPUT_ENTRY_BYTES_MAX, DEBUG_VIEW_OUTPUT_ENTRIES_MAX } from '../../../electron/shared/debug-view-channels';
import { truncateDebugOutput } from '../../../electron/shared/debug-output-truncate';

const h = vi.hoisted(() => ({
  events: [] as Array<(event: unknown) => void>,
  subscribeData: { sessions: [] as unknown[], userBreakpoints: [] as unknown[] },
  evaluate: vi.fn(async (_input: unknown): Promise<unknown> => ({ ok: true as const, data: { result: '3', truncated: false } })),
  getVariables: vi.fn(async (_input: unknown): Promise<unknown> => ({
    ok: true as const,
    data: { variables: [{ name: 'a', value: '1' }, { name: 'b', value: '"x"' }] },
  })),
  getStack: vi.fn(async (): Promise<unknown> => ({
    ok: true,
    data: { frames: [{ id: 7, name: 'main', source_path: '/repo/a.js', line: 3 }], scopes: [] },
  })),
}));

vi.mock('../../lib/co-api', () => ({
  coApi: {
    debug: {
      onEvent: vi.fn((cb: (event: unknown) => void) => {
        h.events.push(cb);
        return () => undefined;
      }),
      subscribe: vi.fn(async () => ({ ok: true, data: h.subscribeData })),
      getStack: h.getStack,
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
import { flushMicrotasks } from '../_helpers/async';
import { detectPlatform } from '../../plugins/command-palette/format-hotkey';

const emit = (event: DebugViewEvent | Record<string, unknown>) => act(() => h.events[0]!(event));

afterEach(() => {
  cleanup();
  resetDebugConsoleHistoryForTest();
  resetDebugStoreForTest();
  resetDebugPanelViewForTest();
  h.events = [];
  h.subscribeData = { sessions: [], userBreakpoints: [] };
  vi.clearAllMocks();
});

function openConsole(): void {
  render(<DebugPanel />);
  fireEvent.click(screen.getByRole('tab', { name: 'Debug Console' }));
}

describe('调试控制台', () => {
  it('started 建出会话(运行中);output 按到达顺序显示,stderr 错误色、console 警告色', async () => {
    setLocale('en');
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1', label: 'app.js' });
    emit({
      type: 'output',
      sessionId: 's1',
      entries: [
        { seq: 0, category: 'stdout', output: 'hello\n' },
        { seq: 1, category: 'stderr', output: 'boom\n' },
        { seq: 2, category: 'console', output: 'Debugger attached.\n' },
      ],
    });
    openConsole();
    const log = screen.getByRole('log', { name: 'Debug console output' });
    const lines = Array.from(log.querySelectorAll('[data-category]'));
    expect(lines.map((el) => el.textContent)).toEqual(['hello', 'boom', 'Debugger attached.']);
    expect(lines[1]!.className).toMatch(/text-error/);
    expect(lines[2]!.className).toMatch(/text-warning/);
    expect(lines[0]!.className).toMatch(/text-fg/);
  });

  it('stderr / console 行另有非颜色线索:左侧竖条 stderr 实线、console 虚线,stdout 透明占位(色觉差异 / 强制颜色下可辨)', () => {
    setLocale('en');
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    emit({
      type: 'output',
      sessionId: 's1',
      entries: [
        { seq: 0, category: 'stdout', output: 'out\n' },
        { seq: 1, category: 'stderr', output: 'err\n' },
        { seq: 2, category: 'console', output: 'note\n' },
      ],
    });
    openConsole();
    const [out, err, note] = Array.from(screen.getByRole('log').querySelectorAll('[data-category]')).map((el) =>
      el.className.split(/\s+/),
    );
    for (const cls of [out!, err!, note!]) expect(cls).toContain('border-l-2');
    expect(err).toEqual(expect.arrayContaining(['border-solid', 'border-error']));
    expect(note).toEqual(expect.arrayContaining(['border-dashed', 'border-warning']));
    expect(out).toContain('border-transparent');
    expect(out).not.toContain('border-solid');
    expect(out).not.toContain('border-dashed');
  });

  // VSCode replModel.ts appendOutputToRepl:上一条同类别且不以换行结尾 → 拼接(process.stdout.write 分段写同一行)。
  it('不完整行拼接:同类别上一行未换行 → 接在后面(跨事件同样);类别不同不拼;一次多行按换行拆行,空行可见', () => {
    setLocale('en');
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    emit({
      type: 'output',
      sessionId: 's1',
      entries: [
        { seq: 0, category: 'stdout', output: 'AA' },
        { seq: 1, category: 'stdout', output: 'BB\n' },
        { seq: 2, category: 'stdout', output: '.' },
        { seq: 3, category: 'stdout', output: '.' },
      ],
    });
    emit({
      type: 'output',
      sessionId: 's1',
      entries: [
        { seq: 4, category: 'stdout', output: '.' },
        { seq: 5, category: 'stdout', output: '\n' },
        { seq: 6, category: 'stdout', output: 'half' },
        { seq: 7, category: 'stderr', output: 'err\n' },
        { seq: 8, category: 'stdout', output: 'x\n\ny\r\nz' },
      ],
    });
    openConsole();
    const lines = Array.from(screen.getByRole('log').querySelectorAll<HTMLElement>('[data-category]'));
    expect(lines.map((el) => [el.getAttribute('data-category'), el.textContent])).toEqual([
      ['stdout', 'AABB'],
      ['stdout', '...'],
      ['stdout', 'half'],
      ['stderr', 'err'],
      ['stdout', 'x'],
      ['stdout', ''],
      ['stdout', 'y'],
      ['stdout', 'z'],
    ]);
    // 空行占一行高(console.log(''))且选中 / 复制时保留换行
    expect(lines[5]!.className).toMatch(/min-h-\[1lh\]/);
    expect(lines[5]!.innerHTML).toBe('<br>');
    // 未换行的末行之后的输出继续接上
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 9, category: 'stdout', output: 'z\n' }] });
    const last = Array.from(screen.getByRole('log').querySelectorAll('[data-category]')).at(-1)!;
    expect(last.textContent).toBe('zz');
  });

  it('一次输出拆出的行同样计入上限(只保留最近的,提示更早的未显示)', () => {
    setLocale('en');
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    const text = Array.from({ length: DEBUG_VIEW_OUTPUT_ENTRIES_MAX + 3 }, (_, i) => `l${i}\n`).join('');
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 0, category: 'stdout', output: text }] });
    const consoleLines = useDebugStore.getState().sessions.get('s1')!.console!;
    expect(consoleLines).toHaveLength(DEBUG_VIEW_OUTPUT_ENTRIES_MAX);
    expect(consoleLines[0]!.text).toBe('l3\n');
    expect(useDebugStore.getState().sessions.get('s1')!.consoleTruncated).toBe(true);
  });

  // 刻意差异(VSCode 不设单行上限):`\r` 进度条 / 打点输出永不换行时单行不无限变长(总量有界,界面不卡)。
  it('拼接后单行超过上限只保留尾部(行首 …),截断后继续拼接;拼接代价与行长无关', () => {
    const MAX = 64 * 1024; // debug.store DEBUG_OUTPUT_TEXT_MAX
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    const chunk = 'x'.repeat(499) + '\r';
    const t0 = performance.now();
    for (let i = 0; i < 3000; i++) {
      emit({ type: 'output', sessionId: 's1', entries: [{ seq: i, category: 'stdout', output: chunk }] });
    }
    const elapsed = performance.now() - t0;
    let lines = useDebugStore.getState().sessions.get('s1')!.console!;
    expect(lines).toHaveLength(1);
    expect(lines[0]!.text).toHaveLength(MAX);
    expect(lines[0]!.text.startsWith('…x')).toBe(true);
    expect(lines[0]!.text.endsWith(chunk)).toBe(true);
    // 150 万字符逐段拼接:旧实现每段都重拆整行(平方级,数秒以上)
    expect(elapsed).toBeLessThan(1500);
    // 截断后的行照样接上后续输出、换行后另起一行
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 3000, category: 'stdout', output: 'END\nnext' }] });
    lines = useDebugStore.getState().sessions.get('s1')!.console!;
    expect(lines.map((l) => l.text.length)).toEqual([MAX, 4]);
    expect(lines[0]!.text.endsWith(`${chunk}END\n`)).toBe(true);
    expect(lines[0]!.text.startsWith('…')).toBe(true);
    expect(lines[1]!.text).toBe('next');
    // 不从代理对中间切开
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 3001, category: 'stdout', output: '😀'.repeat(MAX) }] });
    const tail = useDebugStore.getState().sessions.get('s1')!.console!.at(-1)!.text;
    expect(tail.length).toBeLessThanOrEqual(MAX);
    expect(tail.slice(1)).toBe('😀'.repeat((tail.length - 1) / 2));
  });

  // 第 161 轮 A1 #2:main 按行截断超长单条后保留结尾换行 → 下一条另起一行(此前 `…BBBTHIRD` 拼在一行)
  it('超长单条经 main 截断后仍以换行结尾:下一条输出另起一行,同一条里后面的行照样显示', () => {
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    const first = truncateDebugOutput(`${'B'.repeat(20_000)}\n`, DEBUG_OUTPUT_ENTRY_BYTES_MAX);
    const second = truncateDebugOutput(`${'A'.repeat(20_000)}\nSECOND\n`, DEBUG_OUTPUT_ENTRY_BYTES_MAX);
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 0, category: 'stdout', output: first }] });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 1, category: 'stdout', output: 'THIRD\n' }] });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 2, category: 'stdout', output: second }] });
    const texts = useDebugStore.getState().sessions.get('s1')!.console!.map((l) => l.text);
    expect(texts).toHaveLength(4);
    expect(texts[0]).toMatch(/^…B+\n$/);
    expect(texts[1]).toBe('THIRD\n');
    expect(texts[2]).toMatch(/^A+…\n$/);
    expect(texts[3]).toBe('SECOND\n');
  });

  it('会话结束后才到达的输出同样拼接不完整行', () => {
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 0, category: 'stderr', output: 'Error: ' }] });
    emit({ type: 'terminated', sessionId: 's1' });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 1, category: 'stderr', output: 'boom\n    at x\n' }] });
    expect(useDebugStore.getState().endedConsole!.lines.map((l) => l.text)).toEqual(['Error: boom\n', '    at x\n']);
  });

  // VSCode REPL 不是 live region:程序输出不该被读屏逐条播报(role="log" 隐含 aria-live=polite)。
  it('输出区不是 live region(aria-live=off)', () => {
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    openConsole();
    expect(screen.getByRole('log').getAttribute('aria-live')).toBe('off');
  });

  it('焦点在输出区时 ⌘A / Ctrl+A 只选中输出内容;求值输入框里照常全选输入框文本', () => {
    const mac = detectPlatform() === 'mac';
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 0, category: 'stdout', output: 'one\ntwo\n' }] });
    openConsole();
    const log = screen.getByRole('log');
    log.focus();
    const notPrevented = fireEvent.keyDown(log, { key: 'a', metaKey: mac, ctrlKey: !mac });
    expect(notPrevented).toBe(false);
    const range = document.getSelection()!.getRangeAt(0);
    expect(log.contains(range.commonAncestorContainer)).toBe(true);
    expect(range.toString()).toBe('onetwo');
    const input = screen.getByRole('textbox', { name: 'Evaluate expression' });
    expect(fireEvent.keyDown(input, { key: 'a', metaKey: mac, ctrlKey: !mac })).toBe(true);
  });

  it('只保留最近 DEBUG_VIEW_OUTPUT_ENTRIES_MAX 行,并提示更早的未显示;未知会话的 output 不建会话', () => {
    startDebugStoreSync();
    emit({ type: 'output', sessionId: 'ghost', entries: [{ seq: 0, category: 'stdout', output: 'x' }] });
    expect(useDebugStore.getState().sessions.has('ghost')).toBe(false);
    emit({ type: 'started', sessionId: 's1' });
    const entries = Array.from({ length: DEBUG_VIEW_OUTPUT_ENTRIES_MAX + 5 }, (_, i) => ({
      seq: i,
      category: 'stdout',
      output: `line ${i}\n`,
    }));
    emit({ type: 'output', sessionId: 's1', entries });
    const consoleLines = useDebugStore.getState().sessions.get('s1')!.console!;
    expect(consoleLines).toHaveLength(DEBUG_VIEW_OUTPUT_ENTRIES_MAX);
    openConsole();
    expect(screen.getByText('Earlier output is not shown')).toBeTruthy();
    // 会话结束后保留的控制台仍提示更早的未显示;清除后提示随之消失
    emit({ type: 'terminated', sessionId: 's1' });
    expect(screen.getByText('ended')).toBeTruthy();
    expect(screen.getByText('Earlier output is not shown')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear Console' }));
    expect(screen.queryByText('Earlier output is not shown')).toBeNull();
  });

  // 同输出面板:面板弹出到 popout 子窗 / 收回主窗时浏览器把 scrollTop 归零,随之而来的 scroll 事件不是用户滚动,不能让控制台不再跟随。
  it('没有用户滚动输入的 scroll 事件(DOM 搬家 / 重新显示)不改跟随;用户上滚后不跟随、滚回底部恢复', () => {
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 0, category: 'stdout', output: 'a\n' }] });
    openConsole();
    const log = screen.getByRole('log');
    let height = 500;
    Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => height });
    Object.defineProperty(log, 'clientHeight', { configurable: true, get: () => 100 });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 1, category: 'stdout', output: 'b\n' }] });
    expect(log.scrollTop).toBe(500);
    expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(true);

    log.scrollTop = 0; // 搬家后归零
    fireEvent.scroll(log);
    expect(log.scrollTop).toBe(500); // 跟随中:回到底部
    height = 700;
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 2, category: 'stdout', output: 'c\n' }] });
    expect(log.scrollTop).toBe(700);

    // 用户向上滚轮 → 不再跟随
    fireEvent.wheel(log, { deltaY: -120 });
    log.scrollTop = 200;
    fireEvent.scroll(log);
    expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(false);
    height = 900;
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 3, category: 'stdout', output: 'd\n' }] });
    expect(log.scrollTop).toBe(200);
    // 用户滚回底部 → 恢复跟随
    fireEvent.wheel(log, { deltaY: 120 });
    log.scrollTop = 800;
    fireEvent.scroll(log);
    expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(true);
  });

  // 键盘滚动(End / PageDown)是平滑滚动,停在按键时的底部;滚动途中新行加入,停下时离新底部还差几行。
  // VSCode repl.ts onDidChangeContentHeight:按内容变化前的高度判断最后一行是否可见(previousTreeScrollHeight)。
  it('不跟随时按 End 滚到底、途中有新输出:滚到按键时的底部即恢复跟随并到新底部,之后继续跟随', () => {
    setLocale('en');
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 0, category: 'stdout', output: 'a\n' }] });
    openConsole();
    const log = screen.getByRole('log');
    let height = 500;
    Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => height });
    Object.defineProperty(log, 'clientHeight', { configurable: true, get: () => 100 });
    fireEvent.wheel(log, { deltaY: -120 });
    log.scrollTop = 200;
    fireEvent.scroll(log);
    expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(false);

    fireEvent.keyDown(log, { key: 'End' }); // 此时底部 = 500
    log.scrollTop = 300; // 平滑滚动途中
    fireEvent.scroll(log);
    height = 700;
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 1, category: 'stdout', output: 'b\n' }] });
    expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(false);
    log.scrollTop = 400; // 停在按键时的底部(500 - 100)
    fireEvent.scroll(log);
    expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(true);
    expect(log.scrollTop).toBe(700);
    height = 900;
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 2, category: 'stdout', output: 'c\n' }] });
    expect(log.scrollTop).toBe(900);

    // 在底部按 ↑ 上滚一行 → 不再跟随(按键时的底部已到,离开它即不在底部)
    fireEvent.keyDown(log, { key: 'ArrowUp' });
    log.scrollTop = 760;
    fireEvent.scroll(log);
    expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(false);
  });

  // VSCode repl.ts selectSession:换显示的会话后无条件 revealLastElement。
  it('换会话:上一会话停止跟随、滚在中间 → 新会话的控制台跟随末尾;上一会话结束(仍显示其控制台)不改跟随', () => {
    setLocale('en');
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 0, category: 'stdout', output: 'a\n' }] });
    openConsole();
    const log = screen.getByRole('log');
    let height = 500;
    Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => height });
    Object.defineProperty(log, 'clientHeight', { configurable: true, get: () => 100 });
    fireEvent.wheel(log, { deltaY: -120 });
    log.scrollTop = 200;
    fireEvent.scroll(log);
    expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(false);
    emit({ type: 'terminated', sessionId: 's1' });
    expect(screen.getByRole('log').scrollTop).toBe(200);
    expect(screen.getByRole('log').hasAttribute('data-keep-scroll-bottom')).toBe(false);

    emit({ type: 'started', sessionId: 's2' });
    height = 900;
    emit({ type: 'output', sessionId: 's2', entries: [{ seq: 0, category: 'stdout', output: 'b\n' }] });
    const next = screen.getByRole('log');
    expect(next.hasAttribute('data-keep-scroll-bottom')).toBe(true);
    expect(next.scrollTop).toBe(900);
  });

  // 显示的会话 = 已停下的会话优先,否则最近的会话:A 单步时先 continued(临时显示 B)再停下(切回 A)。
  // VSCode 单步期间焦点会话不变、不 reveal;切回 A 恢复它的滚动 / 跟随状态,不当成新会话拉到末尾。
  it('两个会话时对较早的会话单步:切回它时恢复其滚动位置与「不跟随」,不拉到末尾', async () => {
    // 尺寸观察者回调(建立时的渲染闭包)在临时显示 b 时触发,不能把 b 的位置记到 a 名下(第 324 轮)
    const resized: Array<() => void> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          resized.push(cb);
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    setLocale('en');
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 'a' });
    emit({ type: 'output', sessionId: 'a', entries: [{ seq: 0, category: 'stdout', output: 'a\n' }] });
    emit({ type: 'started', sessionId: 'b' });
    emit({ type: 'stopped', sessionId: 'a', stopSeq: 1, reason: 'breakpoint' });
    await act(flushMicrotasks);
    openConsole();
    const log = screen.getByRole('log');
    let height = 500;
    Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => height });
    Object.defineProperty(log, 'clientHeight', { configurable: true, get: () => 100 });
    fireEvent.wheel(log, { deltaY: -120 });
    log.scrollTop = 0;
    fireEvent.scroll(log);
    expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(false);

    for (let step = 2; step <= 3; step++) {
      emit({ type: 'continued', sessionId: 'a' }); // 无已停会话 → 临时显示 b
      height = 800;
      emit({ type: 'output', sessionId: 'b', entries: [{ seq: step, category: 'stdout', output: 'b\n' }] });
      expect(resized.length).toBeGreaterThan(0);
      for (const cb of resized) cb();
      emit({ type: 'stopped', sessionId: 'a', stopSeq: step, reason: 'step' });
      await act(flushMicrotasks);
      height = 500;
      const back = screen.getByRole('log');
      expect(back.hasAttribute('data-keep-scroll-bottom')).toBe(false);
      expect(back.scrollTop).toBe(0);
    }
  });

  // 输出面板同:指针按下(拖滚动条)按当前底部判断,不沿用之前滚动输入时的高度。
  it('按住指针期间输出增长后小幅上移:不恢复跟随', () => {
    setLocale('en');
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 0, category: 'stdout', output: 'a\n' }] });
    openConsole();
    const log = screen.getByRole('log');
    let height = 500;
    Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => height });
    Object.defineProperty(log, 'clientHeight', { configurable: true, get: () => 100 });
    fireEvent.pointerDown(log); // 按下时底部 = 500
    height = 700;
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 1, category: 'stdout', output: 'b\n' }] });
    log.scrollTop = 399; // 拖滚动条小幅上移,视图底部在旧底部附近
    fireEvent.scroll(log);
    expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(false);
    expect(log.scrollTop).toBe(399);
    fireEvent.pointerUp(log.ownerDocument);
  });

  // 输出面板同(lockOrRelease):键盘 / 滚轮平滑滚动尚未出 scroll 事件时新行就到了,不能再被拉回底部。
  it('跟随时在输出区按 PageUp / Home / ↑ 或向上滚轮:立即停止跟随,随后的输出与程序滚动回声都不拉回底部', () => {
    setLocale('en');
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 0, category: 'stdout', output: 'a\n' }] });
    openConsole();
    const log = screen.getByRole('log');
    let height = 500;
    Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => height });
    Object.defineProperty(log, 'clientHeight', { configurable: true, get: () => 100 });
    let seq = 1;
    const more = () => emit({ type: 'output', sessionId: 's1', entries: [{ seq: seq++, category: 'stdout', output: 'x\n' }] });
    for (const up of [
      () => fireEvent.keyDown(log, { key: 'PageUp' }),
      () => fireEvent.keyDown(log, { key: 'Home' }),
      () => fireEvent.keyDown(log, { key: 'ArrowUp' }),
      () => fireEvent.wheel(log, { deltaY: -120 }),
    ]) {
      // 回到底部并跟随
      fireEvent.keyDown(log, { key: 'End' });
      log.scrollTop = height - 100;
      fireEvent.scroll(log);
      more();
      expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(true);
      const bottom = log.scrollTop;
      expect(bottom).toBe(height);

      up(); // 平滑滚动还没动
      expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(false);
      fireEvent.scroll(log); // 程序滚到底的回声
      height += 100;
      more();
      expect(log.scrollTop).toBe(bottom);
      expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(false);
    }
  });

  // 满 DEBUG_VIEW_OUTPUT_ENTRIES_MAX 行后每来一行从顶部丢一行。浏览器滚动锚定关掉(否则 End 平滑滚动途中被不断回调、到不了底部),
  // 由控制台自己补偿:不跟随且用户没在滚动 → 按丢掉的行高上移 scrollTop,正在看的内容不动;用户正在滚动 → 不补偿。
  it('满上限后不跟随:顶部丢行时补偿 scrollTop 保持内容不动;用户正在滚动(按了 End)时不补偿,滚到底恢复跟随', () => {
    setLocale('en');
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    const ROW = 20;
    let seq = 0;
    const batch = (n: number) =>
      emit({
        type: 'output',
        sessionId: 's1',
        entries: Array.from({ length: n }, () => ({ seq: seq, category: 'stdout', output: `line ${seq++}\n` })),
      });
    batch(DEBUG_VIEW_OUTPUT_ENTRIES_MAX + 5);
    let now = 1_000_000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const log = this.closest('[role="log"]') as HTMLElement | null;
      if (!log || log === this) return new DOMRect(0, 0, 300, 100);
      const index = Array.prototype.indexOf.call(log.children, this) as number;
      return new DOMRect(0, index * ROW - log.scrollTop, 300, ROW);
    });
    try {
      openConsole();
      const log = screen.getByRole('log');
      expect(log.className).toContain('[overflow-anchor:none]');
      // 提示行 + 1000 行,高度不随丢行变
      Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => (DEBUG_VIEW_OUTPUT_ENTRIES_MAX + 1) * ROW });
      Object.defineProperty(log, 'clientHeight', { configurable: true, get: () => 100 });
      batch(1);
      fireEvent.wheel(log, { deltaY: -120 });
      log.scrollTop = 5000;
      fireEvent.scroll(log);
      expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(false);
      now += 1000; // 用户滚动结束
      const topText = () => {
        const i = Math.floor(log.scrollTop / ROW);
        return log.children[i]!.textContent;
      };
      const viewing = topText();
      batch(3);
      expect(log.scrollTop).toBe(5000 - 3 * ROW);
      expect(topText()).toBe(viewing);
      fireEvent.scroll(log); // 补偿的回声不改跟随
      expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(false);

      // 按 End:平滑滚动途中持续丢行,不补偿;停在底部即恢复跟随
      fireEvent.keyDown(log, { key: 'End' });
      log.scrollTop = 12000;
      fireEvent.scroll(log);
      batch(2);
      expect(log.scrollTop).toBe(12000);
      log.scrollTop = DEBUG_VIEW_OUTPUT_ENTRIES_MAX * ROW + ROW - 100;
      fireEvent.scroll(log);
      expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(true);
    } finally {
      clock.mockRestore();
      rect.mockRestore();
    }
  });

  // 第 323 轮 A1:滚动锚定关掉后,参照行上方的布局变化(调宽窄后折行变化、继续运行后结果树收起)由控制台自己保持正在看的内容;
  // 没有从顶部丢行时,新输出不按过时的参照行补偿(否则调宽窄再上滚后,下一行输出把视口跳走)。
  describe('不跟随时参照行上方的布局变化', () => {
    const ROW = 20;
    let rowH = ROW;
    let width = 300;
    let viewH = 100;
    let now = 1_000_000;
    let seq = 0;
    const resized: Array<() => void> = [];
    const batch = (n: number) =>
      emit({
        type: 'output',
        sessionId: 's1',
        entries: Array.from({ length: n }, () => ({ seq: seq, category: 'stdout', output: `line ${seq++}\n` })),
      });
    const setup = () => {
      rowH = ROW;
      width = 300;
      viewH = 100;
      seq = 0;
      resized.length = 0;
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(cb: () => void) {
            resized.push(cb);
          }
          observe(): void {}
          disconnect(): void {}
        },
      );
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const log = this.closest('[role="log"]') as HTMLElement | null;
        if (!log || log === this) return new DOMRect(0, 0, 300, 100);
        const index = Array.prototype.indexOf.call(log.children, this) as number;
        return new DOMRect(0, index * rowH - log.scrollTop, 300, rowH);
      });
      setLocale('en');
      startDebugStoreSync();
      emit({ type: 'started', sessionId: 's1' });
      batch(300);
      openConsole();
      const log = screen.getByRole('log');
      Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => log.children.length * rowH });
      Object.defineProperty(log, 'clientHeight', { configurable: true, get: () => viewH });
      Object.defineProperty(log, 'clientWidth', { configurable: true, get: () => width });
      return log;
    };
    // 视口顶部那行的文字
    const topText = (log: HTMLElement) => log.children[Math.floor(log.scrollTop / rowH)]!.textContent;
    const userScrollTo = (log: HTMLElement, top: number) => {
      fireEvent.wheel(log, { deltaY: -120 });
      log.scrollTop = top;
      fireEvent.scroll(log);
      now += 1000; // 用户滚动结束
    };
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('调宽窄后折行变高:当下保持视口顶部那行;再上滚后下一行输出视口不动;其它未观察到的高度变化也不在新输出时补偿', () => {
      const log = setup();
      batch(1);
      userScrollTo(log, 3000);
      expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(false);
      const viewing = topText(log);

      // 变窄,每行折成两行:尺寸观察者回调时保持
      rowH = 2 * ROW;
      width = 150;
      for (const cb of resized) cb();
      expect(log.scrollTop).toBe(6000);
      expect(topText(log)).toBe(viewing);

      // 变回原宽:scroll 事件 / 新输出先于尺寸观察者回调量到新布局,同样按宽度变化补偿(且观察者回调不再重复补偿)
      rowH = ROW;
      width = 300;
      fireEvent.scroll(log);
      expect(log.scrollTop).toBe(3000);
      rowH = 2 * ROW;
      width = 150;
      batch(1);
      expect(log.scrollTop).toBe(6000);
      for (const cb of resized) cb();
      expect(log.scrollTop).toBe(6000);
      expect(topText(log)).toBe(viewing);

      userScrollTo(log, 5700);
      const after = topText(log);
      batch(1);
      expect(log.scrollTop).toBe(5700);
      expect(topText(log)).toBe(after);

      rowH = 3 * ROW; // 宽度没变的高度变化(如视口内结果树展开):没丢行 → 新输出不补偿
      batch(1);
      expect(log.scrollTop).toBe(5700);
    });

    it('继续运行(停止序号变了):上方结果树收起等高度变化按参照行保持正在看的内容', () => {
      const log = setup();
      emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
      userScrollTo(log, 3000);
      const viewing = topText(log);
      rowH = ROW / 2;
      emit({ type: 'continued', sessionId: 's1' });
      expect(log.scrollTop).toBe(1500);
      expect(topText(log)).toBe(viewing);
    });

    // 第 324 轮 A1:界面缩放(⌘- / ⌘=)只改视口高度(宽度几乎不变),关掉滚动锚定后浏览器自行改了 scrollTop(视口顶部那行跳走约 60 行)。
    it('视口高度变化(界面缩放)时浏览器改了 scrollTop:按参照行恢复视口顶部那行', () => {
      const log = setup();
      userScrollTo(log, 3000);
      const viewing = topText(log);
      // 焦点在输出区时按 ⌘-:带 ⌘ / ⌃ 的非导航键不算用户滚动输入。scroll 事件先量到新高度
      fireEvent.keyDown(log, { key: '-', metaKey: true });
      viewH = 150;
      log.scrollTop = 2000;
      fireEvent.scroll(log);
      expect(log.scrollTop).toBe(3000);
      expect(topText(log)).toBe(viewing);
      // 尺寸观察者先量到
      fireEvent.keyDown(log, { key: '=', ctrlKey: true });
      viewH = 80;
      log.scrollTop = 4000;
      for (const cb of resized) cb();
      expect(log.scrollTop).toBe(3000);
      expect(topText(log)).toBe(viewing);
      // 宽高都没变的内容高度变化仍不补偿
      rowH = 3 * ROW;
      batch(1);
      expect(log.scrollTop).toBe(3000);
    });

    // 第 324 轮 A1:收起再展开调试视图(重挂)时,隐藏期间满上限后顶部丢了行 → 按参照行恢复,而不是同一像素位置(内容错开)。
    it('满上限不跟随时切走,期间顶部丢行,切回后视口顶部那行不变', () => {
      const log = setup();
      batch(DEBUG_VIEW_OUTPUT_ENTRIES_MAX - 300);
      userScrollTo(log, 3000);
      const viewing = topText(log);
      // 重挂的新输出区同样可量
      const proto = HTMLElement.prototype;
      const props = ['clientHeight', 'clientWidth', 'scrollHeight'] as const;
      Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => viewH });
      Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => width });
      Object.defineProperty(proto, 'scrollHeight', {
        configurable: true,
        get(this: HTMLElement) {
          return this.children.length * rowH;
        },
      });
      try {
        fireEvent.click(screen.getByRole('tab', { name: 'Call Stack' }));
        batch(58);
        fireEvent.click(screen.getByRole('tab', { name: 'Debug Console' }));
        const back = screen.getByRole('log');
        expect(back.hasAttribute('data-keep-scroll-bottom')).toBe(false);
        expect(topText(back)).toBe(viewing);
        expect(back.scrollTop).toBe(3000 - 57 * ROW); // 丢 58 行、多了一行「更早的未显示」提示
      } finally {
        for (const prop of props) delete (proto as unknown as Record<string, unknown>)[prop];
      }
    });

    // 第 325 轮 A1:同组切到别的面板(如「搜索」)再切回:dockview 只卸下内容 DOM、组件不卸载;切回时 keepScrollWhileHidden 按像素写回
    // scrollTop,其 scroll 事件不能按错开后的位置重记参照行 —— 按隐藏前的参照行恢复,之后的输出也不再错开。
    it('满上限不跟随时同组切走(内容 DOM 卸下),期间顶部丢行,切回按像素写回后视口顶部那行不变', () => {
      const log = setup();
      batch(DEBUG_VIEW_OUTPUT_ENTRIES_MAX - 300);
      userScrollTo(log, 3000);
      const viewing = topText(log);
      const host = log.closest('[role="tabpanel"]')?.parentElement ?? log.parentElement!;
      const placeholder = document.createComment('detached');
      host.replaceWith(placeholder);
      expect(log.isConnected).toBe(false);
      batch(58);
      placeholder.replaceWith(host);
      log.scrollTop = 3000; // keepScrollWhileHidden 写回隐藏前记下的像素位置
      fireEvent.scroll(log);
      expect(topText(log)).toBe(viewing);
      expect(log.scrollTop).toBe(3000 - 57 * ROW); // 丢 58 行、多了一行「更早的未显示」提示
      batch(1);
      expect(topText(log)).toBe(viewing);
    });
  });

  // VSCode REPL 是独立视图,切走不销毁;refreshReplElements 只在原本位于底部时滚到底。
  describe('切到其它页签再切回:保留滚动位置与跟随状态', () => {
    let height = 500;
    const restores: Array<() => void> = [];
    const stubProto = (prop: 'scrollHeight' | 'clientHeight', get: () => number) => {
      const desc = Object.getOwnPropertyDescriptor(Element.prototype, prop)!;
      Object.defineProperty(Element.prototype, prop, { configurable: true, get });
      restores.push(() => Object.defineProperty(Element.prototype, prop, desc));
    };
    afterEach(() => {
      while (restores.length > 0) restores.pop()!();
    });
    const switchAwayAndBack = () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Call Stack' }));
      expect(screen.queryByRole('log')).toBeNull();
      fireEvent.click(screen.getByRole('tab', { name: 'Debug Console' }));
      return screen.getByRole('log');
    };
    const setup = () => {
      setLocale('en');
      height = 500;
      stubProto('scrollHeight', () => height);
      stubProto('clientHeight', () => 100);
      startDebugStoreSync();
      emit({ type: 'started', sessionId: 's1' });
      emit({ type: 'output', sessionId: 's1', entries: [{ seq: 0, category: 'stdout', output: 'a\n' }] });
      openConsole();
      return screen.getByRole('log');
    };

    it('切走前上翻(不跟随)→ 切回仍在原位置、不跟随,新输出不拽到底', () => {
      const log = setup();
      fireEvent.wheel(log, { deltaY: -120 });
      log.scrollTop = 200;
      fireEvent.scroll(log);
      expect(log.hasAttribute('data-keep-scroll-bottom')).toBe(false);
      const back = switchAwayAndBack();
      expect(back.scrollTop).toBe(200);
      expect(back.hasAttribute('data-keep-scroll-bottom')).toBe(false);
      height = 900;
      emit({ type: 'output', sessionId: 's1', entries: [{ seq: 1, category: 'stdout', output: 'b\n' }] });
      expect(screen.getByRole('log').scrollTop).toBe(200);
    });

    it('切走前在底部(跟随)→ 切回在底部且继续跟随', () => {
      setup();
      height = 700;
      const back = switchAwayAndBack();
      expect(back.scrollTop).toBe(700);
      expect(back.hasAttribute('data-keep-scroll-bottom')).toBe(true);
      height = 900;
      emit({ type: 'output', sessionId: 's1', entries: [{ seq: 1, category: 'stdout', output: 'b\n' }] });
      expect(screen.getByRole('log').scrollTop).toBe(900);
    });
  });

  it('会话结束后才到达的输出使保留的控制台超出上限 → 同样提示更早的未显示', () => {
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 0, category: 'stdout', output: 'first' }] });
    emit({ type: 'terminated', sessionId: 's1' });
    const entries = Array.from({ length: DEBUG_VIEW_OUTPUT_ENTRIES_MAX }, (_, i) => ({
      seq: i + 1,
      category: 'stderr',
      output: `late ${i}\n`,
    }));
    emit({ type: 'output', sessionId: 's1', entries });
    openConsole();
    expect(screen.getByText('Earlier output is not shown')).toBeTruthy();
  });

  it('输入表达式 Enter 求值:输入与结果追加到控制台;停住时带首帧 id', async () => {
    startDebugStoreSync();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    await act(flushMicrotasks);
    openConsole();
    const input = screen.getByRole('textbox', { name: 'Evaluate expression' });
    fireEvent.change(input, { target: { value: '1 + 2' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
      await flushMicrotasks();
    });
    expect(h.evaluate).toHaveBeenCalledWith({ sessionId: 's1', expression: '1 + 2', frameId: 7 });
    const lines = Array.from(screen.getByRole('log').querySelectorAll('[data-category]'));
    expect(lines.map((el) => [el.getAttribute('data-category'), el.textContent])).toEqual([
      ['input', '› 1 + 2'],
      ['result', '3'],
    ]);
  });

  it('会话结束后保留其控制台(标「已结束」),直到下一个会话 started', () => {
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1', label: 'app.js' });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 0, category: 'stdout', output: 'done\n' }] });
    emit({ type: 'terminated', sessionId: 's1' });
    openConsole();
    expect(screen.getByText('ended')).toBeTruthy();
    expect(screen.getByRole('log').textContent).toContain('done');
    // 结束的会话没有输入框
    expect(screen.queryByRole('textbox')).toBeNull();
    emit({ type: 'started', sessionId: 's2', label: 'next.js' });
    expect(useDebugStore.getState().endedConsole).toBeNull();
  });

  it('求值在途时会话结束 → 结果 / 错误行追加到保留的控制台;新会话开始后丢弃(边界审计第 123 轮)', async () => {
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1', label: 'app.js' });
    let answer: (v: unknown) => void = () => {};
    h.evaluate.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const evaluating = useDebugStore.getState().evaluate('s1', 'longCall()');
    emit({ type: 'terminated', sessionId: 's1' });
    answer({ ok: false, code: 'DEBUG_SESSION_NOT_FOUND', message: 'debug session terminated' });
    await evaluating;
    expect(useDebugStore.getState().endedConsole?.lines.map((l) => [l.category, l.text])).toEqual([
      ['input', 'longCall()'],
      ['error', 'debug session terminated'],
    ]);

    emit({ type: 'started', sessionId: 's2', label: 'b.js' });
    h.evaluate.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const second = useDebugStore.getState().evaluate('s2', 'x');
    emit({ type: 'terminated', sessionId: 's2' });
    emit({ type: 'started', sessionId: 's3', label: 'c.js' });
    answer({ ok: true, data: { result: '1' } });
    await second;
    expect(useDebugStore.getState().endedConsole).toBeNull();
    expect(useDebugStore.getState().sessions.get('s3')?.console ?? []).toEqual([]);
  });

  it('求值在途时清除控制台、随后会话结束(没留下保留的控制台)→ 迟到的结果行照样显示(第 124 轮复审)', async () => {
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1', label: 'app.js' });
    let answer: (v: unknown) => void = () => {};
    h.evaluate.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const evaluating = useDebugStore.getState().evaluate('s1', 'longCall()');
    useDebugStore.getState().clearConsole('s1');
    emit({ type: 'terminated', sessionId: 's1' });
    expect(useDebugStore.getState().endedConsole).toBeNull();
    answer({ ok: false, code: 'DEBUG_SESSION_NOT_FOUND', message: 'debug session terminated' });
    await evaluating;
    expect(useDebugStore.getState().endedConsole?.lines.map((l) => [l.category, l.text])).toEqual([
      ['error', 'debug session terminated'],
    ]);
  });

  // js-debug 崩溃:child 先 terminated,父连接随后才发异常栈。VSCode raw.onDidOutput 不看会话状态,栈照样进控制台。
  it('会话结束后才到达的输出(崩溃栈)追加到保留的控制台;结束前没有输出也照样显示;新会话开始后不再收', () => {
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1', label: 'app.js' });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 0, category: 'stdout', output: 'hi2\n' }] });
    emit({ type: 'terminated', sessionId: 's1' });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 1, category: 'stderr', output: 'Error: x2\n' }] });
    openConsole();
    expect(screen.getByText('ended')).toBeTruthy();
    const lines = Array.from(screen.getByRole('log').querySelectorAll('[data-category]'));
    expect(lines.map((el) => [el.getAttribute('data-category'), el.textContent])).toEqual([
      ['stdout', 'hi2'],
      ['stderr', 'Error: x2'],
    ]);
    cleanup();
    // 结束前没有任何输出(没留下控制台)的会话:迟到的崩溃栈建立保留的控制台。
    emit({ type: 'started', sessionId: 's2', label: 'silent.js' });
    emit({ type: 'terminated', sessionId: 's2' });
    expect(useDebugStore.getState().endedConsole).toBeNull();
    emit({ type: 'output', sessionId: 's2', entries: [{ seq: 0, category: 'stderr', output: 'Error: x3\n' }] });
    expect(useDebugStore.getState().endedConsole).toMatchObject({
      sessionId: 's2',
      label: 'silent.js',
      lines: [{ category: 'stderr', text: 'Error: x3\n' }],
    });
    // 新会话开始后,旧会话迟到的输出不收;别的未知会话的输出也不收。
    emit({ type: 'started', sessionId: 's3' });
    emit({ type: 'output', sessionId: 's2', entries: [{ seq: 1, category: 'stderr', output: 'late\n' }] });
    emit({ type: 'output', sessionId: 'ghost', entries: [{ seq: 0, category: 'stderr', output: 'x\n' }] });
    expect(useDebugStore.getState().endedConsole).toBeNull();
    expect(useDebugStore.getState().sessions.get('s3')?.console ?? []).toEqual([]);
  });

  it('user-breakpoints-changed 整表替换;subscribe 快照恢复用户断点与最近输出', async () => {
    h.subscribeData = {
      sessions: [{ session_id: 's1', breakpointsBySource: [], output: [{ seq: 0, category: 'stdout', output: 'old\n' }] }],
      userBreakpoints: [{ file: '/repo/a.js', line: 2 }, { file: 'bad' }],
    };
    startDebugStoreSync();
    await act(flushMicrotasks);
    expect(useDebugStore.getState().userBreakpoints).toEqual([{ file: '/repo/a.js', line: 2 }]);
    expect(useDebugStore.getState().sessions.get('s1')!.console!.map((l) => l.text)).toEqual(['old\n']);
    emit({ type: 'user-breakpoints-changed', breakpoints: [{ file: '/repo/b.js', line: 9 }] });
    expect(useDebugStore.getState().userBreakpoints).toEqual([{ file: '/repo/b.js', line: 9 }]);
  });

  it('换文件夹前启动的会话(otherRootSessionIds):快照与事件整表替换,非字符串项丢弃', async () => {
    h.subscribeData = { sessions: [], userBreakpoints: [], otherRootSessionIds: ['s1', 3] } as typeof h.subscribeData;
    startDebugStoreSync();
    await act(flushMicrotasks);
    expect(useDebugStore.getState().otherRootSessionIds).toEqual(['s1']);
    emit({ type: 'user-breakpoints-changed', breakpoints: [], otherRootSessionIds: ['s2'] });
    expect(useDebugStore.getState().otherRootSessionIds).toEqual(['s2']);
    emit({ type: 'user-breakpoints-changed', breakpoints: [] });
    expect(useDebugStore.getState().otherRootSessionIds).toEqual([]);
  });
});

describe('调试控制台 REPL(VSCode Debug Console)', () => {
  async function submit(input: HTMLElement, text: string): Promise<void> {
    fireEvent.change(input, { target: { value: text } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
      await flushMicrotasks();
    });
  }

  it('↑ / ↓ 翻输入历史:↑ 上一条(到最早一条停住),↓ 下一条,过了最新一条清空;连续重复只记一次', async () => {
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    openConsole();
    const input = screen.getByRole('textbox', { name: 'Evaluate expression' }) as HTMLInputElement;
    await submit(input, 'a');
    await submit(input, 'b');
    await submit(input, 'b');
    const key = (k: string) => fireEvent.keyDown(input, { key: k });
    key('ArrowUp');
    expect(input.value).toBe('b');
    key('ArrowUp');
    expect(input.value).toBe('a');
    key('ArrowUp');
    expect(input.value).toBe('a');
    key('ArrowDown');
    expect(input.value).toBe('b');
    key('ArrowDown');
    expect(input.value).toBe('');
  });

  // VSCode repl.ts:onDidChangeModelContent → setHistoryNavigationEnablement(值为空);navigateHistory 后 → true。
  // 即只有输入框为空、或内容是刚翻出未改动时 ↑ / ↓ 才翻历史,用户输入 / 改动后的草稿不被覆盖(↑ / ↓ 照常移动光标)。
  it('↑ / ↓ 不覆盖草稿:已输入 / 改动过翻出的内容时不翻历史;清空后恢复翻历史', async () => {
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    openConsole();
    const input = screen.getByRole('textbox', { name: 'Evaluate expression' }) as HTMLInputElement;
    await submit(input, 'a');
    await submit(input, 'b');
    const key = (k: string) => fireEvent.keyDown(input, { key: k });
    fireEvent.change(input, { target: { value: 'draft' } });
    expect(key('ArrowUp')).toBe(true); // 未 preventDefault:原生移动光标
    expect(input.value).toBe('draft');
    key('ArrowDown');
    expect(input.value).toBe('draft');
    fireEvent.change(input, { target: { value: '' } });
    key('ArrowUp');
    expect(input.value).toBe('b');
    key('ArrowUp'); // 刚翻出未改动 → 继续翻
    expect(input.value).toBe('a');
    fireEvent.change(input, { target: { value: 'a + 1' } });
    key('ArrowDown');
    expect(input.value).toBe('a + 1');
    await submit(input, 'a + 1'); // 提交后输入框清空 → 又能翻
    key('ArrowUp');
    expect(input.value).toBe('a + 1');
  });

  // VSCode repl.ts HistoryNavigator(Set):再次输入已有的条目 → 从原位置移到最新。
  it('输入历史去重:a、b、a → 历史为 [b, a]', async () => {
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    openConsole();
    const input = screen.getByRole('textbox', { name: 'Evaluate expression' }) as HTMLInputElement;
    await submit(input, 'a');
    await submit(input, 'b');
    await submit(input, 'a');
    const key = (k: string) => fireEvent.keyDown(input, { key: k });
    key('ArrowUp');
    expect(input.value).toBe('a');
    key('ArrowUp');
    expect(input.value).toBe('b');
    key('ArrowUp');
    expect(input.value).toBe('b');
  });

  it('对象结果可展开(variablesReference,子变量懒加载);继续运行后不再可展开', async () => {
    h.evaluate.mockResolvedValueOnce({ ok: true, data: { result: 'Object', variables_reference: 42 } });
    startDebugStoreSync();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    await act(flushMicrotasks);
    openConsole();
    await submit(screen.getByRole('textbox', { name: 'Evaluate expression' }), 'obj');
    const node = screen.getByRole('treeitem', { name: 'Object' });
    expect(node.getAttribute('aria-expanded')).toBe('false');
    expect(h.getVariables).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(node);
      await flushMicrotasks();
    });
    expect(h.getVariables).toHaveBeenCalledWith({ sessionId: 's1', variablesReference: 42 });
    expect(screen.getByRole('treeitem', { name: 'a: 1' })).toBeTruthy();
    // 第 245 轮 A1:REPL 树 mouseSupport: false(VSCode repl.ts),repl.css 只给可展开项 cursor: pointer —— 叶子行箭头
    const rowClasses = (name: string) =>
      (screen.getByRole('treeitem', { name }).firstElementChild as HTMLElement).className.split(' ');
    expect(rowClasses('Object')).toContain('cursor-pointer');
    expect(rowClasses('a: 1')).toContain('cursor-default');
    expect(rowClasses('a: 1')).not.toContain('cursor-pointer');
    // 深层缩进撑宽的行横向裁掉,不撑出控制台横向滚动(VSCode horizontalScrolling 默认 false)
    expect(screen.getByRole('tree').className.split(' ')).toContain('overflow-x-clip');
    emit({ type: 'continued', sessionId: 's1' });
    expect(screen.queryByRole('treeitem')).toBeNull();
    expect(screen.getByRole('log').textContent).toContain('Object');
  });

  // 第 301 轮 B 组:控制台切页签卸载;同一停内求值结果树的展开状态同变量树一样保留(VSCode REPL 隐藏不销毁)。
  it('对象结果展开后切到其它页签再切回:仍展开', async () => {
    h.evaluate.mockResolvedValueOnce({ ok: true, data: { result: 'Object', variables_reference: 42 } });
    startDebugStoreSync();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    await act(flushMicrotasks);
    openConsole();
    await submit(screen.getByRole('textbox', { name: 'Evaluate expression' }), 'obj');
    await act(async () => {
      fireEvent.click(screen.getByRole('treeitem', { name: 'Object' }));
      await flushMicrotasks();
    });
    expect(screen.getByRole('treeitem', { name: 'a: 1' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Call Stack' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Debug Console' }));
    expect(screen.getByRole('treeitem', { name: 'Object' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('treeitem', { name: 'a: 1' })).toBeTruthy();
  });

  it('「清除控制台」按钮清空当前会话的控制台;mac 上焦点在控制台时 ⌘K 同样清除,且不冒泡给全局(终端 ⌘K)', async () => {
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 0, category: 'stdout', output: 'hello\n' }] });
    openConsole();
    const clear = screen.getByRole('button', { name: 'Clear Console' });
    expect(clear.getAttribute('title')).toBe('Clear Console (⌘K)');
    fireEvent.click(clear);
    expect(useDebugStore.getState().sessions.get('s1')!.console).toEqual([]);
    expect(screen.getByRole('log').textContent).toContain('No output');

    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 1, category: 'stdout', output: 'again\n' }] });
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Evaluate expression' }), { key: 'k', metaKey: true });
    document.removeEventListener('keydown', outer);
    expect(useDebugStore.getState().sessions.get('s1')!.console).toEqual([]);
    expect(outer).not.toHaveBeenCalled();
    // 俄语布局 ⌘Л(物理键 KeyK)同样清空(按物理键,同快捷键匹配)
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 2, category: 'stdout', output: 'ru\n' }] });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Evaluate expression' }), { key: 'л', code: 'KeyK', metaKey: true });
    expect(useDebugStore.getState().sessions.get('s1')!.console).toEqual([]);
    platform.mockRestore();
  });

  it('会话结束后保留的控制台也可清除', () => {
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 0, category: 'stdout', output: 'done\n' }] });
    emit({ type: 'terminated', sessionId: 's1' });
    openConsole();
    const clear = screen.getByRole('button', { name: 'Clear Console' });
    clear.focus();
    fireEvent.click(clear);
    expect(useDebugStore.getState().endedConsole!.lines).toEqual([]);
    // 按钮随之禁用:焦点交给控制台输出区(结束的会话没有输入框),不落到 body
    expect(document.activeElement).toBe(screen.getByRole('log'));
  });

  // VSCode repl.ts clearRepl 最后 replInput.focus():清除后按钮禁用,焦点若留在它上面会落到 body。
  it('「清除控制台」后焦点交给求值输入框(按钮与 ⌘K 一致)', () => {
    startDebugStoreSync();
    emit({ type: 'started', sessionId: 's1' });
    emit({ type: 'output', sessionId: 's1', entries: [{ seq: 0, category: 'stdout', output: 'hello\n' }] });
    openConsole();
    const clear = screen.getByRole('button', { name: 'Clear Console' });
    clear.focus();
    fireEvent.click(clear);
    expect(clear).toHaveProperty('disabled', true);
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Evaluate expression' }));
  });
});

// 第 281 轮 B 组:控制台求值改了变量(`x = 42`)后变量页仍显示旧值。VSCode debugSession.addReplExpression 求值后
// viewModel.updateViews() 重新取变量。
describe('控制台求值后重新取变量', () => {
  const defaultGetVariables = h.getVariables.getMockImplementation()!;
  afterEach(() => {
    h.getVariables.mockImplementation(defaultGetVariables);
  });

  async function submitExpression(text: string): Promise<void> {
    const input = screen.getByRole('textbox', { name: 'Evaluate expression' });
    fireEvent.change(input, { target: { value: text } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
      await flushMicrotasks();
    });
  }

  it('停住时求值 → 已加载的作用域重新取并显示新值;作用域下对象子变量的缓存丢弃;控制台结果树的缓存保留', async () => {
    setLocale('en');
    let x = '1';
    h.getStack.mockResolvedValueOnce({
      ok: true,
      data: {
        frames: [{ id: 7, name: 'f', source_path: '/repo/a.js', line: 2 }],
        scopes: [{ name: 'Local', variables_reference: 44, expensive: false }],
      },
    });
    h.getVariables.mockImplementation(async (input: unknown) => {
      const ref = (input as { variablesReference: number }).variablesReference;
      const variables =
        ref === 44
          ? [
              { name: 'x', value: x, variables_reference: 0 },
              { name: 'obj', value: '{a: 1}', variables_reference: 50 },
            ]
          : [{ name: 'a', value: '1', variables_reference: 0 }];
      return { ok: true, data: { variables } };
    });
    startDebugStoreSync();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    await act(flushMicrotasks);
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    await act(flushMicrotasks);
    expect(screen.getByRole('treeitem', { name: 'x: 1' })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('treeitem', { name: 'obj: {a: 1}' }));
      await flushMicrotasks();
    });
    expect(useDebugStore.getState().sessions.get('s1')!.variableRefs.has(50)).toBe(true);

    // 控制台:对象结果展开(其子变量缓存保留,不重新取)
    fireEvent.click(screen.getByRole('tab', { name: 'Debug Console' }));
    h.evaluate.mockResolvedValueOnce({ ok: true, data: { result: 'Object', variables_reference: 42 } });
    await submitExpression('o');
    await act(async () => {
      fireEvent.click(screen.getByRole('treeitem', { name: 'Object' }));
      await flushMicrotasks();
    });
    expect(screen.getByRole('treeitem', { name: 'a: 1' })).toBeTruthy();

    h.getVariables.mockClear();
    x = '42';
    h.evaluate.mockResolvedValueOnce({ ok: true, data: { result: '42' } });
    await submitExpression('x = 42');
    expect(h.getVariables.mock.calls).toEqual([[{ sessionId: 's1', variablesReference: 44 }]]);
    const refs = useDebugStore.getState().sessions.get('s1')!.variableRefs;
    expect(refs.get(44)?.[0]).toEqual({ name: 'x', value: '42', variables_reference: 0 });
    expect(refs.has(50)).toBe(false);
    expect(refs.has(42)).toBe(true);
    expect(screen.getByRole('treeitem', { name: 'a: 1' })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    await act(flushMicrotasks);
    expect(screen.getByRole('treeitem', { name: 'x: 42' })).toBeTruthy();
    expect(screen.queryByRole('treeitem', { name: 'x: 1' })).toBeNull();
  });

  // VSCode fetchVariables 失败时子项位置显示错误,不一直转圈:失败(已提示)→ 收起,再展开即重试
  it('展开对象变量时取子变量失败 → 收起,不一直「Loading」;再展开重试', async () => {
    setLocale('en');
    h.getStack.mockResolvedValueOnce({
      ok: true,
      data: {
        frames: [{ id: 7, name: 'f', source_path: '/repo/a.js', line: 2 }],
        scopes: [{ name: 'Local', variables_reference: 44, expensive: false }],
      },
    });
    let fail = true;
    h.getVariables.mockImplementation(async (input: unknown) => {
      const ref = (input as { variablesReference: number }).variablesReference;
      if (ref === 44) return { ok: true, data: { variables: [{ name: 'o', value: 'Object', variables_reference: 50 }] } };
      return fail ? { ok: false, code: 'DEBUG_REQUEST_FAILED', message: 'x' } : { ok: true, data: { variables: [{ name: 'k', value: '1', variables_reference: 0 }] } };
    });
    startDebugStoreSync();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    await act(flushMicrotasks);
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    await act(flushMicrotasks);
    const node = () => screen.getByRole('treeitem', { name: 'o: Object' });
    await act(async () => {
      fireEvent.click(node());
      await flushMicrotasks();
    });
    expect(node().getAttribute('aria-expanded')).toBe('false');
    expect(node().getAttribute('aria-busy')).toBeNull();
    fail = false;
    await act(async () => {
      fireEvent.click(node());
      await flushMicrotasks();
    });
    expect(node().getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('treeitem', { name: 'k: 1' })).toBeTruthy();
  });

  it('求值失败同样重新取;求值返回前已继续运行 → 不重新取', async () => {
    h.getStack.mockResolvedValueOnce({
      ok: true,
      data: {
        frames: [{ id: 7, name: 'f', source_path: '/repo/a.js', line: 2 }],
        scopes: [{ name: 'Local', variables_reference: 44, expensive: false }],
      },
    });
    startDebugStoreSync();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    await act(flushMicrotasks);
    await act(() => useDebugStore.getState().loadVariables('s1', 44));
    h.getVariables.mockClear();

    h.evaluate.mockResolvedValueOnce({ ok: false, code: 'DEBUG_EVALUATE_FAILED', message: 'boom' });
    await act(() => useDebugStore.getState().evaluate('s1', 'x = 1, boom()'));
    expect(h.getVariables).toHaveBeenCalledTimes(1);

    h.getVariables.mockClear();
    h.evaluate.mockImplementationOnce(async () => {
      emit({ type: 'continued', sessionId: 's1' });
      return { ok: true, data: { result: '1' } };
    });
    await act(() => useDebugStore.getState().evaluate('s1', 'x = 1'));
    expect(h.getVariables).not.toHaveBeenCalled();
  });

  // 第 282 轮 A1:重取丢掉了对象子变量的缓存,而展开状态在节点里 —— 求值返回前展开的 `obj` 之后一直「Loading」。
  // VSCode updateViews 保留展开状态并重新取已展开节点的子项。
  it('求值返回前展开的对象变量:返回后重新取子变量并显示,不停在加载中', async () => {
    setLocale('en');
    h.getStack.mockResolvedValueOnce({
      ok: true,
      data: {
        frames: [{ id: 7, name: 'f', source_path: '/repo/a.js', line: 2 }],
        scopes: [{ name: 'Local', variables_reference: 44, expensive: false }],
      },
    });
    let a = '1';
    h.getVariables.mockImplementation(async (input: unknown) => {
      const ref = (input as { variablesReference: number }).variablesReference;
      const variables =
        ref === 44
          ? [{ name: 'obj', value: '{a: 1}', variables_reference: 50 }]
          : [{ name: 'a', value: a, variables_reference: 0 }];
      return { ok: true, data: { variables } };
    });
    startDebugStoreSync();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    await act(flushMicrotasks);
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    await act(flushMicrotasks);

    fireEvent.click(screen.getByRole('tab', { name: 'Debug Console' }));
    let finish!: (value: unknown) => void;
    h.evaluate.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    await submitExpression('slow()');

    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    await act(flushMicrotasks);
    await act(async () => {
      fireEvent.click(screen.getByRole('treeitem', { name: 'obj: {a: 1}' }));
      await flushMicrotasks();
    });
    expect(screen.getByRole('treeitem', { name: 'a: 1' })).toBeTruthy();

    a = '2';
    await act(async () => {
      finish({ ok: true, data: { result: 'done' } });
      await flushMicrotasks();
    });
    expect(screen.getByRole('treeitem', { name: 'obj: {a: 1}' }).getAttribute('aria-busy')).toBeNull();
    expect(screen.getByRole('treeitem', { name: 'a: 2' })).toBeTruthy();
  });

  // 第 283 轮 A1:展开中的对象变量重取后变成基本类型(variables_reference 0)→ 不保留展开、不用 0 取子变量、不停在
  // 「Loading」;之后又变回对象也不自动展开(VSCode 重取后不可展开的节点不保留展开状态)。
  it('展开中的对象变量重取后变成基本类型:不再展开、不取子变量;再变回对象也不自动展开', async () => {
    setLocale('en');
    h.getStack.mockResolvedValueOnce({
      ok: true,
      data: {
        frames: [{ id: 7, name: 'f', source_path: '/repo/a.js', line: 2 }],
        scopes: [{ name: 'Local', variables_reference: 44, expensive: false }],
      },
    });
    let obj = { name: 'obj', value: '{a: 1}', variables_reference: 50 };
    h.getVariables.mockImplementation(async (input: unknown) => {
      const ref = (input as { variablesReference: number }).variablesReference;
      const variables = ref === 44 ? [obj] : [{ name: 'a', value: '1', variables_reference: 0 }];
      return { ok: true, data: { variables } };
    });
    startDebugStoreSync();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    await act(flushMicrotasks);
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    await act(flushMicrotasks);
    await act(async () => {
      fireEvent.click(screen.getByRole('treeitem', { name: 'obj: {a: 1}' }));
      await flushMicrotasks();
    });
    expect(screen.getByRole('treeitem', { name: 'a: 1' })).toBeTruthy();

    h.getVariables.mockClear();
    obj = { name: 'obj', value: '5', variables_reference: 0 };
    h.evaluate.mockResolvedValueOnce({ ok: true, data: { result: '5' } });
    await act(() => useDebugStore.getState().evaluate('s1', 'obj = 5'));
    await act(flushMicrotasks);
    expect(h.getVariables.mock.calls).toEqual([[{ sessionId: 's1', variablesReference: 44 }]]);
    const prim = screen.getByRole('treeitem', { name: 'obj: 5' });
    expect(prim.getAttribute('aria-expanded')).toBeNull();
    expect(prim.getAttribute('aria-busy')).toBeNull();
    expect(screen.queryByText('Loading')).toBeNull();
    expect(prim.querySelector('[role="group"]')).toBeNull();

    obj = { name: 'obj', value: '{a: 1}', variables_reference: 51 };
    h.evaluate.mockResolvedValueOnce({ ok: true, data: { result: 'Object' } });
    await act(() => useDebugStore.getState().evaluate('s1', 'obj = {a: 1}'));
    await act(flushMicrotasks);
    expect(screen.getByRole('treeitem', { name: 'obj: {a: 1}' }).getAttribute('aria-expanded')).toBe('false');
    expect(h.getVariables.mock.calls.every(([arg]) => (arg as { variablesReference: number }).variablesReference === 44)).toBe(true);
  });

  // 第 284 轮 A1:roving tabindex 记住的节点重取后不存在了(父节点变成基本类型自动收起 / 子变量改名消失)→ 焦点记忆
  // 回退到最近仍存在的祖先(都不在则第一个节点),整棵树始终恰有一个可 Tab 到的节点。此前树内没有 tabindex=0,Tab 进不去。
  describe('焦点记忆的节点重取后不存在 → 树仍恰有一个可 Tab 到的节点', () => {
    const tabbables = () =>
      screen.getAllByRole('treeitem').filter((el) => el.getAttribute('tabindex') === '0');

    async function focusChildThenEvaluate(
      next: { obj: { name: string; value: string; variables_reference: number }; children: Array<{ name: string; value: string; variables_reference: number }> },
    ): Promise<void> {
      setLocale('en');
      h.getStack.mockResolvedValueOnce({
        ok: true,
        data: {
          frames: [{ id: 7, name: 'f', source_path: '/repo/a.js', line: 2 }],
          scopes: [{ name: 'Local', variables_reference: 44, expensive: false }],
        },
      });
      let obj = { name: 'obj', value: '{a: 1}', variables_reference: 50 };
      let children = [{ name: 'a', value: '1', variables_reference: 0 }];
      h.getVariables.mockImplementation(async (input: unknown) => {
        const ref = (input as { variablesReference: number }).variablesReference;
        return { ok: true, data: { variables: ref === 44 ? [{ name: 'top', value: '0', variables_reference: 0 }, obj] : children } };
      });
      startDebugStoreSync();
      emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
      await act(flushMicrotasks);
      render(<DebugPanel />);
      fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
      await act(flushMicrotasks);
      await act(async () => {
        fireEvent.click(screen.getByRole('treeitem', { name: 'obj: {a: 1}' }));
        await flushMicrotasks();
      });
      const childA = screen.getByRole('treeitem', { name: 'a: 1' });
      act(() => childA.focus());
      expect(tabbables()).toEqual([childA]);
      act(() => childA.blur());

      obj = next.obj;
      children = next.children;
      h.evaluate.mockResolvedValueOnce({ ok: true, data: { result: 'x' } });
      await act(() => useDebugStore.getState().evaluate('s1', 'change'));
      await act(flushMicrotasks);
    }

    it('父节点变成基本类型(自动收起)→ 父节点可 Tab 到', async () => {
      await focusChildThenEvaluate({ obj: { name: 'obj', value: '5', variables_reference: 0 }, children: [] });
      expect(tabbables()).toEqual([screen.getByRole('treeitem', { name: 'obj: 5' })]);
    });

    it('被聚焦过的子变量改名消失 → 父节点可 Tab 到', async () => {
      await focusChildThenEvaluate({
        obj: { name: 'obj', value: '{b: 2}', variables_reference: 50 },
        children: [{ name: 'b', value: '2', variables_reference: 0 }],
      });
      expect(screen.getByRole('treeitem', { name: 'b: 2' })).toBeTruthy();
      expect(tabbables()).toEqual([screen.getByRole('treeitem', { name: 'obj: {b: 2}' })]);
    });

    it('祖先也都消失 → 第一个节点可 Tab 到', async () => {
      await focusChildThenEvaluate({ obj: { name: 'renamed', value: '1', variables_reference: 0 }, children: [] });
      expect(tabbables()).toEqual([screen.getByRole('treeitem', { name: 'top: 0' })]);
    });

    // 第 285 轮 A1:求值后重取作用域时展开的 obj 先变「加载中」、子变量暂时卸载,取回后 a 仍在 → 焦点记忆仍是 a
    // (VSCode AsyncDataTree 刷新后按 identity 恢复焦点),不被暂时卸载永久改成父节点
    it('子变量暂时卸载、重取后仍在 → 仍是该子变量可 Tab 到', async () => {
      await focusChildThenEvaluate({
        obj: { name: 'obj', value: '{a: 1}', variables_reference: 50 },
        children: [{ name: 'a', value: '1', variables_reference: 0 }],
      });
      expect(tabbables()).toEqual([screen.getByRole('treeitem', { name: 'a: 1' })]);
    });
  });
});
