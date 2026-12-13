// BDD: explorer-batch-transfer 规则 12a —— 复制带上源的未保存修改(VSCode textFileEditorModelManager
// onWillRunWorkingCopyFileOperation / onDidRunWorkingCopyFileOperation:COPY 记脏源模型快照与编码,在目标处以快照建模型)。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { restoreUnsavedCopies, snapshotUnsavedCopies } from '../../panels/Explorer/copy-unsaved';
import { registerEditorWriteBack } from '../../panels/Editor/editor-writeback-registry';

function reset(): void {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    stickyTabs: new Map(),
    previewTabs: new Map(),
    viewRefs: new Map(),
  });
}
const st = () => useEditorStore.getState();
const tab = (p: string) => st().tabs.find((t) => t.filePath === p);

beforeEach(reset);

describe('snapshotUnsavedCopies', () => {
  it('源文件有未保存修改 → 记下副本路径、内容与编码;干净的源不记', () => {
    st().openTab(createTab('/w/a.ts', 'disk\n', undefined, 'utf16le'));
    st().updateContent('/w/a.ts', 'disk // UNSAVED\n');
    st().openTab(createTab('/w/b.ts', 'b\n'));
    expect(snapshotUnsavedCopies('/w/a.ts', '/w/a copy.ts')).toEqual([
      { path: '/w/a copy.ts', content: 'disk // UNSAVED\n', encoding: 'utf16le', encodingPinned: false },
    ]);
    expect(snapshotUnsavedCopies('/w/b.ts', '/w/b copy.ts')).toEqual([]);
  });

  it('复制文件夹 → 其下每个脏 tab 按相对路径对到副本里;同名前缀的兄弟不算', () => {
    st().openTab(createTab('/w/d/x.ts', 'x'));
    st().updateContent('/w/d/x.ts', 'x2');
    st().openTab(createTab('/w/d/s/y.ts', 'y'));
    st().updateContent('/w/d/s/y.ts', 'y2');
    st().openTab(createTab('/w/dd.ts', 'z'));
    st().updateContent('/w/dd.ts', 'z2');
    const out = snapshotUnsavedCopies('/w/d', '/w/d copy');
    expect(out.map((c) => [c.path, c.content])).toEqual([
      ['/w/d copy/x.ts', 'x2'],
      ['/w/d copy/s/y.ts', 'y2'],
    ]);
  });

  it('取快照前先回写源及其下 tab 编辑器未上抛的输入(Markdown 防抖中刚输入、tab 尚未变脏);无关 tab 不回写', () => {
    st().openTab(createTab('/w/m.md', 'disk\n'));
    st().openTab(createTab('/w/other.md', 'o'));
    const other = vi.fn();
    const offs = [
      registerEditorWriteBack('/w/m.md', () => st().updateContent('/w/m.md', 'disk\nXYZ\n')),
      registerEditorWriteBack('/w/other.md', other),
    ];
    try {
      expect(snapshotUnsavedCopies('/w/m.md', '/w/m copy.md')).toEqual([
        { path: '/w/m copy.md', content: 'disk\nXYZ\n', encoding: 'utf8', encodingPinned: false },
      ]);
      expect(other).not.toHaveBeenCalled();
    } finally {
      for (const off of offs) off();
    }
  });

  it('源选定过编码 / 有待写编码 → 一并记下', () => {
    st().openTab(createTab('/w/g.txt', 'g'));
    st().setEncoding('/w/g.txt', 'gbk');
    st().setPendingEncoding('/w/g.txt', 'utf8bom');
    expect(snapshotUnsavedCopies('/w/g.txt', '/w/g copy.txt')).toEqual([
      { path: '/w/g copy.txt', content: 'g', encoding: 'gbk', encodingPinned: true, pendingEncoding: 'utf8bom' },
    ]);
  });
});

describe('restoreUnsavedCopies', () => {
  it('副本建成脏 tab(后台加入,不抢活动 tab),源仍脏', async () => {
    st().openTab(createTab('/w/a.ts', 'disk\n'));
    st().updateContent('/w/a.ts', 'disk // UNSAVED\n');
    const copies = snapshotUnsavedCopies('/w/a.ts', '/w/a copy.ts');
    const readFile = vi.fn(async () => ({ ok: true as const, data: 'disk\n' }));
    await restoreUnsavedCopies(copies, { readFile });
    expect(readFile).toHaveBeenCalledWith('/w/a copy.ts', undefined);
    expect(tab('/w/a copy.ts')).toMatchObject({ content: 'disk // UNSAVED\n', originalContent: 'disk\n', dirty: true });
    expect(tab('/w/a.ts')).toMatchObject({ content: 'disk // UNSAVED\n', dirty: true });
    expect(st().activeTabId).toBe('/w/a.ts');
  });

  it('源选定的编码:按它读副本并记为选定;待写编码同样记下', async () => {
    st().openTab(createTab('/w/g.txt', 'g'));
    st().setEncoding('/w/g.txt', 'gbk');
    st().updateContent('/w/g.txt', 'g2');
    st().setPendingEncoding('/w/g.txt', 'utf8bom');
    const copies = snapshotUnsavedCopies('/w/g.txt', '/w/g copy.txt');
    const readFile = vi.fn(async () => ({ ok: true as const, data: 'g', encoding: 'gbk' as const }));
    await restoreUnsavedCopies(copies, { readFile });
    expect(readFile).toHaveBeenCalledWith('/w/g copy.txt', { encoding: 'gbk' });
    expect(tab('/w/g copy.txt')).toMatchObject({
      content: 'g2',
      dirty: true,
      encoding: 'gbk',
      encodingPinned: true,
      pendingEncoding: 'utf8bom',
    });
  });

  it('读不了副本 → 跳过,不建 tab', async () => {
    const readFile = vi.fn(async () => ({ ok: false as const, code: 'FS_NOT_UTF8', message: 'bin' }));
    await restoreUnsavedCopies([{ path: '/w/b.bin', content: 'x', encoding: 'utf8', encodingPinned: false }], { readFile });
    expect(tab('/w/b.bin')).toBeUndefined();
  });

  it('副本路径上已有脏 tab(已删除未保存)→ 保留它不覆盖;已有干净 tab → 重载后换成快照', async () => {
    st().openTab(createTab('/w/p.ts', 'old'));
    st().updateContent('/w/p.ts', 'mine');
    st().openTab(createTab('/w/q.ts', 'old'));
    const readFile = vi.fn(async () => ({ ok: true as const, data: 'disk' }));
    await restoreUnsavedCopies(
      [
        { path: '/w/p.ts', content: 'snap', encoding: 'utf8', encodingPinned: false },
        { path: '/w/q.ts', content: 'snap', encoding: 'utf8', encodingPinned: false },
      ],
      { readFile },
    );
    expect(tab('/w/p.ts')).toMatchObject({ content: 'mine', originalContent: 'old' });
    expect(tab('/w/q.ts')).toMatchObject({ content: 'snap', originalContent: 'disk', dirty: true });
  });
});
