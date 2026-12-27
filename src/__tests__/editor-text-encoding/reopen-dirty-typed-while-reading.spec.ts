// @vitest-environment jsdom
// BDD: editor-text-encoding / 脏 tab 确认「放弃更改并重新打开」后,读盘在途时继续输入的内容不被静默丢弃 ——
// 用户同意丢的只是确认那一刻的修改;读盘期间才输入的内容变了就不套用这次重载(同还原 revertFile 的 before 比较;
// VSCode TextFileEditorModel.resolveFromFile:读盘期间 versionId 变了就放弃)。(边界审计第 238 轮)
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reopenWithEncoding, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { createTab, useEditorStore } from '../../stores/editor.store';
import type { FsReadFileResult } from '../../../electron/shared/fs-channels';

const P = '/w/a.txt';
beforeEach(() => {
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
});

describe('通过编码重新打开:脏 tab(已确认放弃),读盘在途时输入', () => {
  it('读盘回来不丢掉确认之后才输入的内容', async () => {
    useEditorStore.getState().openTab(createTab(P, 'disk'));
    useEditorStore.getState().updateContent(P, 'disk + edit before confirm');
    let release!: (r: FsReadFileResult) => void;
    const readFile = vi.fn(() => new Promise<FsReadFileResult>((res) => (release = res)));
    const deps = { fs: { readFile, writeFile: vi.fn() } } as unknown as EditorFileDeps;
    const p = reopenWithEncoding(P, 'gbk', deps);
    useEditorStore.getState().updateContent(P, 'disk + edit before confirm + typed while reading');
    release({ ok: true, data: 'disk-as-gbk', encoding: 'gbk' });
    await p;
    const tab = useEditorStore.getState().tabs.find((x) => x.id === P)!;
    expect({ content: tab.content, dirty: tab.dirty }).toEqual({
      content: 'disk + edit before confirm + typed while reading',
      dirty: true,
    });
  });
});
