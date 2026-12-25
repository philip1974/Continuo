// @vitest-environment jsdom
// BDD: workbench-missing-commands §2 —— 全部保存(workbench.action.files.saveAll,mac ⌥⌘S):所有编辑器组里的脏文件 tab
// 逐个交给所在组的面板保存,失败处理同 ⌘S;一次最多弹一个确认框。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const writeBack = vi.hoisted(() => vi.fn());
vi.mock('../../panels/Editor/editor-writeback-registry', async (orig) => ({
  ...(await orig<object>()),
  flushEditorWriteBacks: writeBack,
}));

import {
  editorCommandSpecs,
  registerEditorPanelActions,
  saveAllEditors,
  SAVE_ALL_COMMAND_ID,
  type EditorPanelActions,
} from '@/panels/Editor/editor-commands';
import { createTab, groupActiveTabIdOf, useEditorStore } from '@/stores/editor.store';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';

const st = () => useEditorStore.getState();
const dirtyTab = (p: string) => ({ ...createTab(p, 'old'), content: 'new', dirty: true });
const disposers: (() => void)[] = [];

function panel(groupId: string, prompts: readonly string[] = []): EditorPanelActions['saveTabForSaveAll'] & ReturnType<typeof vi.fn> {
  const saveTabForSaveAll = vi.fn(async (id: string, allowPrompt: boolean) => allowPrompt && prompts.includes(id));
  disposers.push(
    registerEditorPanelActions({ save: vi.fn(), saveAs: vi.fn(), closeActiveTab: () => false, closeTabs: vi.fn(), saveTabForSaveAll, confirmRevertLosingUndo: async () => true, confirmCloseDocs: async () => true }, groupId),
  );
  return saveTabForSaveAll as never;
}

beforeEach(() => {
  writeBack.mockReset();
  useEditorStore.setState({
    tabs: [dirtyTab('/w/a.ts'), createTab('/w/clean.ts', 'x'), dirtyTab('/w/b.ts'), { ...dirtyTab('/w/pic.png') }],
    activeTabId: '/w/a.ts',
    groups: [
      { id: 'editor', tabIds: ['/w/a.ts', '/w/clean.ts', '/w/pic.png'], activeTabId: '/w/a.ts' },
      { id: 'editor:2', tabIds: ['/w/b.ts'], activeTabId: '/w/b.ts' },
    ],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
});
afterEach(() => {
  for (const d of disposers.splice(0)) d();
});

describe('命令', () => {
  it('id 同 VSCode;mac ⌥⌘S,Windows / Linux 无默认键(VSCode 是组合键 Ctrl+K S);三语标题', () => {
    const mac = editorCommandSpecs('mac').find((c) => c.id === SAVE_ALL_COMMAND_ID)!;
    expect(SAVE_ALL_COMMAND_ID).toBe('workbench.action.files.saveAll');
    expect(mac.hotkey).toBe('mod+alt+s');
    expect(editorCommandSpecs('other').find((c) => c.id === SAVE_ALL_COMMAND_ID)!.hotkey).toBeUndefined();
    expect(mac.titleKey).toBe('commands.file.save_all.title');
    for (const locale of [en, zh, ko]) expect(locale['commands.file.save_all.title']).toBeTruthy();
  });
});

describe('saveAllEditors', () => {
  it('先回写编辑器里未上抛的输入;每个脏 tab 交给所在组的面板;干净 / 图片 tab 不保存', async () => {
    const main = panel('editor');
    const second = panel('editor:2');
    await saveAllEditors();
    expect(writeBack).toHaveBeenCalledTimes(1);
    expect(writeBack.mock.invocationCallOrder[0]).toBeLessThan(main.mock.invocationCallOrder[0]!);
    expect(main.mock.calls.map((c) => c[0])).toEqual(['/w/a.ts']);
    expect(second.mock.calls.map((c) => c[0])).toEqual(['/w/b.ts']);
  });

  it('一次全部保存最多弹一个确认框:弹过之后其余 tab 的确认类失败只提示', async () => {
    const main = panel('editor', ['/w/a.ts']);
    const second = panel('editor:2', ['/w/b.ts']);
    await saveAllEditors();
    expect(main).toHaveBeenCalledWith('/w/a.ts', true, true);
    expect(second).toHaveBeenCalledWith('/w/b.ts', false, true);
  });

  // 第 327 轮 B 组:此前按 tab 顺序逐个保存,取消一个无标题文件的另存为后后面的仍逐个弹框,弹框前也不切到该文件。
  // VSCode editorService.save:先保存有路径的文件,再逐个处理无标题文件 —— 每个先 openEditor 让用户看到内容再弹框,失败 / 取消即 break。
  describe('无标题文件:有路径的先保存;逐个先切到该 tab 再另存为;取消 / 失败中止其余', () => {
    const U1 = 'untitled:Untitled-1';
    const U2 = 'untitled:Untitled-2';
    beforeEach(() => {
      useEditorStore.setState({
        tabs: [dirtyTab(U1), dirtyTab('/w/a.ts'), dirtyTab('/w/b.ts'), dirtyTab(U2)],
        activeTabId: '/w/a.ts',
        groups: [
          { id: 'editor', tabIds: [U1, '/w/a.ts'], activeTabId: '/w/a.ts' },
          { id: 'editor:2', tabIds: ['/w/b.ts', U2], activeTabId: '/w/b.ts' },
        ],
        activeGroupId: 'editor',
      });
    });
    const order: string[] = [];
    const activeWhenAsked: string[] = [];
    function panelWithSaveAs(groupId: string, picked: (id: string) => string | null) {
      const saveTabForSaveAll = vi.fn(async (id: string) => {
        order.push(`save ${id}`);
        return false;
      });
      const saveAs = vi.fn(async (id?: string) => {
        order.push(`saveAs ${id ?? ''}`);
        activeWhenAsked.push(String(groupActiveTabIdOf(st(), groupId)));
        return picked(id ?? '');
      });
      disposers.push(
        registerEditorPanelActions({ save: vi.fn(), saveAs, closeActiveTab: () => false, closeTabs: vi.fn(), saveTabForSaveAll, confirmRevertLosingUndo: async () => true, confirmCloseDocs: async () => true }, groupId),
      );
      return { saveTabForSaveAll, saveAs };
    }
    beforeEach(() => {
      order.length = 0;
      activeWhenAsked.length = 0;
    });

    it('取消第一个无标题文件的另存为 → 中止,后面的无标题文件不再弹框;有路径的文件已先保存;弹框时该 tab 是所在组的活动 tab', async () => {
      const main = panelWithSaveAs('editor', () => null);
      const second = panelWithSaveAs('editor:2', () => '/w/u2.txt');
      await saveAllEditors();
      expect(order).toEqual(['save /w/a.ts', 'save /w/b.ts', `saveAs ${U1}`]);
      expect(main.saveTabForSaveAll).not.toHaveBeenCalledWith(U1, expect.anything(), expect.anything());
      expect(second.saveAs).not.toHaveBeenCalled();
      expect(activeWhenAsked).toEqual([U1]);
      expect(st().activeGroupId).toBe('editor');
    });

    it('另存成功 → 接着处理下一个无标题文件(先切到它所在组的该 tab)', async () => {
      panelWithSaveAs('editor', () => '/w/u1.txt');
      panelWithSaveAs('editor:2', () => null);
      await saveAllEditors();
      expect(order).toEqual(['save /w/a.ts', 'save /w/b.ts', `saveAs ${U1}`, `saveAs ${U2}`]);
      expect(activeWhenAsked).toEqual([U1, U2]);
    });
  });

  it('没有脏 tab / 没有编辑器面板 → 无操作', async () => {
    useEditorStore.setState({ tabs: st().tabs.map((t) => ({ ...t, dirty: false })) });
    const main = panel('editor');
    await saveAllEditors();
    expect(main).not.toHaveBeenCalled();
    for (const d of disposers.splice(0)) d();
    useEditorStore.setState({ tabs: [dirtyTab('/w/a.ts')] });
    await expect(saveAllEditors()).resolves.toBeUndefined();
  });
});
