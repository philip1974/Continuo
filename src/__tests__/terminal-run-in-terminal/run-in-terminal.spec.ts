// @vitest-environment jsdom
// BDD: terminal-run-in-terminal —— 在终端中运行所选文本 / 活动文件(VSCode workbench.action.terminal.runSelectedText /
// runActiveFile)。见同目录 README。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewApi, IDockviewPanel } from 'dockview-react';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';

const h = vi.hoisted(() => ({
  write: vi.fn(async (_id: string, _data: string) => ({ ok: true }) as { ok: boolean }),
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
  prepareTerminalSendText,
} from '@/shell/dock/run-in-terminal';
import { __resetTerminalPanelHandlesForTest, registerTerminalPanelHandles } from '@/panels/Terminal/terminal-panel-handles';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { MENU_COMMAND_IDS } from '../../../electron/shared/window-channels';
import { untitledPath } from '../../../electron/shared/untitled';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';
import { makeSession } from '../dock-reconciler-windowid-filter/fixtures';
import { createDock } from '../dock-terminal-vscode-focus/dock-fixtures';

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
  return { api, editor };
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
