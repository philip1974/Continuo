// @vitest-environment jsdom
// BDD:编辑器面板与编辑引擎预取后,首次挂载同步渲染出编辑器(恢复会话 / 首次打开文件不再空白约 300ms)。见同目录 README。
import { Suspense, createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('../../panels/Editor/MilkdownEditor', () => ({
  MilkdownEditor: ({ defaultValue }: { defaultValue: string }) => <div data-testid="milkdown-editor">{defaultValue}</div>,
}));
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn(),
      writeFile: vi.fn(async () => ({ ok: true as const, data: undefined })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));
vi.mock('../../notifications/notify', () => ({ notify: { error: vi.fn() } }));

import { useEditorStore } from '../../stores/editor.store';
import {
  editorPanelView,
  loadCodeEditorModule,
  loadEditorPanelModule,
  loadMilkdownEditorModule,
} from '../../panels/Editor/editor-engine-loaders';

afterEach(() => cleanup());

const tab = (id: string, content: string) => ({ id, filePath: id, content, originalContent: content, dirty: false });
const mount = () =>
  render(createElement(Suspense, { fallback: <p>suspended</p> }, createElement(editorPanelView.Component)));

describe('编辑器面板 + 引擎预取后首次挂载同步渲染', () => {
  it('Markdown 编辑模式(Milkdown)', async () => {
    await Promise.all([loadEditorPanelModule(), loadMilkdownEditorModule()]);
    useEditorStore.setState({ tabs: [tab('/a.md', '# hi')], activeTabId: '/a.md', mode: 'edit' });
    mount();
    expect(screen.queryByText('suspended')).toBeNull();
    expect(screen.getByTestId('milkdown-editor').textContent).toBe('# hi');
  });

  it('代码文件(CodeEditor)', async () => {
    await Promise.all([loadEditorPanelModule(), loadCodeEditorModule()]);
    useEditorStore.setState({ tabs: [tab('/a.ts', 'const a = 1')], activeTabId: '/a.ts', mode: 'source' });
    mount();
    expect(screen.queryByText('suspended')).toBeNull();
    expect(screen.getByTestId('code-editor').textContent).toBe('const a = 1');
  });
});
