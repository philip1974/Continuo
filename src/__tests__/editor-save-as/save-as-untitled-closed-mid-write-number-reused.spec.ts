// @vitest-environment jsdom
// BDD: editor-save-as / 无标题文件另存为写盘期间该 tab 被关(不保存)、随后 ⌘N 复用了同一编号 → 写盘回报不得把新建的无标题 tab
// 换成目标文件:新 Untitled-1 保持无标题、内容与脏标记不变,目标文件不开出 tab(源 tab 已关,关掉的编辑器不复活)。
// VSCode:另存为按编辑器输入对象替换(editorService.save → replaceEditors 只替换发起另存为的那个 UntitledTextEditorInput),
// 关闭后新建的 Untitled-1 是另一个输入,不受影响。现状:写盘回来按 id 'untitled:Untitled-1' 查 tab,查到新建的那个并把它
// retarget 到 /work/a.txt、基线记成旧内容 —— 新无标题 tab 消失,变成一个显示新内容、却以旧内容为基线的「脏」a.txt。(边界审计第 285 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore } from '../../stores/editor.store';
import { PRIMARY_EDITOR_GROUP_ID } from '../../../electron/shared/editor-group-id';
import { newUntitledFile } from '../../panels/Editor/untitled';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';

const st = () => useEditorStore.getState();
const TARGET = '/work/a.txt';

beforeEach(() => {
  // newUntitledFile 请求聚焦新编辑器(下一帧兑现)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: PRIMARY_EDITOR_GROUP_ID, tabIds: [], activeTabId: null }],
    activeGroupId: PRIMARY_EDITOR_GROUP_ID,
    tabMru: new Map(),
    previewTabs: new Map(),
    mode: 'source',
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('无标题文件另存为写盘期间关闭并新建同编号的无标题文件', () => {
  it('写盘回报不改动新建的 Untitled-1,也不为已关闭的源开出目标 tab', async () => {
    const first = newUntitledFile();
    st().updateContent(first, 'old text');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const writeFile = vi.fn<SaveAsDeps['writeFile']>(async () => {
      await gate;
      return { ok: true, data: undefined };
    });
    const deps: SaveAsDeps = {
      showSaveDialog: async () => ({ ok: true, data: TARGET }),
      writeFile,
      copyFile: async () => ({ ok: true, data: undefined }),
      readFile: async () => ({ ok: false, code: 'FS_IO', message: 'unused' }),
    };
    const saving = saveTabAs(first, deps);
    await vi.waitFor(() => expect(writeFile).toHaveBeenCalledTimes(1));
    expect(writeFile).toHaveBeenCalledWith(TARGET, 'old text');

    // 写盘在途:用户关掉 Untitled-1(确认框选「不保存」)后 ⌘N,编号复用
    st().closeTab(first);
    const second = newUntitledFile();
    expect(second).toBe(first);
    st().updateContent(second, 'new text');

    release();
    expect(await saving).toEqual({ ok: true, data: TARGET });

    expect(st().tabs.map((t) => t.id)).toEqual([second]);
    expect(st().tabs[0]).toMatchObject({ filePath: second, content: 'new text', dirty: true });
  });
});
