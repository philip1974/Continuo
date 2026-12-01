// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { t } from '../../i18n';

const coApiMock = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(async () => ({ ok: true as const, data: undefined })),
  onDirChanged: vi.fn(() => vi.fn()),
  openExternal: vi.fn(),
}));

vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => (
    <div data-testid="code-editor">{value}</div>
  ),
}));

vi.mock('../../panels/Editor/MilkdownEditor', () => ({
  MilkdownEditor: ({
    defaultValue,
    readonly,
  }: {
    defaultValue: string;
    readonly?: boolean;
  }) => (
    <div data-testid="milkdown-editor" data-readonly={String(!!readonly)}>
      {defaultValue}
    </div>
  ),
}));

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: coApiMock.readFile,
      writeFile: coApiMock.writeFile,
      onDirChanged: coApiMock.onDirChanged,
    },
    shell: {
      openExternal: coApiMock.openExternal,
    },
  },
}));

vi.mock('../../notifications/notify', () => ({
  notify: { error: vi.fn(), warn: vi.fn(), dismissKey: vi.fn() },
}));

// perf E2:EditorPanel 内编辑引擎 lazy 加载 → render 后须等引擎模块解析、Suspense 重试完成再断言。
async function flushLazyEditors() {
  await act(async () => {
    await import('../../panels/Editor/CodeEditor');
    await import('../../panels/Editor/MilkdownEditor');
  });
}

const unsafeContent = '---\nid: demo\n---\n# Title\n';

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  useEditorStore.setState({
    tabs: [
      {
        id: '/work/flow.md',
        filePath: '/work/flow.md',
        content: unsafeContent,
        originalContent: unsafeContent,
        dirty: false,
      },
    ],
    activeTabId: '/work/flow.md',
    mode: 'edit',
  });
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('EditorPanel unsafe markdown routing', () => {
  it('renders CodeEditor and banner even when requested mode is edit', async () => {
    const { container } = render(<EditorPanel />);
    await flushLazyEditors();

    expect(screen.getByTestId('code-editor')).not.toBeNull();
    expect(screen.queryByTestId('milkdown-editor')).toBeNull();
    expect(container.textContent).toContain(
      t('panels.editor.milkdownUnsafe.banner'),
    );
  });

  it('does not write changed bytes after open and five seconds of auto-save time', async () => {
    render(<EditorPanel />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(coApiMock.writeFile).not.toHaveBeenCalled();
    expect(useEditorStore.getState().tabs[0]?.content).toBe(unsafeContent);
    expect(useEditorStore.getState().tabs[0]?.originalContent).toBe(
      unsafeContent,
    );
  });

  it('renders read-only Milkdown without banner in preview mode, frontmatter as yaml block', async () => {
    useEditorStore.setState({ mode: 'preview' });
    const { container } = render(<EditorPanel />);
    await flushLazyEditors();

    const milkdown = screen.getByTestId('milkdown-editor');
    expect(milkdown.getAttribute('data-readonly')).toBe('true');
    expect(milkdown.textContent).toBe('```yaml\nid: demo\n```\n\n# Title\n');
    expect(screen.queryByTestId('code-editor')).toBeNull();
    expect(container.textContent).not.toContain(
      t('panels.editor.milkdownUnsafe.banner'),
    );
    expect(useEditorStore.getState().tabs[0]?.content).toBe(unsafeContent);
  });

  it('opts only the confirmed tab into Milkdown edit via "switch anyway"', async () => {
    const other = '/work/other.md';
    useEditorStore.setState((s) => ({
      mode: 'source',
      tabs: [
        ...s.tabs,
        {
          id: other,
          filePath: other,
          content: unsafeContent,
          originalContent: unsafeContent,
          dirty: false,
        },
      ],
    }));
    render(<EditorPanel />);
    await flushLazyEditors();

    fireEvent.click(
      screen.getByRole('radio', { name: t('panels.editor.mode.edit') }),
    );
    expect(screen.queryByTestId('milkdown-editor')).toBeNull();
    fireEvent.click(
      screen.getByRole('button', {
        name: t('panels.editor.milkdownUnsafe.switchAnyway'),
      }),
    );
    await flushLazyEditors();

    const milkdown = screen.getByTestId('milkdown-editor');
    expect(milkdown.getAttribute('data-readonly')).toBe('false');
    expect(milkdown.textContent).toBe(unsafeContent);

    act(() => {
      useEditorStore.getState().switchTab(other);
    });
    await flushLazyEditors();
    expect(screen.queryByTestId('milkdown-editor')).toBeNull();
    expect(screen.getByTestId('code-editor')).not.toBeNull();
  });

  // 第七十九轮审计 A 组之二:长文档的整篇解析延后到停止输入后;刚打完字(结论还在防抖里)就选编辑模式也必须确认
  it('asks for confirmation when Edit is chosen right after typing made a long doc unsafe', async () => {
    const path = '/work/long.md';
    const regular = `${'Some prose | with a pipe.\n\n'.repeat(2_000)}# Build\n\n    > npm run build\n\n2) Name | Role\n--|--\nAlice | admin\n`;
    useEditorStore.setState({
      mode: 'source',
      tabs: [createTab(path, regular)],
      activeTabId: path,
    });
    render(<EditorPanel />);
    await flushLazyEditors();
    act(() => {
      useEditorStore.getState().updateContent(path, regular.replace('Alice | admin', 'Alice | admin | extra'));
    });
    expect(useEditorStore.getState().tabs[0]?.milkdownUnsafePending).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: t('panels.editor.mode.edit') }));
    expect(screen.getByRole('button', { name: t('panels.editor.milkdownUnsafe.switchAnyway') })).not.toBeNull();
    expect(screen.queryByTestId('milkdown-editor')).toBeNull();
    expect(useEditorStore.getState().mode).toBe('source');
  });

  // 第八十一轮审计 B 组:含合并冲突标记的 Markdown 锁源码,横幅 / 确认框说明原因。第八十二轮审计 A 组:在被迫进入的源码里解决冲突后
  // 不自动换成 Milkdown(焦点掉到 body、按键丢失、撤销断开),横幅改成可切换的提示,用户点了才换
  it('locks conflicted Markdown to Source; resolving it keeps Source with a switch prompt until the user switches', async () => {
    const path = '/work/conflict.md';
    const conflicted = '# Notes\n\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> feature\n';
    useEditorStore.setState({ mode: 'edit', tabs: [createTab(path, conflicted)], activeTabId: path });
    const { container } = render(<EditorPanel />);
    await flushLazyEditors();
    expect(screen.getByTestId('code-editor')).not.toBeNull();
    expect(container.textContent).toContain(t('panels.editor.milkdownUnsafe.conflictBanner'));
    expect(container.textContent).not.toContain(t('panels.editor.milkdownUnsafe.banner'));
    expect(screen.queryByRole('button', { name: t('panels.editor.milkdownUnsafe.switchToEdit') })).toBeNull();

    act(() => {
      useEditorStore.getState().updateContent(path, '# Notes\n\nours\n');
    });
    await flushLazyEditors();
    expect(screen.getByTestId('code-editor')).not.toBeNull();
    expect(screen.queryByTestId('milkdown-editor')).toBeNull();
    expect(container.textContent).not.toContain(t('panels.editor.milkdownUnsafe.conflictBanner'));
    expect(container.textContent).toContain(t('panels.editor.milkdownUnsafe.resolvedConflictBanner'));

    fireEvent.click(screen.getByRole('button', { name: t('panels.editor.milkdownUnsafe.switchToEdit') }));
    await flushLazyEditors();
    expect(screen.getByTestId('milkdown-editor').getAttribute('data-readonly')).toBe('false');
    expect(container.textContent).not.toContain(t('panels.editor.milkdownUnsafe.resolvedConflictBanner'));
  });

  it('other unsafe reasons get the same treatment: fixed in Source → general "can be opened" prompt', async () => {
    render(<EditorPanel />);
    await flushLazyEditors();
    act(() => {
      useEditorStore.getState().updateContent('/work/flow.md', '# Title\n');
    });
    await flushLazyEditors();
    expect(screen.getByTestId('code-editor')).not.toBeNull();
    expect(screen.getByText(t('panels.editor.milkdownUnsafe.resolvedBanner'))).not.toBeNull();
    // 主动用模式切换选编辑同样解锁
    fireEvent.click(screen.getByRole('radio', { name: t('panels.editor.mode.edit') }));
    await flushLazyEditors();
    expect(screen.getByTestId('milkdown-editor')).not.toBeNull();
  });

  it('a conflict offers no "switch anyway": the dialog only explains', async () => {
    const path = '/work/conflict.md';
    useEditorStore.setState({ mode: 'edit', tabs: [createTab(path, '<<<<<<< a\nx\n=======\ny\n>>>>>>> b\n')], activeTabId: path });
    render(<EditorPanel />);
    await flushLazyEditors();
    fireEvent.click(screen.getByRole('radio', { name: t('panels.editor.mode.edit') }));
    expect(screen.getByText(t('panels.editor.milkdownUnsafe.conflictModalTitle'))).not.toBeNull();
    expect(screen.queryByRole('button', { name: t('panels.editor.milkdownUnsafe.switchAnyway') })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: t('common.ok') }));
    await flushLazyEditors();
    expect(screen.queryByText(t('panels.editor.milkdownUnsafe.conflictModalTitle'))).toBeNull();
    expect(screen.getByTestId('code-editor')).not.toBeNull();
  });

  it('"switch anyway" then an external write adds conflict markers → back to Source with the conflict banner', async () => {
    useEditorStore.setState({ mode: 'source' });
    const { container } = render(<EditorPanel />);
    await flushLazyEditors();
    fireEvent.click(screen.getByRole('radio', { name: t('panels.editor.mode.edit') }));
    fireEvent.click(screen.getByRole('button', { name: t('panels.editor.milkdownUnsafe.switchAnyway') }));
    await flushLazyEditors();
    expect(screen.getByTestId('milkdown-editor')).not.toBeNull();
    act(() => {
      useEditorStore.getState().reloadFromDisk('/work/flow.md', `${unsafeContent}\n<<<<<<< HEAD\na\n=======\nb\n>>>>>>> x\n`);
    });
    await flushLazyEditors();
    expect(screen.queryByTestId('milkdown-editor')).toBeNull();
    expect(screen.getByTestId('code-editor')).not.toBeNull();
    expect(container.textContent).toContain(t('panels.editor.milkdownUnsafe.conflictBanner'));
    // 新原因作废了「仍然切换」:冲突解决后也不会自动回到 Milkdown
    expect(useEditorStore.getState().tabs[0]?.unsafeEditAccepted).toBe(false);
    expect(coApiMock.writeFile).not.toHaveBeenCalled();
  });

  it('explains conflict markers in the confirmation when Edit is chosen from Source', async () => {
    const path = '/work/conflict.md';
    const conflicted = '<<<<<<< HEAD\r\nours\r\n||||||| base\r\nbase\r\n=======\r\ntheirs\r\n>>>>>>> feature';
    useEditorStore.setState({ mode: 'source', tabs: [createTab(path, conflicted)], activeTabId: path });
    render(<EditorPanel />);
    await flushLazyEditors();
    fireEvent.click(screen.getByRole('radio', { name: t('panels.editor.mode.edit') }));
    expect(screen.getByText(t('panels.editor.milkdownUnsafe.conflictModalBody'))).not.toBeNull();
    expect(screen.queryByText(t('panels.editor.milkdownUnsafe.modalBody'))).toBeNull();
    expect(screen.queryByTestId('milkdown-editor')).toBeNull();
  });

  it('keeps the general banner for other unsafe syntax', async () => {
    const { container } = render(<EditorPanel />);
    await flushLazyEditors();
    expect(container.textContent).not.toContain(t('panels.editor.milkdownUnsafe.conflictBanner'));
  });
});
