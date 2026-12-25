// @vitest-environment jsdom
// BDD: editor-revert-file / 还原确认框开着时磁盘又变:确认后按最新磁盘内容还原(边界审计第 192 轮)
// 还原先读盘、再弹确认框(人的时间尺度);确认后套用的是弹框之前读到的内容 —— 期间磁盘被外部再次写入 / 该文档在别处被保存,
// tab 被换成过时的内容并标干净:tab 干净、磁盘却是另一份内容,无任何提示(外部同步在 tab 还脏时已跳过那次变更,不会再来)。
import { beforeEach, describe, expect, it } from 'vitest';
import { revertFile, revertLeavesMilkdown, saveFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { _resetSavedDiskStatsForTest } from '../../panels/Editor/saved-disk-stat';

const P = '/w/a.md';
const SAFE = '# t\n\nhello\n';
// 编辑模式会改写的语法(frontmatter / HTML 块 / wikilink):磁盘版本只能以源码模式显示 → 还原前要确认
const UNSAFE = '---\ntitle: x\n---\n\n<div align="center">\n<b>x</b>\n</div>\n\n[[wiki]]\n';
type Result = { ok: true; data: unknown } | { ok: false; code: string; message: string };

/** 有状态的磁盘:读到的是读那一刻的内容,写立即落地。 */
function statefulDisk(initial: string) {
  let data = initial;
  const fs = {
    readFile: async (): Promise<Result> => ({ ok: true, data }),
    writeFile: async (_p: string, next: string): Promise<Result> => {
      data = next;
      return { ok: true, data: undefined };
    },
  };
  return { deps: { fs } as unknown as EditorFileDeps, content: () => data, write: (next: string) => (data = next) };
}

const turn = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
const tab = () => useEditorStore.getState().tabs.find((t) => t.id === P)!;

/** 脏的 Markdown 编辑模式 tab,磁盘已被外部改成只能以源码显示的内容;发起还原并停在确认框。 */
async function revertUpToConfirm(disk: ReturnType<typeof statefulDisk>) {
  useEditorStore.getState().openTab(createTab(P, SAFE));
  useEditorStore.getState().updateContent(P, `${SAFE}mine\n`);
  expect(revertLeavesMilkdown(tab(), disk.content())).toBe(true);
  let settle!: (ok: boolean) => void;
  let asked = 0;
  const confirmLosingUndo = () =>
    new Promise<boolean>((resolve) => {
      asked += 1;
      settle = resolve;
    });
  const reverting = revertFile(P, disk.deps, { confirmLosingUndo });
  await turn();
  expect(asked).toBe(1);
  return { reverting, confirm: () => settle(true) };
}

beforeEach(() => {
  _resetSavedDiskStatsForTest();
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'edit' });
});

describe('还原文件:撤销历史丢失确认框开着时磁盘内容又变了', () => {
  it('期间文件被外部再次写入 → 确认后 tab 不是「干净但与磁盘不同」', async () => {
    const disk = statefulDisk(UNSAFE);
    const { reverting, confirm } = await revertUpToConfirm(disk);
    disk.write(`${UNSAFE}external again\n`);
    confirm();
    expect((await reverting).ok).toBe(true);
    const t = tab();
    expect(t.dirty || t.content === disk.content(), `tab=${JSON.stringify(t.content)} dirty=${t.dirty}`).toBe(true);
  });

  it('期间该文档在别处被保存(覆盖确认)→ 确认后 tab 不是「干净但与磁盘不同」', async () => {
    const disk = statefulDisk(UNSAFE);
    const { reverting, confirm } = await revertUpToConfirm(disk);
    expect((await saveFile(P, disk.deps, { force: true })).ok).toBe(true);
    confirm();
    expect((await reverting).ok).toBe(true);
    const t = tab();
    expect(t.dirty || t.content === disk.content(), `tab=${JSON.stringify(t.content)} dirty=${t.dirty}`).toBe(true);
  });
});
