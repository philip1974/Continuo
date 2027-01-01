// @vitest-environment jsdom
// BDD: editor-revert-file / 干净 tab 的「还原文件」读盘在途时输入的内容不被静默丢弃(边界审计第 138 轮;
// 「通过编码重新打开」同族,见 editor-text-encoding/reopen-typed-while-reading.spec.ts)
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { revertFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { createTab, useEditorStore } from '../../stores/editor.store';
import type { FsReadFileResult } from '../../../electron/shared/fs-channels';

const P = '/w/a.txt';
beforeEach(() => {
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
});

describe('还原文件:发起时干净,读盘在途时输入', () => {
  it('读盘回来不套用这次重载(VSCode resolveFromFile 按 versionId 放弃):输入保留、仍脏', async () => {
    useEditorStore.getState().openTab(createTab(P, 'disk'));
    let release!: (r: FsReadFileResult) => void;
    const readFile = vi.fn(() => new Promise<FsReadFileResult>((res) => (release = res)));
    const deps = { fs: { readFile, writeFile: vi.fn() } } as unknown as EditorFileDeps;
    const p = revertFile(P, deps);
    useEditorStore.getState().updateContent(P, 'disk + typed while reading');
    release({ ok: true, data: 'disk', encoding: 'utf8' });
    await p;
    const tab = useEditorStore.getState().tabs.find((x) => x.id === P)!;
    expect({ content: tab.content, dirty: tab.dirty }).toEqual({ content: 'disk + typed while reading', dirty: true });
  });
});

describe('还原文件:发起时已脏,读盘在途时又输入', () => {
  it('同样不套用(丢弃的只该是发起时的修改):内容保留、仍脏;期间没输入 → 照常还原', async () => {
    useEditorStore.getState().openTab(createTab(P, 'disk'));
    useEditorStore.getState().updateContent(P, 'old edit');
    let release!: (r: FsReadFileResult) => void;
    const readFile = vi.fn(() => new Promise<FsReadFileResult>((res) => (release = res)));
    const deps = { fs: { readFile, writeFile: vi.fn() } } as unknown as EditorFileDeps;
    const p = revertFile(P, deps);
    useEditorStore.getState().updateContent(P, 'old edit + typed');
    release({ ok: true, data: 'disk', encoding: 'utf8' });
    await p;
    let tab = useEditorStore.getState().tabs.find((x) => x.id === P)!;
    expect({ content: tab.content, dirty: tab.dirty }).toEqual({ content: 'old edit + typed', dirty: true });
    const p2 = revertFile(P, deps);
    release({ ok: true, data: 'disk', encoding: 'utf8' });
    await p2;
    tab = useEditorStore.getState().tabs.find((x) => x.id === P)!;
    expect({ content: tab.content, dirty: tab.dirty }).toEqual({ content: 'disk', dirty: false });
  });
});
