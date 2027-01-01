// @vitest-environment jsdom
// BDD: editor-text-encoding / 「通过编码重新打开」读盘在途时输入的内容不被静默丢弃(边界审计第 137 轮)
// r137b:「通过编码重新打开」/ 还原 的读盘在途时用户继续输入。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reopenWithEncoding, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { createTab, useEditorStore } from '../../stores/editor.store';
import type { FsReadFileResult } from '../../../electron/shared/fs-channels';

const P = '/w/a.txt';
beforeEach(() => {
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
});

describe('通过编码重新打开:干净 tab,读盘在途时输入', () => {
  it('读盘回来不应丢掉期间的输入(VSCode resolveFromFile 按 versionId 放弃)', async () => {
    useEditorStore.getState().openTab(createTab(P, 'disk'));
    let release!: (r: FsReadFileResult) => void;
    const readFile = vi.fn(() => new Promise<FsReadFileResult>((res) => (release = res)));
    const deps = { fs: { readFile, writeFile: vi.fn() } } as unknown as EditorFileDeps;
    const p = reopenWithEncoding(P, 'gbk', deps);
    useEditorStore.getState().updateContent(P, 'disk + typed while reading');
    release({ ok: true, data: 'disk-as-gbk', encoding: 'gbk' });
    await p;
    const tab = useEditorStore.getState().tabs.find((x) => x.id === P)!;
    expect({ content: tab.content, dirty: tab.dirty }).toEqual({ content: 'disk + typed while reading', dirty: true });
  });
});
