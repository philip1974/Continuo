// @vitest-environment jsdom
// BDD:放下 / 多选 Enter 依次打开多个文件(openDroppedFiles)时,「打开后聚焦编辑器」的意图在操作那一刻(读盘之前)记下 ——
// 读盘期间用户把焦点移到别处的输入框(如 ⇧⌘F 搜索框)→ 打开后不抢回(VSCode doOpenEditor 在 await 之前取 activeElement)。
// 见同目录 README「行为 2」。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore } from '@/stores/editor.store';

const mocks = vi.hoisted(() => ({
  gate: null as null | Promise<void>,
}));

vi.mock('@/panels/Editor/editor-file-deps', () => ({
  editorFileDeps: {
    fs: {
      readFile: vi.fn(async (p: string) => {
        if (mocks.gate) await mocks.gate;
        return { ok: true as const, data: `// ${p}` };
      }),
      writeFile: vi.fn(),
    },
  },
}));
vi.mock('@/panels/Editor/editor-groups-actions', () => ({ splitEditor: vi.fn(() => false) }));

import { openDroppedFiles } from '@/shell/dock/explorer-editor-drop';
import { registerEditorFocus } from '@/panels/Editor/editor-focus-registry';

const A = '/w/a.ts';
const B = '/w/b.ts';
const nextFrames = () => new Promise((r) => setTimeout(r, 50));

let treeRow: HTMLElement;
let search: HTMLInputElement;
let release: () => void;

beforeEach(() => {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    tabMru: new Map(),
    previewTabs: new Map(),
    mode: 'source',
  });
  mocks.gate = new Promise<void>((r) => (release = r));
  treeRow = document.createElement('div');
  treeRow.tabIndex = 0;
  search = document.createElement('input');
  document.body.append(treeRow, search);
  treeRow.focus();
});
afterEach(() => {
  mocks.gate = null;
  treeRow.remove();
  search.remove();
});

describe('多个文件依次打开时的焦点意图', () => {
  it('读盘期间焦点被用户移到别处的输入框 → 打开后不把焦点抢回编辑器', async () => {
    const focusEditor = vi.fn();
    const unregister = registerEditorFocus(A, focusEditor, 'editor');
    try {
      const done = openDroppedFiles([A, B], undefined);
      search.focus();
      release();
      await done;
      expect(useEditorStore.getState().activeTabId).toBe(A);
      await nextFrames();
      expect(focusEditor).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(search);
    } finally {
      unregister();
    }
  });

  it('焦点没被移走 → 打开后第一个文件的编辑器获焦', async () => {
    const focusEditor = vi.fn();
    const unregister = registerEditorFocus(A, focusEditor, 'editor');
    try {
      const done = openDroppedFiles([A, B], undefined);
      release();
      await done;
      await nextFrames();
      expect(focusEditor).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
    }
  });
});
