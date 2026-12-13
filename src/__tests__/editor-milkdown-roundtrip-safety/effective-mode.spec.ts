import { beforeEach, describe, expect, it } from 'vitest';
import {
  createTab,
  getEffectiveMode,
  useEditorStore,
} from '../../stores/editor.store';

const unsafe = '---\nid: demo\n---\n# Title\n';

function activeTab() {
  const s = useEditorStore.getState();
  return s.tabs.find((t) => t.id === s.activeTabId) ?? null;
}

beforeEach(() => {
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
  useEditorStore.getState().openTab(createTab('/work/flow.md', unsafe));
});

describe('getEffectiveMode for unsafe markdown', () => {
  it('keeps preview as preview (read-only never rewrites the file)', () => {
    useEditorStore.getState().setMode('preview');
    expect(getEffectiveMode(activeTab())).toBe('preview');
  });

  it('forces edit to source until the tab is opted in', () => {
    useEditorStore.getState().setMode('edit');
    expect(getEffectiveMode(activeTab())).toBe('source');

    const before = useEditorStore.getState().chromeVersion;
    useEditorStore.getState().acceptUnsafeEdit('/work/flow.md');

    expect(getEffectiveMode(activeTab())).toBe('edit');
    // EditorHeader 的 effectiveMode 派生靠 chromeVersion 失效
    expect(useEditorStore.getState().chromeVersion).toBe(before + 1);
  });

  it('keeps the opt-in across edits and scopes it to that tab', () => {
    useEditorStore.getState().setMode('edit');
    useEditorStore.getState().acceptUnsafeEdit('/work/flow.md');
    useEditorStore.getState().updateContent('/work/flow.md', `${unsafe}more\n`);
    expect(getEffectiveMode(activeTab())).toBe('edit');

    // 外部重载 / 改名不撤销用户对这个文件的选择
    useEditorStore.getState().markSaved('/work/flow.md');
    useEditorStore.getState().reloadFromDisk('/work/flow.md', `${unsafe}external\n`);
    expect(getEffectiveMode(activeTab())).toBe('edit');
    useEditorStore.getState().renamePath('/work/flow.md', '/work/renamed.md');
    expect(getEffectiveMode(activeTab())).toBe('edit');

    useEditorStore.getState().openTab(createTab('/work/other.md', unsafe));
    expect(getEffectiveMode(activeTab())).toBe('source');
  });

  it('is a no-op for unknown or already opted-in tabs', () => {
    useEditorStore.getState().acceptUnsafeEdit('/work/flow.md');
    const state = useEditorStore.getState();
    useEditorStore.getState().acceptUnsafeEdit('/work/flow.md');
    useEditorStore.getState().acceptUnsafeEdit('/work/missing.md');
    expect(useEditorStore.getState()).toBe(state);
  });
});

// 第七十五轮审计 A1:不规整表格(某行格数 ≠ 表头)同 frontmatter 一样锁源码模式;在源码模式里改成规整后即可进编辑模式。
describe('getEffectiveMode for irregular tables', () => {
  const irregular = '| h1 | h2 |\n|---|---|\n| a | b |\n| c | d | e |\n';
  it('forces edit to source; a regular table no longer does (a fresh tab opens in Edit; a fixed one stays in Source until Edit is chosen)', () => {
    useEditorStore.getState().openTab(createTab('/work/table.md', irregular));
    useEditorStore.getState().setMode('edit');
    expect(getEffectiveMode(activeTab())).toBe('source');
    const fixed = '| h1 | h2 |\n|---|---|\n| a | b |\n| c | d \\| e |\n';
    useEditorStore.getState().updateContent('/work/table.md', fixed);
    // 在被迫进入的源码里修好:本会话内留在源码(不自动换引擎),用户主动选编辑才换
    expect(getEffectiveMode(activeTab())).toBe('source');
    expect(activeTab()?.unsafeSourceLock).toBe('unsafe');
    useEditorStore.getState().unlockUnsafeSource('/work/table.md');
    expect(getEffectiveMode(activeTab())).toBe('edit');
    useEditorStore.getState().openTab(createTab('/work/regular.md', fixed));
    expect(getEffectiveMode(activeTab())).toBe('edit');
  });
});
