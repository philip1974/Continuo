// @vitest-environment jsdom
// 停下时自动定位:用户自己的调试操作引起的停下 → 焦点进停止位置编辑器(VSCode focusEditorOnBreak);agent 引起的 → 不抢焦点、
// 不盖住焦点所在的面板 / 编辑器(改投另一个编辑器组后台打开,或不打开);因断点停下时显示调试视图;只定位最新一停;快照恢复的停点不定位。
// 调试视图是侧栏型面板(不和编辑器同组)。见同目录 README。
import { afterEach, describe, expect, it, vi } from 'vitest';

type Stack = { ok: true; data: { frames: Array<{ id: number; name: string; source_path?: string; line: number }>; scopes: [] } };
const h = vi.hoisted(() => ({
  events: [] as Array<(event: unknown) => void>,
  stacks: [] as Array<(value: Stack) => void>,
  subscribeData: { sessions: [] as unknown[] },
  openFileInEditor: vi.fn(async () => ({ ok: true, lineApplied: true })),
  openFileByPath: vi.fn(async () => ({ ok: true, data: undefined })),
  revealPanel: vi.fn(),
  control: vi.fn(async () => ({ ok: true, data: {} })),
  focusWindow: vi.fn(async () => ({ ok: true, data: undefined })),
  dockApi: null as unknown,
}));

vi.mock('../../lib/co-api', () => ({
  coApi: {
    window: { focus: h.focusWindow },
    debug: {
      onEvent: vi.fn((cb: (event: unknown) => void) => {
        h.events.push(cb);
        return () => undefined;
      }),
      subscribe: vi.fn(async () => ({ ok: true, data: h.subscribeData })),
      getStack: vi.fn(() => new Promise<Stack>((resolve) => h.stacks.push(resolve))),
      control: h.control,
    },
  },
}));
vi.mock('@/plugins/co-app', () => ({ openFileInEditor: h.openFileInEditor }));
vi.mock('@/shell/dock/dock-panel-actions', () => ({
  revealPanelOfTypeWithoutFocus: h.revealPanel,
  dockPanelContaining: (api: { panels: FakePanel[] }, el: Element | null) =>
    el === null || el === document.body ? undefined : api.panels.find((p) => p.view.content.element.contains(el)),
}));
vi.mock('@/shell/dock/dock-api-ref', () => ({ getDockApi: () => h.dockApi }));
vi.mock('@/panels/Editor/editor-file-actions', () => ({ openFileByPath: h.openFileByPath }));

interface FakeGroup {
  activePanel: FakePanel | undefined;
}
interface FakePanel {
  readonly id: string;
  readonly group: FakeGroup;
  readonly view: { readonly content: { readonly element: HTMLElement } };
}

/** 假 dock:groups = 每个 dock 组的面板 id(首个为该组显示的面板)。返回各面板的内容元素。 */
function fakeDock(groups: readonly (readonly string[])[]): Record<string, HTMLElement> {
  const panels: FakePanel[] = [];
  const elements: Record<string, HTMLElement> = {};
  for (const ids of groups) {
    const group: FakeGroup = { activePanel: undefined };
    for (const id of ids) {
      const element = document.createElement('div');
      const input = document.createElement('textarea');
      element.append(input);
      document.body.append(element);
      elements[id] = element;
      const panel = { id, group, view: { content: { element } } };
      group.activePanel ??= panel;
      panels.push(panel);
    }
  }
  h.dockApi = { panels, getPanel: (id: string) => panels.find((p) => p.id === id) };
  return elements;
}

import { startDebugAutoReveal } from '../../panels/Debug/debug-auto-reveal';
import { isWindowActivationSuppressed, withoutWindowActivation } from '../../shell/dock/main-window-focus';
import { trackPopoutDocuments } from '../../shell/dock/popout-documents';
import { resetDebugStoreForTest, startDebugStoreSync, useDebugStore } from '../../stores/debug.store';
import { useEditorStore } from '../../stores/editor.store';
import { isSidePanelId, isSidePanelType, sidePanelAddPosition, SIDE_PANEL_POSITION } from '../../shell/dock/side-panel';
import { flushMicrotasks } from '../_helpers/async';

let stop: (() => void) | null = null;

afterEach(() => {
  stop?.();
  stop = null;
  resetDebugStoreForTest();
  h.events = [];
  h.stacks = [];
  h.subscribeData = { sessions: [] };
  h.dockApi = null;
  useEditorStore.setState({ groups: [{ id: 'editor', tabIds: [], activeTabId: null }], activeGroupId: 'editor' });
  document.body.replaceChildren();
  vi.restoreAllMocks(); // document.hasFocus 的 spy
  vi.clearAllMocks();
});

const stack = (file: string | undefined, line: number): Stack => ({
  ok: true,
  data: { frames: [{ id: 1, name: 'f', ...(file !== undefined ? { source_path: file } : {}), line }], scopes: [] },
});

function start(): (event: unknown) => void {
  startDebugStoreSync();
  stop = startDebugAutoReveal();
  return h.events[0]!;
}

describe('停下时自动定位', () => {
  it('因断点停下:栈帧到达后显示调试视图(不聚焦)并以预览方式打开停止位置、不抢焦点', async () => {
    const emit = start();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    expect(h.openFileInEditor).not.toHaveBeenCalled(); // 等栈帧
    h.stacks[0]!(stack('/repo/app.js', 12));
    await flushMicrotasks();
    expect(h.revealPanel).toHaveBeenCalledWith('debug', { keepFocusedVisible: true });
    expect(h.openFileInEditor).toHaveBeenCalledWith(
      '/repo/app.js',
      { line: 12 },
      { preview: true },
      { clampToDocument: true, preserveFocus: true },
    );
  });

  it('单步 / 暂停停下:定位位置,但不打开调试视图(VSCode openOnDebugBreak 只在断点时)', async () => {
    const emit = start();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'step' });
    h.stacks[0]!(stack('/repo/app.js', 13));
    await flushMicrotasks();
    expect(h.openFileInEditor).toHaveBeenCalledTimes(1);
    expect(h.revealPanel).not.toHaveBeenCalled();
  });

  it('快速连续停下:旧停的栈帧迟到不定位,只定位最新一停;继续运行后到达的不定位', async () => {
    const emit = start();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'step' });
    emit({ type: 'continued', sessionId: 's1' });
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 2, reason: 'step' });
    h.stacks[1]!(stack('/repo/app.js', 20));
    await flushMicrotasks();
    h.stacks[0]!(stack('/repo/app.js', 10));
    await flushMicrotasks();
    expect(h.openFileInEditor).toHaveBeenCalledTimes(1);
    expect(h.openFileInEditor).toHaveBeenCalledWith('/repo/app.js', { line: 20 }, expect.anything(), expect.anything());

    emit({ type: 'stopped', sessionId: 's1', stopSeq: 3, reason: 'step' });
    emit({ type: 'continued', sessionId: 's1' });
    h.stacks[2]!(stack('/repo/app.js', 30));
    await flushMicrotasks();
    expect(h.openFileInEditor).toHaveBeenCalledTimes(1);
  });

  it('无源码路径 / 非绝对路径的首帧不打开;subscribe 快照恢复的停点不定位', async () => {
    h.subscribeData = { sessions: [{ session_id: 's0', breakpointsBySource: [], stop: { stopSeq: 4, reason: 'breakpoint' } }] };
    const emit = start();
    await flushMicrotasks();
    h.stacks[0]!(stack('/repo/restored.js', 1));
    await flushMicrotasks();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    h.stacks[1]!(stack('node:internal/timers', 5));
    await flushMicrotasks();
    expect(h.openFileInEditor).not.toHaveBeenCalled();
  });

  it('打开期间焦点被挪到编辑器 → 还给原来的元素(用户正在别处打字)', async () => {
    const input = document.createElement('input');
    const editor = document.createElement('div');
    editor.className = 'cm-editor';
    const content = document.createElement('div');
    content.tabIndex = 0;
    editor.append(content);
    document.body.append(input, editor);
    input.focus();
    h.openFileInEditor.mockImplementationOnce(async () => {
      content.focus();
      return { ok: true, lineApplied: true };
    });
    const emit = start();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    h.stacks[0]!(stack('/repo/app.js', 2));
    await flushMicrotasks();
    await flushMicrotasks();
    expect(document.activeElement).toBe(input);
    document.body.replaceChildren();
  });
});

describe('用户自己的调试操作引起的停下(VSCode debug.focusEditorOnBreak)', () => {
  it('F10 / 工具栏单步后的停下:打开停止位置并把焦点交给编辑器(不带 preserveFocus);调试视图照常显示(可换组内 tab)', async () => {
    const emit = start();
    void useDebugStore.getState().control('s1', 'stepOver');
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint', byUser: true });
    h.stacks[0]!(stack('/repo/app.js', 7));
    await flushMicrotasks();
    expect(h.openFileInEditor).toHaveBeenCalledWith('/repo/app.js', { line: 7 }, { preview: true }, { clampToDocument: true });
    expect(h.revealPanel).toHaveBeenCalledWith('debug', undefined);
  });

  // DAP 行号未知(line = 0):夹取沿用「转到行」≤ 0 从文末倒数,此前跳到末行;落在第 1 行(同后台组定位)
  it('停止位置行号为 0 → 打开到第 1 行(用户 / agent 停下都是)', async () => {
    const emit = start();
    void useDebugStore.getState().control('s1', 'stepOver');
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint', byUser: true });
    h.stacks[0]!(stack('/repo/app.js', 0));
    await flushMicrotasks();
    expect(h.openFileInEditor).toHaveBeenCalledWith('/repo/app.js', { line: 1 }, { preview: true }, { clampToDocument: true });
  });

  // VSCode debugSession handleStop:focusStackFrame(preserveFocus = !focusEditorOnBreak = false)→ 打开编辑器、激活其编辑器组
  //(editorPart.activateGroup → hostService.moveTop);Continuo 的用户入口激活 = 系统焦点给编辑器所在窗口(popout-picker 第 3 条)。
  it('用户单步后的停下按用户来源打开:编辑器在另一窗口时激活该窗口(BDD popout-picker 第 5 条)', async () => {
    let suppressed: boolean | null = null;
    h.openFileInEditor.mockImplementationOnce(async () => {
      suppressed = isWindowActivationSuppressed();
      return { ok: true, lineApplied: true };
    });
    const emit = start();
    void useDebugStore.getState().control('s1', 'stepOver');
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'step', byUser: true });
    h.stacks[0]!(stack('/repo/app.js', 7));
    await flushMicrotasks();
    expect(suppressed).toBe(false);
  });

  // VSCode debug.focusWindowOnBreak(默认 true):getActiveWindow().document.hasFocus() 为假(本应用没有任何窗口获焦)→
  // hostService.focus(mainWindow, { mode: FocusMode.Force })。
  it('用户引起的停下(单步 / 继续后命中断点)时本应用没有窗口获焦 → 强制激活主窗(mode=force);已有窗口获焦 → 不请求', async () => {
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const emit = start();
    void useDebugStore.getState().control('s1', 'continue');
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint', byUser: true });
    h.stacks[0]!(stack('/repo/app.js', 7));
    await flushMicrotasks(10);
    expect(h.focusWindow).toHaveBeenCalledTimes(1);
    expect(h.focusWindow).toHaveBeenCalledWith({ mode: 'force' });
    expect(h.focusWindow.mock.invocationCallOrder[0]!).toBeGreaterThan(h.openFileInEditor.mock.invocationCallOrder[0]!);

    hasFocus.mockReturnValue(true);
    emit({ type: 'continued', sessionId: 's1' });
    void useDebugStore.getState().control('s1', 'stepOver');
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 2, reason: 'step', byUser: true });
    h.stacks[1]!(stack('/repo/app.js', 8));
    await flushMicrotasks(10);
    expect(h.openFileInEditor).toHaveBeenCalledTimes(2);
    expect(h.focusWindow).toHaveBeenCalledTimes(1);
  });

  it('非用户引起的停下(agent 驱动)不抢窗口:应用不在前台也不激活,打开停止位置时不激活编辑器所在窗口(刻意差异)', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    let suppressed: boolean | null = null;
    h.openFileInEditor.mockImplementationOnce(async () => {
      suppressed = isWindowActivationSuppressed();
      return { ok: true, lineApplied: true };
    });
    const emit = start();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    h.stacks[0]!(stack('/repo/app.js', 7));
    await flushMicrotasks(10);
    expect(h.openFileInEditor).toHaveBeenCalledTimes(1);
    expect(suppressed).toBe(true);
    expect(isWindowActivationSuppressed()).toBe(false);
    expect(h.focusWindow).not.toHaveBeenCalled();
  });

  // 第 127 轮 A1 复审:第三方插件 app.commands.execute('workbench.action.debug.stepOver') 等(scoped-app 包 withoutWindowActivation)
  // 此前也登记为用户操作,停下时可能 force + app.focus({ steal: true }) 从别的应用抢走焦点。
  it('程序来源(插件执行调试命令)发出的操作:下一停不算用户的,不激活 / 不强制激活窗口;盖掉此前未兑现的用户操作', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    let suppressed: boolean | null = null;
    h.openFileInEditor.mockImplementationOnce(async () => {
      suppressed = isWindowActivationSuppressed();
      return { ok: true, lineApplied: true };
    });
    const emit = start();
    withoutWindowActivation(() => void useDebugStore.getState().control('s1', 'stepOver'));
    void useDebugStore.getState().control('s1', 'continue');
    // 来源随操作发给 main(停下归因在 main,见 debug-service-user-controls 的「停下归因」各条)
    expect(h.control.mock.calls).toEqual([
      [{ sessionId: 's1', action: 'stepOver', byUser: false }],
      [{ sessionId: 's1', action: 'continue', byUser: true }],
    ]);
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'step' });
    expect(useDebugStore.getState().lastLiveStop?.byUser).toBe(false);
    h.stacks[0]!(stack('/repo/app.js', 7));
    await flushMicrotasks(10);
    expect(suppressed).toBe(true);
    expect(h.focusWindow).not.toHaveBeenCalled();
  });

  // 第 128 / 129 轮:渲染端按「收到停下时还有哪些未兑现的登记」猜,发送失败 / 第一停处理前已发出的下一次都会猜错。
  it('是否用户引起只看 main 随停下事件带回的 byUser,不按渲染端自己发过的操作推断', async () => {
    const emit = start();
    await useDebugStore.getState().control('s1', 'pause');
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'pause' });
    expect(useDebugStore.getState().lastLiveStop?.byUser).toBe(false);
    emit({ type: 'continued', sessionId: 's1' });
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 2, reason: 'breakpoint', byUser: true });
    expect(useDebugStore.getState().lastLiveStop?.byUser).toBe(true);
    emit({ type: 'continued', sessionId: 's1' });
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 3, reason: 'breakpoint', byUser: 'yes' });
    expect(useDebugStore.getState().lastLiveStop?.byUser).toBe(false);
  });

  // 第 129 轮 A2:第一次 F10 引起的第一停还没在渲染端处理,第二次 F10(按住自动重复 / 界面线程忙)已发出,main 在第一停之后才收到、
  // 照常单步引起第二停。此前渲染端在第一停时清空全部登记 → 第二停不算用户的。
  it('两次单步都成功、第一停处理前第二次已发出 → 两停都算用户的', async () => {
    const emit = start();
    await Promise.all([
      useDebugStore.getState().control('s1', 'stepOver'),
      useDebugStore.getState().control('s1', 'stepOver'),
    ]);
    emit({ type: 'continued', sessionId: 's1' });
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'step', byUser: true });
    expect(useDebugStore.getState().lastLiveStop?.byUser).toBe(true);
    emit({ type: 'continued', sessionId: 's1' });
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 2, reason: 'step', byUser: true });
    expect(useDebugStore.getState().lastLiveStop?.byUser).toBe(true);
  });
});

describe('agent 引起的停下不盖住用户焦点所在的面板 / 编辑器', () => {
  it('用户正在活动编辑器组里打字、没有别的编辑器组:不打开(lib.js 不被换下,焦点留在原处)', async () => {
    const el = fakeDock([['editor'], ['terminal-1']]);
    const typing = el.editor!.querySelector('textarea')!;
    typing.focus();
    const emit = start();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    h.stacks[0]!(stack('/repo/app.js', 3));
    await flushMicrotasks();
    expect(h.openFileInEditor).not.toHaveBeenCalled();
    expect(h.openFileByPath).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(typing);
  });

  it('终端与编辑器在同一 dock 组、焦点在终端:不打开(「编辑器」面板不盖住终端)', async () => {
    const el = fakeDock([['terminal-1', 'editor']]);
    el['terminal-1']!.querySelector('textarea')!.focus();
    const emit = start();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'step' });
    h.stacks[0]!(stack('/repo/app.js', 3));
    await flushMicrotasks();
    expect(h.openFileInEditor).not.toHaveBeenCalled();
    expect(h.openFileByPath).not.toHaveBeenCalled();
  });

  it('会盖住时改投另一个正在显示、不与焦点面板同组的编辑器组,后台打开(不换活动组、不聚焦)', async () => {
    useEditorStore.setState({
      groups: [
        { id: 'editor', tabIds: [], activeTabId: null },
        { id: 'editor:2', tabIds: [], activeTabId: null },
        { id: 'editor:3', tabIds: [], activeTabId: null },
      ],
      activeGroupId: 'editor',
    });
    // editor:2 与焦点所在的 editor 同一 dock 组(被盖着)→ 跳过;editor:3 在另一个 dock 组且正显示 → 选它
    const el = fakeDock([['editor', 'editor:2'], ['editor:3']]);
    el.editor!.querySelector('textarea')!.focus();
    const emit = start();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'breakpoint' });
    h.stacks[0]!(stack('/repo/app.js', 3));
    await flushMicrotasks();
    expect(h.openFileInEditor).not.toHaveBeenCalled();
    expect(h.openFileByPath).toHaveBeenCalledWith('/repo/app.js', expect.anything(), {
      preview: true,
      groupId: 'editor:3',
      requestFocus: false,
    });
    expect(useEditorStore.getState().activeGroupId).toBe('editor');
  });

  it('焦点所在面板与活动编辑器组不同组:照旧在活动组打开(不抢焦点)', async () => {
    const el = fakeDock([['editor'], ['terminal-1']]);
    el['terminal-1']!.querySelector('textarea')!.focus();
    const emit = start();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'step' });
    h.stacks[0]!(stack('/repo/app.js', 3));
    await flushMicrotasks();
    expect(h.openFileInEditor).toHaveBeenCalledWith(
      '/repo/app.js',
      { line: 3 },
      { preview: true },
      { clampToDocument: true, preserveFocus: true },
    );
  });

  it('用户在 popout 子窗的活动编辑器组里打字(主窗焦点残留在 body):按获焦窗口判断 → 不打开,焦点与输入留在子窗', async () => {
    const el = fakeDock([['editor'], ['terminal-1']]);
    // 活动编辑器组的面板内容挪进子窗文档(dockview popout 把组 DOM 移进子窗)
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const childDoc = frame.contentDocument!;
    childDoc.body.append(childDoc.adoptNode(el.editor!));
    const popouts = trackPopoutDocuments({
      groups: [
        {
          api: {
            location: { type: 'popout', getWindow: () => frame.contentWindow },
            onDidLocationChange: () => ({ dispose: () => undefined }),
          },
        },
      ],
      onDidAddGroup: () => ({ dispose: () => undefined }),
      onDidRemoveGroup: () => ({ dispose: () => undefined }),
    } as never);
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    vi.spyOn(childDoc, 'hasFocus').mockReturnValue(true);
    const typing = el.editor!.querySelector('textarea')!;
    typing.focus();
    expect(childDoc.activeElement).toBe(typing);
    (document.activeElement as HTMLElement | null)?.blur();
    const emit = start();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'step' });
    h.stacks[0]!(stack('/repo/app.js', 3));
    await flushMicrotasks();
    popouts.dispose();
    expect(h.openFileInEditor).not.toHaveBeenCalled();
    expect(h.openFileByPath).not.toHaveBeenCalled();
    expect(childDoc.activeElement).toBe(typing);
  });

  it('焦点仍丢到了 body(原元素被卸载)→ 交给停止位置的编辑器,不让按键落空', async () => {
    const el = fakeDock([['editor'], ['terminal-1']]);
    const typing = el['terminal-1']!.querySelector('textarea')!;
    typing.focus();
    const stopEditor = document.createElement('div');
    stopEditor.tabIndex = -1;
    document.body.append(stopEditor);
    const focus = vi.fn(() => stopEditor.focus());
    useEditorStore.setState({ activeTabId: 't1', viewRefs: new Map([['t1', { focus } as never]]) });
    h.openFileInEditor.mockImplementationOnce(async () => {
      typing.remove();
      return { ok: true, lineApplied: true };
    });
    const emit = start();
    emit({ type: 'stopped', sessionId: 's1', stopSeq: 1, reason: 'step' });
    h.stacks[0]!(stack('/repo/app.js', 3));
    await flushMicrotasks();
    await flushMicrotasks();
    expect(focus).toHaveBeenCalled();
    expect(document.activeElement).toBe(stopEditor);
    useEditorStore.setState({ activeTabId: null, viewRefs: new Map() });
  });
});

describe('调试视图是侧栏型面板', () => {
  it('debug / debug-<n> 是侧栏面板;新建落点:已有侧栏组 → 加进去,否则最左侧', () => {
    expect(isSidePanelId('debug-3')).toBe(true);
    expect(isSidePanelId('debug')).toBe(true);
    expect(isSidePanelId('debugger-x')).toBe(false);
    expect(isSidePanelType('debug')).toBe(true);
    const sideGroup = { api: { location: { type: 'grid' } }, panels: [{ id: 'search' }] };
    const editorGroup = { api: { location: { type: 'grid' } }, panels: [{ id: 'editor' }] };
    expect(sidePanelAddPosition({ groups: [editorGroup, sideGroup] } as never)).toEqual({
      referenceGroup: sideGroup,
      direction: 'within',
    });
    expect(sidePanelAddPosition({ groups: [editorGroup] } as never)).toBe(SIDE_PANEL_POSITION);
  });
});
