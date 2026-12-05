// @vitest-environment jsdom
// BDD: popout-picker 第 4 条 ——「打开并定位到行」把焦点交给另一窗口里的编辑器:用户入口(搜索结果双击 / Enter、搜索编辑器、
// 终端 ⌘ 单击 file:line、调试面板点栈帧 / 断点、Markdown 链接、转到定义)同 editor-focus-registry 激活编辑器所在窗口;程序来源
//(插件 app.editor.openFile 带行号)定位 / 聚焦,编辑器所在窗口只移到最上层(VSCode moveTop),不激活。第 126 轮 A1 复审:定位到行时
// 只 view.focus(),系统焦点留在原窗口。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  focusWindow: vi.fn(async () => ({ ok: true, data: undefined })),
  popouts: [] as Document[],
}));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    window: { focus: h.focusWindow },
    pluginFsRaw: {
      readForEditor: vi.fn(async (_t: string, p: string) => ({ ok: true, canonicalPath: p, content: 'one\ntwo\n' })),
      releaseEditorPath: vi.fn(async () => ({ ok: true, data: undefined })),
    },
  },
}));
vi.mock('@/shell/dock/popout-documents', async (orig) => ({
  ...(await orig<typeof import('@/shell/dock/popout-documents')>()),
  getPopoutDocuments: () => h.popouts,
  getAnnouncingDocument: () => document,
}));
vi.mock('@/panels/Editor/editor-file-actions', () => ({
  openFileByPath: vi.fn(async (p: string) => ({ ok: true, data: undefined, path: p })),
  openFileWithContent: vi.fn(async () => ({ ok: true, data: false })),
  findPluginOpenedTab: (tabs: readonly { id: string }[], path: string) => tabs.find((t) => t.id === path),
}));
vi.mock('@/panels/Editor/scrollToLine', () => ({ scrollToLine: vi.fn(() => 'applied') }));
vi.mock('@/panels/Editor/markdown-reveal-registry', () => ({
  // 同 MilkdownEditor 的 reveal:定位那一刻求值 focus,随即聚焦
  revealInMarkdown: vi.fn(async (_key: string, target: { focus?: boolean | (() => boolean) }) => {
    if (typeof target.focus === 'function') target.focus();
    return 'applied';
  }),
  markdownViewLine: () => null,
}));

import { coApp, openFileInEditor } from '@/plugins/co-app';
import { createScopedAppController } from '@/plugins/scoped-app';
import { InMemoryPermissionStore } from '@/plugins/testing/in-memory-stores';
import { scrollToLine } from '@/panels/Editor/scrollToLine';
import { useEditorStore } from '@/stores/editor.store';

const view = { id: 'view' };
let win: Window;

/** 编辑器组(活动组)在 popout 子窗里,主窗获焦;活动 tab = path(CodeMirror / Milkdown 由扩展名决定)。 */
function editorInPopout(path: string): void {
  const frame = document.createElement('iframe');
  document.body.appendChild(frame);
  win = frame.contentWindow!;
  win.name = 'popout-1';
  h.popouts = [win.document];
  const groupId = useEditorStore.getState().activeGroupId;
  const root = win.document.createElement('div');
  root.setAttribute('data-editor-panel-root', '');
  root.setAttribute('data-editor-group-id', groupId);
  win.document.body.appendChild(root);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(win.document, 'hasFocus').mockReturnValue(false);
  useEditorStore.setState({
    tabs: [{ id: path, filePath: path, content: 'one\ntwo\n', originalContent: 'one\ntwo\n', dirty: false }],
    activeTabId: path,
    mode: 'edit',
    viewRefs: new Map([[path, view]]),
    waitForViewRef: vi.fn(async () => view),
  } as unknown as Partial<ReturnType<typeof useEditorStore.getState>>);
}

beforeEach(() => {
  h.focusWindow.mockClear();
  vi.mocked(scrollToLine).mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  h.popouts = [];
  document.body.innerHTML = '';
});

describe('4. 打开并定位到行:用户入口激活编辑器所在窗口,程序来源不激活', () => {
  it('终端 ⌘ 单击 file:line / 调试面板点栈帧(宿主 editor.openFile,CodeMirror)→ 定位并聚焦,激活子窗', async () => {
    editorInPopout('/work/a.ts');
    expect(await coApp.editor.openFile('/work/a.ts', { line: 2 })).toEqual({ ok: true, lineApplied: true });
    expect(scrollToLine).toHaveBeenCalledWith(view, 2, undefined, undefined, { source: 'navigation' });
    expect(h.focusWindow).toHaveBeenCalledTimes(1);
    expect(h.focusWindow).toHaveBeenCalledWith({ popoutName: 'popout-1' });
  });

  it('搜索结果双击 / Enter、转到定义(openFileInEditor,Markdown 编辑模式 = Milkdown)→ 激活子窗', async () => {
    editorInPopout('/work/readme.md');
    expect(await openFileInEditor('/work/readme.md', { line: 2 }, { preview: false })).toEqual({ ok: true, lineApplied: true });
    expect(h.focusWindow).toHaveBeenCalledWith({ popoutName: 'popout-1' });
  });

  it('只定位不聚焦(搜索结果单击 = preserveFocus)→ 不激活', async () => {
    editorInPopout('/work/a.ts');
    await openFileInEditor('/work/a.ts', { line: 2 }, { preview: true }, { preserveFocus: true });
    editorInPopout('/work/readme.md');
    await openFileInEditor('/work/readme.md', { line: 2 }, { preview: true }, { preserveFocus: true });
    expect(h.focusWindow).not.toHaveBeenCalled();
  });

  // VSCode 扩展 showTextDocument(preserveFocus 缺省 false)→ openEditor → editorPart.activateGroup → hostService.moveTop(编辑器组
  // 所在窗口):只移到最上层,系统焦点窗口不变(主窗里正在打的字不落进子窗,第 126 轮 A1)。
  it('插件 app.editor.openFile 带行号(经主进程校验读取 / 无权限存储两条路径)→ 定位并聚焦编辑器,子窗只移到最上层(moveTop),不激活', async () => {
    const perms = new InMemoryPermissionStore();
    await perms.grant('com.e2e.open', ['fs']);
    editorInPopout('/work/a.ts');
    const verified = createScopedAppController(coApp, 'com.e2e.open', perms, 'tok').app;
    expect(await verified.editor.openFile('/work/a.ts', { line: 2 })).toEqual({ ok: true, lineApplied: true });
    editorInPopout('/work/readme.md');
    expect(await verified.editor.openFile('/work/readme.md', { line: 2 })).toEqual({ ok: true, lineApplied: true });
    editorInPopout('/work/a.ts');
    const direct = createScopedAppController(coApp, 'com.e2e.open', null, 'tok').app;
    expect(await direct.editor.openFile('/work/a.ts', { line: 2 })).toEqual({ ok: true, lineApplied: true });
    // 照常聚焦(scrollToLine 未带 focus:false)
    expect(scrollToLine).toHaveBeenLastCalledWith(view, 2, undefined, undefined, { source: 'navigation' });
    expect(h.focusWindow).toHaveBeenCalledTimes(3);
    for (const call of h.focusWindow.mock.calls as unknown[][]) expect(call).toEqual([{ popoutName: 'popout-1', mode: 'moveTop' }]);
  });
});
