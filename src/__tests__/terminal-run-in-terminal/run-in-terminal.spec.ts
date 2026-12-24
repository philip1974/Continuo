// @vitest-environment jsdom
// BDD: terminal-run-in-terminal —— 在终端中运行所选文本 / 活动文件(VSCode workbench.action.terminal.runSelectedText /
// runActiveFile)。见同目录 README。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewApi, IDockviewPanel } from 'dockview-react';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';

const h = vi.hoisted(() => ({
  write: vi.fn(async (_id: string, _data: string | readonly string[]) => ({ ok: true }) as { ok: boolean }),
  createUserTerminal: vi.fn(async (): Promise<string | null> => 'new-term'),
  notify: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), success: vi.fn() },
}));
vi.mock('@/lib/co-api', () => ({ coApi: { terminal: { write: h.write } } }));
vi.mock('../../shell/dock/create-user-terminal', () => ({
  createUserTerminal: h.createUserTerminal,
  terminalColorFgBg: () => '15;0',
}));
vi.mock('@/notifications/notify', () => ({ notify: h.notify }));

import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
import { t } from '@/i18n';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { trackGroupMru } from '@/shell/dock/group-mru';
import {
  TERMINAL_RUN_ACTIVE_FILE_COMMAND_ID as RUN_FILE,
  TERMINAL_RUN_SELECTED_TEXT_COMMAND_ID as RUN_SELECTION,
  chunkTerminalWrite,
  prepareTerminalSendText,
} from '@/shell/dock/run-in-terminal';
import { TERMINAL_WRITE_MAX_BYTES, TERMINAL_WRITE_MAX_CHUNKS } from '../../../electron/shared/terminal-session-limits';
import { utf8ByteLength } from '../../../electron/shared/utf8-byte-length';
import { __resetTerminalPanelHandlesForTest, registerTerminalPanelHandles } from '@/panels/Terminal/terminal-panel-handles';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { registerConflictDiffMineView } from '@/panels/Editor/conflict-diff-mine-view';
import { useTerminalStore } from '@/stores/terminal.store';
import { MENU_COMMAND_IDS } from '../../../electron/shared/window-channels';
import { untitledPath } from '../../../electron/shared/untitled';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';
import { makeSession } from '../dock-reconciler-windowid-filter/fixtures';
import { createDock, openFakePopout } from '../dock-terminal-vscode-focus/dock-fixtures';

const disposers: { dispose(): void }[] = [];
const views: { tabId: string; view: EditorView }[] = [];

function mountEditor(tabId: string, doc: string, anchor = 0, head = anchor): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({ state: EditorState.create({ doc, selection: EditorSelection.single(anchor, head) }), parent });
  useEditorStore.getState().openTab(createTab(tabId, doc), { groupId: 'editor' });
  useEditorStore.getState().registerView(tabId, view, 'editor');
  views.push({ tabId, view });
  return view;
}

/** 终端面板(params.sessionId)+ 句柄(bracketed paste 状态可设)。 */
function addTerminal(api: DockviewApi, sessionId: string, opts: { bracketed?: boolean; ref?: string; within?: boolean } = {}) {
  const panel = api.addPanel({
    id: `terminal:${sessionId}`,
    component: 'terminal',
    title: sessionId,
    params: { sessionId },
    ...(opts.ref ? { position: { referencePanel: opts.ref, direction: opts.within ? ('within' as const) : ('right' as const) } } : {}),
  });
  registerTerminalPanelHandles(panel.id, {
    focus: () => {},
    openSearch: () => {},
    clear: () => {},
    scroll: () => {},
    clipboard: () => {},
    readText: () => '',
    readViewport: () => null,
    readBracketedPasteMode: () => opts.bracketed === true,
  });
  return panel;
}

function setup() {
  const dock = createDock();
  const api = dock.api as DockviewApi;
  setDockApi(api);
  const editor = api.addPanel({ id: 'editor', component: 'editor', title: 'editor' });
  disposers.push(trackGroupMru(api));
  return { api, editor, dock };
}

const run = (id: string): Promise<void> => coApp.commands.execute(id);
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

beforeAll(() => bootCorePlugins());
afterAll(() => shutdownCorePlugins());
beforeEach(() => {
  __resetTerminalPanelHandlesForTest();
  h.write.mockReset().mockResolvedValue({ ok: true });
  h.createUserTerminal.mockReset().mockResolvedValue('new-term');
  for (const fn of Object.values(h.notify)) fn.mockClear();
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
  useTerminalStore.setState({ sessions: [makeSession('t1'), makeSession('t2'), makeSession('new-term')] });
});
afterEach(() => {
  for (const d of disposers.splice(0)) d.dispose();
  for (const { tabId, view } of views.splice(0)) {
    useEditorStore.getState().unregisterView(tabId, view);
    view.destroy();
  }
  setDockApi(null);
  useTerminalStore.setState({ sessions: [] });
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('1 入口', () => {
  it.each([
    [RUN_SELECTION, 'commands.terminal.run_selected_text.title', ['Run Selected Text In Active Terminal', '在活动终端中运行所选文本', '활성 터미널에서 선택한 텍스트 실행']],
    [RUN_FILE, 'commands.terminal.run_active_file.title', ['Run Active File In Active Terminal', '在活动终端中运行活动文件', '활성 터미널에서 활성 파일 실행']],
  ] as const)('%s:命令面板三语标题、类别终端、无默认键、在应用菜单里', (id, titleKey, titles) => {
    const spec = coApp.commands.get(id);
    expect(spec).toBeDefined();
    expect(spec!.titleKey).toBe(titleKey);
    expect(spec!.categoryKey).toBe('commands.terminal.category');
    expect(spec!.hotkey).toBeUndefined();
    expect([en[titleKey], zh[titleKey], ko[titleKey]]).toEqual(titles);
    expect(MENU_COMMAND_IDS).toContain(id);
  });
});

describe('2 所选文本', () => {
  it('prepareTerminalSendText:换行 → 回车、末尾补回车;bracketed 时包粘贴标记(回车在标记之后)', () => {
    expect(prepareTerminalSendText('a\nb\r\nc', true, false)).toBe('a\rb\rc\r');
    expect(prepareTerminalSendText('a\n', true, false)).toBe('a\r');
    expect(prepareTerminalSendText('a\nb', true, true)).toBe('\x1b[200~a\rb\x1b[201~\r');
    expect(prepareTerminalSendText('x', false, false)).toBe('x');
  });

  it('多行选区原样发出(换行转回车并执行);终端开了 bracketed paste 时作为一次粘贴', async () => {
    const { api } = setup();
    addTerminal(api, 't1', { bracketed: true, ref: 'editor' });
    mountEditor('/w/a.py', 'print(1)\nprint(2)\nprint(3)', 0, 17);
    await run(RUN_SELECTION);
    expect(h.write).toHaveBeenCalledWith('t1', '\x1b[200~print(1)\rprint(2)\x1b[201~\r');
  });

  it('无选区:发光标所在行(去首尾空白);终端没开 bracketed paste 时不包', async () => {
    const { api } = setup();
    addTerminal(api, 't1', { ref: 'editor' });
    mountEditor('/w/a.py', 'x = 1\n    print(x)  \nz', 12);
    await run(RUN_SELECTION);
    expect(h.write).toHaveBeenCalledWith('t1', 'print(x)\r');
  });

  it('没有活动文本编辑器 → 不写、不新建终端', async () => {
    const { api } = setup();
    addTerminal(api, 't1', { ref: 'editor' });
    await run(RUN_SELECTION);
    expect(h.write).not.toHaveBeenCalled();
    expect(h.createUserTerminal).not.toHaveBeenCalled();
  });
});

// 第 268 轮:编辑器组被同 dock 组的面板挡住。设置 / 欢迎 = 编辑器(VSCode 活动编辑器是它们)→ 不执行;终端 / 输出 = 视图 →
// 照常作用于后面的组(dockview 把看不见的面板 DOM 摘下,CodeMirror 视图 dom 不在文档里);冲突比较差异 tab → 「你的版本」一侧
describe('2c 编辑器组被同 dock 组的面板挡住', () => {
  const cover = (api: DockviewApi, component: string, params?: Record<string, unknown>) =>
    api.addPanel({ id: `cover-${component}`, component, title: component, ...(params ? { params } : {}), position: { referencePanel: 'editor', direction: 'within' } });

  it.each(['settings', 'welcome'])('%s 页挡住 → 运行所选文本 / 活动文件都不执行', async (component) => {
    const { api } = setup();
    addTerminal(api, 't1', { ref: 'editor' });
    mountEditor('/w/README.md', '# Title\n', 2);
    cover(api, component);
    await run(RUN_SELECTION);
    await run(RUN_FILE);
    expect(h.write).not.toHaveBeenCalled();
    expect(h.createUserTerminal).not.toHaveBeenCalled();
  });

  it('同组终端在最前、设置页在其后挡着编辑器 → 仍不执行(设置页是该组的活动编辑器)', async () => {
    const { api } = setup();
    mountEditor('/w/a.sh', 'echo hidden');
    cover(api, 'settings');
    addTerminal(api, 't1', { ref: 'editor', within: true });
    expect(api.activePanel?.id).toBe('terminal:t1');
    await run(RUN_SELECTION);
    expect(h.write).not.toHaveBeenCalled();
  });

  // 第 269 轮:重启恢复后面板 MRU 只收入窗口活动面板(另一组的搜索);被挡住按 dock 组正显示的面板判(此前按面板创建顺序
  // 判成没挡住,新建终端执行看不见的文件里的行)
  it('重启恢复(活动面板在另一 dock 组)、设置页挡住 → 不执行、不新建终端', async () => {
    const api = createDock().api as DockviewApi;
    setDockApi(api);
    api.addPanel({ id: 'editor', component: 'editor', title: 'editor' });
    mountEditor('/w/doc.md', '# Title\n## Sec\necho r269restart', 20);
    cover(api, 'settings');
    api.addPanel({ id: 'search', component: 'search', title: 'search', position: { referencePanel: 'editor', direction: 'left' } });
    disposers.push(trackGroupMru(api));
    await run(RUN_SELECTION);
    await run(RUN_FILE);
    expect(h.write).not.toHaveBeenCalled();
    expect(h.createUserTerminal).not.toHaveBeenCalled();
  });

  it.each(['output', 'terminal'])('%s 挡住(编辑器 DOM 已摘下)→ 照常作用于后面的组', async (component) => {
    const { api } = setup();
    addTerminal(api, 't1', { ref: 'editor' });
    const view = mountEditor('/w/a.ts', 'echo r268bprobe', 3);
    view.dom.parentElement!.remove();
    cover(api, component);
    expect(api.getPanel('editor')!.api.isVisible).toBe(false);
    await run(RUN_SELECTION);
    expect(h.write).toHaveBeenCalledWith('t1', 'echo r268bprobe\r');
  });

  it('冲突比较差异 tab 活动 → 运行「你的版本」一侧的选区,活动文件为它比较的文档', async () => {
    const { api } = setup();
    addTerminal(api, 't1', { ref: 'editor' });
    mountEditor('/w/a.sh', 'echo behind');
    const diff = cover(api, 'conflict-diff', { tabId: '/w/a.sh', groupId: 'editor', titleKey: 'x', titleArgs: { name: 'a.sh' } });
    const mine = new EditorView({ state: EditorState.create({ doc: 'echo mine\necho other', selection: EditorSelection.single(0, 9) }) });
    const unregister = registerConflictDiffMineView('/w/a.sh', mine);
    try {
      expect(api.activePanel).toBe(diff);
      await run(RUN_SELECTION);
      expect(h.write).toHaveBeenLastCalledWith('t1', 'echo mine\r');
      await run(RUN_FILE);
      expect(h.write).toHaveBeenLastCalledWith('t1', `/w/a.sh\r`);
    } finally {
      unregister();
      mine.destroy();
    }
  });
});

describe('3 活动文件', () => {
  it('路径按 shell 引号族引用后发送并回车,不经 bracketed paste', async () => {
    const { api } = setup();
    addTerminal(api, 't1', { bracketed: true, ref: 'editor' });
    mountEditor("/w/it's here.py", 'print(1)');
    await run(RUN_FILE);
    expect(h.write).toHaveBeenCalledWith('t1', `'/w/it'\\''s here.py'\r`);
  });

  it('PowerShell:引用后的路径前加调用运算符 &', async () => {
    useTerminalStore.setState({ sessions: [makeSession('t1', { shellFamily: 'powershell' })] });
    const { api } = setup();
    addTerminal(api, 't1', { ref: 'editor' });
    mountEditor('C:\\w\\run me.ps1', 'echo 1');
    await run(RUN_FILE);
    expect(h.write).toHaveBeenCalledWith('t1', `& 'C:\\w\\run me.ps1'\r`);
  });

  it('无标题文件 → 提示只能运行磁盘上的文件,不新建终端、不写', async () => {
    setup();
    mountEditor(untitledPath(1), 'echo 1');
    await run(RUN_FILE);
    expect(h.notify.warn).toHaveBeenCalledWith(t('errors.terminal.run_active_file_no_file'));
    expect(h.createUserTerminal).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
  });

  it('无法安全引用的路径(控制字符)→ 提示,不写', async () => {
    const { api } = setup();
    addTerminal(api, 't1', { ref: 'editor' });
    mountEditor('/w/a\x07.py', 'x');
    await run(RUN_FILE);
    expect(h.notify.warn).toHaveBeenCalledWith(t('errors.terminal.run_path_unrepresentable'));
    expect(h.write).not.toHaveBeenCalled();
  });
});

describe('4 活动终端', () => {
  it('最近使用的运行中终端;已退出的跳过', async () => {
    useTerminalStore.setState({ sessions: [makeSession('t1'), makeSession('t2', { exitCode: 0 })] });
    const { api } = setup();
    const t1 = addTerminal(api, 't1', { ref: 'editor' });
    const t2 = addTerminal(api, 't2', { ref: t1.id });
    t1.api.setActive();
    t2.api.setActive();
    api.getPanel('editor')!.api.setActive();
    mountEditor('/w/a.sh', 'echo hi');
    await run(RUN_SELECTION);
    expect(h.write).toHaveBeenCalledWith('t1', 'echo hi\r');
  });

  it('没有终端 → 新建一个并写入新终端', async () => {
    setup();
    mountEditor('/w/a.sh', 'echo hi');
    await run(RUN_SELECTION);
    expect(h.createUserTerminal).toHaveBeenCalledTimes(1);
    expect(h.write).toHaveBeenCalledWith('new-term', 'echo hi\r');
  });

  it('没有终端时连续触发两次(新建在途)→ 只建一个终端,两次都写进它(边界审计第 120 轮)', async () => {
    let release: (id: string) => void = () => {};
    h.createUserTerminal.mockImplementation(() => new Promise<string | null>((resolve) => (release = resolve)));
    setup();
    mountEditor('/w/a.sh', 'echo hi');
    const first = run(RUN_SELECTION);
    const second = run(RUN_SELECTION);
    await vi.waitFor(() => expect(h.createUserTerminal).toHaveBeenCalled());
    release('new-term');
    await Promise.all([first, second]);
    expect(h.createUserTerminal).toHaveBeenCalledTimes(1);
    expect(h.write.mock.calls).toEqual([
      ['new-term', 'echo hi\r'],
      ['new-term', 'echo hi\r'],
    ]);
    // 新建结束后再触发、仍没有终端 → 重新新建(不复用上一次的结果)
    h.createUserTerminal.mockReset().mockResolvedValue('new-term');
    await run(RUN_SELECTION);
    expect(h.createUserTerminal).toHaveBeenCalledTimes(1);
  });

  it('新建失败 → 不写', async () => {
    h.createUserTerminal.mockResolvedValue(null);
    setup();
    mountEditor('/w/a.sh', 'echo hi');
    await run(RUN_FILE);
    expect(h.write).not.toHaveBeenCalled();
  });

  it('终端被同组别的面板挡住 → 在组里切到它,不激活该组、不换活动面板', async () => {
    const { api, editor } = setup();
    const t1 = addTerminal(api, 't1', { ref: 'editor' });
    const other = api.addPanel({ id: 'other', component: 'x', title: 'other', position: { referencePanel: t1.id, direction: 'within' } });
    editor.api.setActive();
    expect(t1.group.activePanel).toBe(other);
    mountEditor('/w/a.sh', 'echo hi');
    await run(RUN_SELECTION);
    await flush();
    expect(t1.group.activePanel).toBe(t1);
    expect(api.activePanel?.id).toBe('editor');
    expect(api.activeGroup).toBe(editor.group);
  });
  it('终端与活动编辑器同组 → 不切过去(不盖住编辑器)', async () => {
    const { api, editor } = setup();
    const t1 = addTerminal(api, 't1', { ref: 'editor', within: true });
    editor.api.setActive();
    expect(t1.group).toBe(editor.group);
    mountEditor('/w/a.sh', 'echo hi');
    await run(RUN_SELECTION);
    await flush();
    expect(h.write).toHaveBeenCalledWith('t1', 'echo hi\r');
    expect(editor.group.activePanel).toBe(editor);
  });
});

describe('4b 主窗没有终端、终端在 popout 子窗(VSCode getActiveOrCreateInstance 取全局活动终端)', () => {
  it('从主窗运行 → 写入子窗里最近使用的运行中终端,不新建', async () => {
    const { api, dock } = setup();
    addTerminal(api, 't1', { ref: 'editor' });
    await openFakePopout(dock, 'terminal:t1');
    expect(api.getPanel('terminal:t1')!.api.location.type).toBe('popout');
    api.getPanel('editor')!.api.setActive();
    mountEditor('/w/a.sh', 'echo hi');
    await run(RUN_SELECTION);
    expect(h.createUserTerminal).not.toHaveBeenCalled();
    expect(h.write).toHaveBeenCalledWith('t1', 'echo hi\r');
  });

  it('子窗里的终端已退出 → 新建;主窗有运行中终端 → 仍优先主窗的(即使子窗的更近)', async () => {
    useTerminalStore.setState({ sessions: [makeSession('t1', { exitCode: 0 }), makeSession('t2'), makeSession('new-term')] });
    const { api, dock } = setup();
    addTerminal(api, 't1', { ref: 'editor' });
    await openFakePopout(dock, 'terminal:t1');
    api.getPanel('editor')!.api.setActive();
    mountEditor('/w/a.sh', 'echo hi');
    await run(RUN_SELECTION);
    expect(h.write).toHaveBeenLastCalledWith('new-term', 'echo hi\r');

    useTerminalStore.setState({ sessions: [makeSession('t1'), makeSession('t2')] });
    h.createUserTerminal.mockClear();
    const t2 = addTerminal(api, 't2', { ref: 'editor' });
    t2.api.setActive();
    api.getPanel('terminal:t1')!.api.setActive();
    api.getPanel('editor')!.api.setActive();
    await run(RUN_SELECTION);
    expect(h.createUserTerminal).not.toHaveBeenCalled();
    expect(h.write).toHaveBeenLastCalledWith('t2', 'echo hi\r');
  });
});

describe('6 超过单次写入上限:按顺序分块写入(VSCode sendText 不限长度)', () => {
  it('chunkTerminalWrite:按 UTF-8 字节切、只在码点边界切(代理对不拆)、bracketed paste 标记不拆;不超限 → 一块', () => {
    expect(chunkTerminalWrite('echo hi\r')).toEqual(['echo hi\r']);
    expect(chunkTerminalWrite('aaaaaaaaa😀b', 10)).toEqual(['aaaaaaaaa', '😀b']);
    expect(chunkTerminalWrite('aaaaaaa😀', 10)).toEqual(['aaaaaaa', '😀']);
    expect(chunkTerminalWrite('中中中中', 7)).toEqual(['中中', '中中']);
    expect(chunkTerminalWrite('\x1b[200~abcd\x1b[201~\r', 8)).toEqual(['\x1b[200~ab', 'cd\x1b[201~', '\r']);
    expect(chunkTerminalWrite('abcde\x1b[201~', 8)).toEqual(['abcde', '\x1b[201~']);
  });

  it('2.2 MB(多字节)选区:一次写入调用带块数组(每块 ≤ 上限字节、按序拼起来就是整段;粘贴标记只包整体一次);不提示失败', async () => {
    const text = 'echo 中文 ok\n'.repeat(150_000);
    expect(text.length).toBeLessThan(TERMINAL_WRITE_MAX_BYTES);
    expect(utf8ByteLength(text)).toBeGreaterThan(TERMINAL_WRITE_MAX_BYTES);
    const { api } = setup();
    addTerminal(api, 't1', { bracketed: true, ref: 'editor' });
    mountEditor('/w/big.sh', text, 0, text.length);
    await run(RUN_SELECTION);
    // 整段一次 IPC(main 同一次调用里按序写完):逐块 await 的空档里用户按键的写入会插进粘贴内容 / 行首
    expect(h.write).toHaveBeenCalledTimes(1);
    const [id, sent] = h.write.mock.calls[0]!;
    expect(id).toBe('t1');
    expect(Array.isArray(sent)).toBe(true);
    const chunks = sent as readonly string[];
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(utf8ByteLength(chunk)).toBeLessThanOrEqual(TERMINAL_WRITE_MAX_BYTES);
    const joined = chunks.join('');
    expect(joined).toBe(prepareTerminalSendText(text, true, true));
    expect(joined.split('\x1b[200~')).toHaveLength(2);
    expect(joined.split('\x1b[201~')).toHaveLength(2);
    expect(h.notify.error).not.toHaveBeenCalled();
  });

  it('多块写入失败 → 提示失败', async () => {
    h.write.mockResolvedValueOnce({ ok: false });
    const text = 'x'.repeat(TERMINAL_WRITE_MAX_BYTES + 10);
    const { api } = setup();
    addTerminal(api, 't1', { ref: 'editor' });
    mountEditor('/w/big.sh', text, 0, text.length);
    await run(RUN_SELECTION);
    expect(h.write).toHaveBeenCalledTimes(1);
    expect(h.notify.error).toHaveBeenCalledWith(t('errors.terminal.run_write_failed'));
  });

  it(`超过块数上限(${TERMINAL_WRITE_MAX_CHUNKS} 块 ≈ 64 MB)→ 提示所选文本太大,不写`, async () => {
    const line = `${'x'.repeat(99)}\n`;
    const text = line.repeat(Math.ceil((TERMINAL_WRITE_MAX_CHUNKS * TERMINAL_WRITE_MAX_BYTES + 1) / line.length));
    const { api } = setup();
    addTerminal(api, 't1', { ref: 'editor' });
    mountEditor('/w/huge.sh', text, 0, text.length);
    await run(RUN_SELECTION);
    expect(h.write).not.toHaveBeenCalled();
    expect(h.notify.error).toHaveBeenCalledWith(t('errors.terminal.run_text_too_large'));
  });

  it('超过块数上限且没有运行中终端 → 只提示所选文本太大,不新建终端(不切出空终端盖住编辑器)、不写', async () => {
    const line = `${'x'.repeat(99)}\n`;
    const text = line.repeat(Math.ceil((TERMINAL_WRITE_MAX_CHUNKS * TERMINAL_WRITE_MAX_BYTES + 1) / line.length));
    setup();
    mountEditor('/w/huge.sh', text, 0, text.length);
    await run(RUN_SELECTION);
    expect(h.createUserTerminal).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
    expect(h.notify.error).toHaveBeenCalledWith(t('errors.terminal.run_text_too_large'));
  });

  it('多块但未超块数上限且没有运行中终端 → 照常新建终端并整段写入', async () => {
    const text = 'x'.repeat(TERMINAL_WRITE_MAX_BYTES * 2);
    setup();
    mountEditor('/w/big.sh', text, 0, text.length);
    await run(RUN_SELECTION);
    expect(h.createUserTerminal).toHaveBeenCalledTimes(1);
    expect(h.write).toHaveBeenCalledTimes(1);
    const [id, sent] = h.write.mock.calls[0]!;
    expect(id).toBe('new-term');
    expect((sent as readonly string[]).join('')).toBe(prepareTerminalSendText(text, true, false));
    expect(h.notify.error).not.toHaveBeenCalled();
  });
});

describe('5 写入失败', () => {
  it.each([
    ['ok:false', () => h.write.mockResolvedValue({ ok: false })],
    ['IPC reject', () => h.write.mockRejectedValue(new Error('x'))],
  ])('%s → 提示,不切面板', async (_n, arrange) => {
    arrange();
    const { api, editor } = setup();
    const t1 = addTerminal(api, 't1', { ref: 'editor' });
    const other: IDockviewPanel = api.addPanel({ id: 'other', component: 'x', title: 'other', position: { referencePanel: t1.id, direction: 'within' } });
    editor.api.setActive();
    mountEditor('/w/a.sh', 'echo hi');
    await run(RUN_SELECTION);
    expect(h.notify.error).toHaveBeenCalledWith(t('errors.terminal.run_write_failed'));
    expect(t1.group.activePanel).toBe(other);
  });
});
