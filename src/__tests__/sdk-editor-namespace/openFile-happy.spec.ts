import { beforeEach, describe, expect, it, vi } from 'vitest';
import { coApp } from '@/plugins/co-app';
import { openFileByPath } from '@/panels/Editor/editor-file-actions';
import { useEditorStore } from '@/stores/editor.store';

vi.mock('@/panels/Editor/editor-file-actions', () => ({
  openFileByPath: vi.fn(),
}));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn(),
      writeFile: vi.fn(),
    },
  },
}));

const mockedOpenFileByPath = vi.mocked(openFileByPath);

beforeEach(() => {
  vi.clearAllMocks();
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    mode: 'edit',
  });
});

describe('app.editor.openFile happy path', () => {
  it('T1 opens a file without line and reports no-line-arg', async () => {
    mockedOpenFileByPath.mockImplementation(async (p) => ({ ok: true, data: undefined, path: p }));

    const result = await coApp.editor.openFile('/work/a.ts');

    expect(mockedOpenFileByPath).toHaveBeenCalledWith(
      '/work/a.ts',
      expect.objectContaining({ fs: expect.anything() }),
      { onSuperseded: expect.any(Function) }, // 插件 API 不指定打开方式(只带被超越回调)(新开常驻,已开着的不变;BDD: src/__tests__/editor-preview-tab/)
    );
    expect(result).toEqual({
      ok: true,
      lineApplied: false,
      reason: 'no-line-arg',
    });
  });

  it('T2 delegates already-open files to openFileByPath switch behavior', async () => {
    useEditorStore.setState({
      tabs: [
        {
          id: '/work/a.ts',
          filePath: '/work/a.ts',
          content: 'cached',
          originalContent: 'cached',
          dirty: false,
        },
      ],
      activeTabId: '/work/other.ts',
      mode: 'edit',
    });
    mockedOpenFileByPath.mockImplementation(async (p) => ({ ok: true, data: undefined, path: p }));

    const result = await coApp.editor.openFile('/work/a.ts');

    expect(mockedOpenFileByPath).toHaveBeenCalledWith(
      '/work/a.ts',
      expect.any(Object),
      { onSuperseded: expect.any(Function) },
    );
    expect(result).toEqual({
      ok: true,
      lineApplied: false,
      reason: 'no-line-arg',
    });
  });

  it('T3 delegates unopened files to create and open', async () => {
    mockedOpenFileByPath.mockImplementation(async (p) => ({ ok: true, data: undefined, path: p }));

    const result = await coApp.editor.openFile('/work/new.ts');

    expect(mockedOpenFileByPath).toHaveBeenCalledTimes(1);
    expect(mockedOpenFileByPath).toHaveBeenCalledWith(
      '/work/new.ts',
      expect.any(Object),
      { onSuperseded: expect.any(Function) },
    );
    expect(result.ok).toBe(true);
  });
});

