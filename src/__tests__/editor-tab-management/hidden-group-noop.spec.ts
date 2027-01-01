// @vitest-environment jsdom
// BDD:编辑器组被设置页 / 冲突比较页挡住时,「保留编辑器」「固定 / 取消固定」不作用于看不见的文件。见同目录 README 规则 7。
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ visible: 'editor' as string | undefined }));
vi.mock('../../panels/Editor/editor-groups-actions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../panels/Editor/editor-groups-actions')>()),
  visibleCommandEditorGroupId: () => h.visible,
}));

import { createTab, groupPreviewTabIdOf, useEditorStore } from '../../stores/editor.store';
import { keepActiveEditor } from '../../panels/Editor/editor-preview';

const A = '/w/a.ts';
const st = () => useEditorStore.getState();

beforeEach(() => {
  h.visible = 'editor';
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    previewTabs: new Map(),
    viewRefs: new Map(),
  });
  st().openTab(createTab(A, ''), { preview: true });
});

describe('组被挡住时作用于活动文件的命令不动', () => {
  it('保留编辑器:组可见 → 预览 tab 转常驻;被挡住 → 不动', () => {
    h.visible = undefined;
    keepActiveEditor();
    expect(groupPreviewTabIdOf(st(), 'editor')).toBe(A);
    h.visible = 'editor';
    keepActiveEditor();
    expect(groupPreviewTabIdOf(st(), 'editor')).toBeUndefined();
  });

  it('固定 / 取消固定:取的是可见的编辑器组(源码钉)', () => {
    const src = readFileSync('src/panels/Editor/editor-commands.ts', 'utf8');
    expect(src).toMatch(/function setActiveEditorSticky\(sticky: boolean\): void \{[^}]*?const gid = visibleCommandEditorGroupId\(\);/);
  });
});
