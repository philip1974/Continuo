// @vitest-environment jsdom
// BDD: editor-revert-file / 还原读盘在途时输入、读回「文件不存在」:期间的输入保持脏(边界审计第 211 轮)
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { revertFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { createTab, useEditorStore } from '../../stores/editor.store';
import type { FsReadFileResult } from '../../../electron/shared/fs-channels';

const P = '/w/a.txt';
beforeEach(() => {
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
});

describe('还原文件:读盘在途时输入,读到文件已不存在', () => {
  it('期间输入的内容仍算未保存(不被当作基线标成干净)', async () => {
    useEditorStore.getState().openTab(createTab(P, 'disk'));
    let release!: (r: FsReadFileResult) => void;
    const readFile = vi.fn(() => new Promise<FsReadFileResult>((res) => (release = res)));
    const deps = { fs: { readFile, writeFile: vi.fn() } } as unknown as EditorFileDeps;
    const p = revertFile(P, deps);
    useEditorStore.getState().updateContent(P, 'typed while reading');
    release({ ok: false, code: 'FS_NOT_FOUND', message: 'gone' } as FsReadFileResult);
    await p;
    const tab = useEditorStore.getState().tabs.find((x) => x.id === P)!;
    expect({ content: tab.content, dirty: tab.dirty }).toEqual({ content: 'typed while reading', dirty: true });
  });
});
