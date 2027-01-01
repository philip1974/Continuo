// @vitest-environment jsdom
// BDD: quick-open-modal —— 选中项在列表重排后跟着原来那一项(VSCode pickerQuickAccess:慢结果到达时保留活动项,
// microsoft/vscode#102480)。此前只按下标记:扫描结果到达、列表重排后选中项落到别的文件,Enter 打开的不是用户选的那个。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';

vi.mock('../../panels/Editor/editor-engine-loaders', async (orig) => ({
  ...(await orig<object>()),
  preloadCodeEditorEngine: () => Promise.resolve(),
}));
vi.mock('../../plugins/quick-open/walk-files', () => ({ walkWorkspaceFiles: vi.fn() }));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 28,
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: vi.fn(),
  }),
}));

import { QuickOpenModal } from '@/plugins/quick-open/QuickOpenModal';
import { useQuickOpenStore, type QuickOpenFile } from '@/plugins/quick-open/store';
import { walkWorkspaceFiles } from '@/plugins/quick-open/walk-files';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { createTab, useEditorStore } from '@/stores/editor.store';

const walkMock = vi.mocked(walkWorkspaceFiles);
const file = (abs: string): QuickOpenFile => {
  const relPath = abs.slice('/proj/'.length);
  return { absPath: abs, relPath, relPathLower: relPath.toLowerCase(), name: relPath.slice(relPath.lastIndexOf('/') + 1) };
};
const rowTexts = () => Array.from(document.querySelectorAll('[role=option]')).map((r) => r.textContent ?? '');
const selectedText = () => document.querySelector('[role=option][aria-selected=true]')?.textContent ?? '';

beforeEach(() => {
  localStorage.clear();
  walkMock.mockReset();
  useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
  useQuickOpenStore.setState({ isOpen: false, query: '', selectedIndex: 0, results: [], resultsRoot: null, loading: false, scanFailed: false });
  useEditorStore.setState({ tabs: [], activeTabId: null, groups: [{ id: 'editor', tabIds: [], activeTabId: null }], activeGroupId: 'editor' });
});
afterEach(() => cleanup());

describe('Quick Open:列表重排后选中项跟着原来那一项', () => {
  it('扫描期间 ↓ 选中 foo-bar.ts,扫描结果到达重排 → 仍选中 foo-bar.ts', async () => {
    let resolve!: (r: { ok: true; data: QuickOpenFile[] }) => void;
    walkMock.mockImplementation(() => new Promise((r) => (resolve = r)));
    useEditorStore.getState().openTab(createTab('/proj/x/foo-bar.ts', ''));
    useEditorStore.getState().openTab(createTab('/proj/foo.ts', ''));
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    const input = document.querySelector<HTMLInputElement>('input')!;
    fireEvent.change(input, { target: { value: 'foo' } });
    await waitFor(() => expect(rowTexts()).toHaveLength(2));
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(selectedText()).toContain('foo-bar.ts');
    await act(async () => {
      resolve({ ok: true, data: ['/proj/foo.ts', '/proj/x/foo-bar.ts', '/proj/src/foo.tsx', '/proj/lib/foo.md'].map(file) });
    });
    await waitFor(() => expect(rowTexts()).toHaveLength(4));
    expect(selectedText()).toContain('foo-bar.ts');
  });

  it('没移动过选中项(第一项)→ 重排后仍选第一项', async () => {
    let resolve!: (r: { ok: true; data: QuickOpenFile[] }) => void;
    walkMock.mockImplementation(() => new Promise((r) => (resolve = r)));
    useEditorStore.getState().openTab(createTab('/proj/x/foo-bar.ts', ''));
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    const input = document.querySelector<HTMLInputElement>('input')!;
    fireEvent.change(input, { target: { value: 'foo' } });
    await waitFor(() => expect(rowTexts()).toHaveLength(1));
    await act(async () => {
      resolve({ ok: true, data: ['/proj/foo.ts', '/proj/x/foo-bar.ts'].map(file) });
    });
    await waitFor(() => expect(rowTexts()).toHaveLength(2));
    expect(useQuickOpenStore.getState().selectedIndex).toBe(0);
  });
});
