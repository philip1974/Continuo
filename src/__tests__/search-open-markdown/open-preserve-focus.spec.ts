// BDD: search-open-markdown —— 搜索结果单击 / Space 以 preserveFocus 打开 Markdown(编辑 / 预览模式):定位请求带 focus:false,
// 焦点留在结果树(VSCode ResourceNavigator.onPointer / list.toggleExpand);双击 / Enter 照常聚焦。见同目录 README。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openFileInEditor } from '@/plugins/co-app';
import { openFileByPath } from '@/panels/Editor/editor-file-actions';
import { useEditorStore } from '@/stores/editor.store';
import { revealInMarkdown } from '@/panels/Editor/markdown-reveal-registry';

vi.mock('@/panels/Editor/editor-file-actions', () => ({ openFileByPath: vi.fn() }));
vi.mock('@/panels/Editor/markdown-reveal-registry', () => ({ revealInMarkdown: vi.fn(), markdownViewLine: () => null }));
vi.mock('@/lib/co-api', () => ({ coApi: { fs: { readFile: vi.fn(), writeFile: vi.fn() } } }));

const MD = '/work/readme.md';
const CONTENT = '# title\n\nfoo bar\n';

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(openFileByPath).mockImplementation(async (p) => ({ ok: true, data: undefined, path: p }));
  vi.mocked(revealInMarkdown).mockResolvedValue('applied');
  useEditorStore.setState({
    tabs: [{ id: MD, filePath: MD, content: CONTENT, originalContent: CONTENT, dirty: false }],
    activeTabId: MD,
    mode: 'edit',
  } as Partial<ReturnType<typeof useEditorStore.getState>>);
});

describe('Markdown 结果的打开方式', () => {
  it('preserveFocus → 定位请求带 focus:false;缺省聚焦(定位那一刻按焦点意图判断,焦点没被移走 → 聚焦)', async () => {
    await openFileInEditor(MD, { line: 3, column: 1, length: 3 }, { preview: true }, { preserveFocus: true });
    expect(revealInMarkdown).toHaveBeenLastCalledWith(MD, { line: 3, column: 1, length: 3, focus: false, stillWanted: expect.any(Function) });
    await openFileInEditor(MD, { line: 3, column: 1, length: 3 }, { preview: false });
    const target = vi.mocked(revealInMarkdown).mock.lastCall![1];
    expect(target).toMatchObject({ line: 3, column: 1, length: 3 });
    expect(typeof target.focus === 'function' ? target.focus() : target.focus).toBe(true);
  });
});
