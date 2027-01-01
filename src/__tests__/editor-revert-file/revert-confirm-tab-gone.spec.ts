// @vitest-environment jsdom
// BDD: editor-revert-file / 还原确认框开着时 tab 被关 / 改名:确认后不报失败(边界审计第 193 轮)
// 确认后重新走一遍还原(重新读盘);此时 tab 已不在(别处关掉 / 文件在资源管理器里被改名,tab 换了 id)→ 第二遍按旧 id 找不到 tab,
// 返回 TAB_NOT_FOUND,调用方弹「还原失败」。等在途保存之后 tab 已关的同类情况是按「无事可做」成功返回的。
import { beforeEach, describe, expect, it } from 'vitest';
import { revertFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { _resetSavedDiskStatsForTest } from '../../panels/Editor/saved-disk-stat';

const P = '/w/a.md';
const SAFE = '# t\n\nhello\n';
// 编辑模式会改写的语法:磁盘版本只能以源码模式显示 → 还原前要确认
const UNSAFE = '---\ntitle: x\n---\n\n<div align="center">\n<b>x</b>\n</div>\n\n[[wiki]]\n';

const deps = {
  fs: { readFile: async () => ({ ok: true, data: UNSAFE }) },
} as unknown as EditorFileDeps;

const turn = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

/** 脏的 Markdown 编辑模式 tab,磁盘版本只能以源码显示;发起还原并停在确认框。 */
async function revertUpToConfirm() {
  useEditorStore.getState().openTab(createTab(P, SAFE));
  useEditorStore.getState().updateContent(P, `${SAFE}mine\n`);
  let settle!: (ok: boolean) => void;
  let asked = 0;
  const confirmLosingUndo = () =>
    new Promise<boolean>((resolve) => {
      asked += 1;
      settle = resolve;
    });
  const reverting = revertFile(P, deps, { confirmLosingUndo });
  await turn();
  expect(asked).toBe(1);
  return { reverting, confirm: () => settle(true) };
}

beforeEach(() => {
  _resetSavedDiskStatsForTest();
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'edit' });
});

describe('还原文件:撤销历史丢失确认框开着时 tab 已不在', () => {
  it('期间 tab 被关掉 → 确认后成功返回(无事可做)', async () => {
    const { reverting, confirm } = await revertUpToConfirm();
    useEditorStore.getState().closeTab(P);
    confirm();
    expect(await reverting).toEqual({ ok: true, data: undefined });
  });

  it('期间文件被改名(tab 换了 id)→ 确认后不报失败,改名后的 tab 不变', async () => {
    const { reverting, confirm } = await revertUpToConfirm();
    useEditorStore.getState().retargetTab(P, '/w/b.md');
    confirm();
    expect((await reverting).ok).toBe(true);
    const t = useEditorStore.getState().tabs.find((x) => x.id === '/w/b.md');
    expect(t?.dirty).toBe(true);
    expect(t?.content).toBe(`${SAFE}mine\n`);
  });
});
