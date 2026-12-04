// @vitest-environment jsdom
// BDD: workbench-vscode-default-keys —— ⇧⌘V 从预览切回「进入预览前的模式」:不论从哪个入口(分段控件 / 命令面板 / ⇧⌘V)进入预览,
// 都记下进入前的模式(第 238 轮 B 组 2:此前只有 ⇧⌘V 进入时记录,分段控件 源码 → 预览 后 ⇧⌘V 回到更早记下的编辑)。见同目录 README。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { editorCommandSpecs } from '../../panels/Editor/editor-commands';
import { detectPlatform } from '../../plugins/command-palette/format-hotkey';

vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('../../panels/Editor/MilkdownEditor', () => ({
  MilkdownEditor: () => <div data-testid="milkdown-editor" />,
}));
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: { readFile: vi.fn(), writeFile: vi.fn(), onDirChanged: vi.fn(() => vi.fn()) },
    shell: { openExternal: vi.fn() },
  },
}));
vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

const MD = '/w/a.md';

function command(id: string): () => unknown {
  const spec = editorCommandSpecs(detectPlatform()).find((s) => s.id === id);
  if (!spec?.fn) throw new Error(`missing ${id}`);
  return spec.fn as () => unknown;
}

beforeEach(() => {
  useEditorStore.setState({
    tabs: [createTab(MD, 'hello\n')],
    groups: [{ id: 'editor', tabIds: [MD], activeTabId: MD }],
    activeGroupId: 'editor',
    activeTabId: MD,
    mode: 'edit',
    viewRefs: new Map(),
  });
});
afterEach(() => cleanup());

describe('⇧⌘V 回到进入预览前的模式(任何入口进入预览都记录)', () => {
  it('⇧⌘V 记下编辑并切回后,分段控件 源码 → 预览,再 ⇧⌘V 回到源码(不是更早记下的编辑)', async () => {
    render(<EditorPanel />);
    await act(async () => {});
    const toggle = command('markdown.togglePreview');
    const mode = () => useEditorStore.getState().mode;

    act(() => void toggle());
    expect(mode()).toBe('preview');
    act(() => void toggle());
    expect(mode()).toBe('edit');

    fireEvent.click(screen.getByRole('radio', { name: /source|源码/i }));
    expect(mode()).toBe('source');
    fireEvent.click(screen.getByRole('radio', { name: /preview|预览/i }));
    expect(mode()).toBe('preview');

    act(() => void toggle());
    expect(mode()).toBe('source');
  });

  it('命令面板「切换到预览模式」从编辑进入预览,⇧⌘V 回到编辑', async () => {
    render(<EditorPanel />);
    await act(async () => {});
    useEditorStore.setState({ mode: 'source' });
    await act(async () => {});
    act(() => void command('markdown.togglePreview')()); // 记下源码
    act(() => void command('markdown.togglePreview')());
    act(() => useEditorStore.setState({ mode: 'edit' }));
    act(() => void command('markdown.switchToPreviewMode')());
    expect(useEditorStore.getState().mode).toBe('preview');
    act(() => void command('markdown.togglePreview')());
    expect(useEditorStore.getState().mode).toBe('edit');
  });
});
