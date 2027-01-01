// @vitest-environment jsdom
// BDD: editor-focus-on-open / 点 Markdown 链接打开 a.md,读盘期间用户在资源管理器单击了已开着的 c.md(更晚的用户选择;单击预览焦点留在树里)→ a.md 只在后台加入,
// 焦点也不该被抢进 c.md 的编辑器(VSCode EditorPanes:被更晚的打开取代的 operation 不再聚焦)。此前 followMarkdownFileLink 打开成功后
// 无条件 focusIntent.focus(),聚焦的是此刻的活动 tab(c.md),把焦点从资源管理器拉进编辑器。(边界审计第 231 轮)
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ reads: [] as { path: string; release: () => void }[] }));
vi.mock('@/panels/Editor/editor-file-deps', () => ({
  editorFileDeps: {
    fs: {
      readFile: (p: string) =>
        new Promise((r) => {
          m.reads.push({ path: p, release: () => r({ ok: true, data: `# ${p}\n` }) });
        }),
    },
  },
}));

import { createTab, useEditorStore } from '@/stores/editor.store';
import { openFileByPath } from '@/panels/Editor/editor-file-actions';
import { editorFileDeps } from '@/panels/Editor/editor-file-deps';
import { followMarkdownFileLink } from '@/panels/Editor/markdown-link-follow';
import { registerEditorFocus } from '@/panels/Editor/editor-focus-registry';

const st = () => useEditorStore.getState();
const nextFrames = () => new Promise((r) => setTimeout(r, 100));

beforeEach(() => {
  m.reads.length = 0;
  document.body.innerHTML = '<div contenteditable="true" id="doc"></div><div id="tree" tabindex="0"></div>';
  const doc = createTab('/w/doc.md', '[a](a.md)');
  const c = createTab('/w/c.md', '# c');
  useEditorStore.setState({
    tabs: [doc, c],
    activeTabId: doc.id,
    groups: [{ id: 'editor', tabIds: [doc.id, c.id], activeTabId: doc.id }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
});

describe('Markdown 链接读盘期间被更晚的单击预览超越', () => {
  it('a.md 后台加入;焦点留在资源管理器,不聚焦 c.md 的编辑器', async () => {
    const focusC = vi.fn();
    const off = registerEditorFocus('/w/c.md', focusC, 'editor');
    document.getElementById('doc')!.focus();
    const link = followMarkdownFileLink({ absPath: '/w/a.md' }, '/w/doc.md', (p, o) => openFileByPath(p, editorFileDeps, o));
    await vi.waitFor(() => expect(m.reads).toHaveLength(1));
    // 用户在资源管理器单击 c.md(预览方式;焦点留在树里)
    document.getElementById('tree')!.focus();
    await openFileByPath('/w/c.md', editorFileDeps, { preview: true });
    expect(st().activeTabId).toBe('/w/c.md');
    m.reads[0]!.release();
    await link;
    await nextFrames();
    off();
    expect(st().activeTabId).toBe('/w/c.md');
    expect(st().tabs.map((t) => t.id)).toContain('/w/a.md');
    expect(focusC).not.toHaveBeenCalled();
    expect(document.activeElement?.id).toBe('tree');
  });
});
