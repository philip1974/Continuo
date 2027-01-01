// @vitest-environment jsdom
// BDD: editor-preview-tab / 以预览方式打开(资源管理器单击)读盘期间关闭设置 workbench.editor.enablePreview →
//   读完建出的 tab 应为常驻,不留下预览 tab。VSCode editorGroupView.doOpenEditor 在打开请求时同步算 pinned 并立即
//   加入 tab(内容之后再解析),设置关闭时 pin 掉全部预览编辑器 —— 设置关闭后组里不会再有预览编辑器。(边界审计第 292 轮)
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { groupPreviewTabIdOf, groupTabsOf, useEditorStore } from '../../stores/editor.store';
import { openFileByPath, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { installEditorPreviewSettingSync } from '../../panels/Editor/editor-preview';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { EDITOR_ENABLE_PREVIEW } from '../../plugins/settings/core-setting-specs';

const A = '/w/a.ts';
const st = () => useEditorStore.getState();

beforeEach(() => {
  useSettingsValuesStore.setState({ values: {} });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    tabMru: new Map(),
    previewTabs: new Map(),
    mode: 'source',
    viewRefs: new Map(),
  });
});

describe('预览打开读盘期间关闭 enablePreview', () => {
  it('读完建出的 tab 常驻(设置已关,不再有预览 tab)', async () => {
    const off = installEditorPreviewSettingSync();
    try {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const readFile = vi.fn(async (p: string) => {
        await gate;
        return { ok: true as const, data: `content of ${p}` };
      });
      const deps = { fs: { readFile, writeFile: vi.fn() } } as unknown as EditorFileDeps;
      const opening = openFileByPath(A, deps, { preview: true });
      useSettingsValuesStore.getState().setValue(EDITOR_ENABLE_PREVIEW.id, false);
      release();
      await opening;
      expect(groupTabsOf(st(), 'editor').map((t) => t.id)).toEqual([A]);
      expect(groupPreviewTabIdOf(st(), 'editor')).toBeUndefined();
    } finally {
      off();
    }
  });
});
