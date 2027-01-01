// @vitest-environment jsdom
// BDD:保存冲突差异视图(真实 @codemirror/merge)。见同目录 README 契约 3。
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { completionStatus } from '@codemirror/autocomplete';
import { getOriginalDoc, MergeView } from '@codemirror/merge';
import { useEditorStore } from '@/stores/editor.store';
import {
  ConflictDiffPanel,
  DIFF_INSERT_INDICATOR,
  DIFF_REMOVE_INDICATOR,
  type ConflictDiffPanelProps,
} from '@/panels/Editor/ConflictDiffPanel';
import { makeChildDocument } from '../_helpers/child-document';
import { CONFLICT_DIFF_TITLE_KEY, conflictDiffPanelId } from '@/panels/Editor/conflict-diff-constants';
import { useEditorSelectionStatus } from '@/panels/Editor/editor-selection-status';
import { CONFLICT_DIFF_MAX_CHARS } from '@/panels/Editor/conflict-diff-model';
import { ThemeContext } from '@/theme/ThemeProvider';
import { setLocale, t } from '@/i18n';
import { runTextCommand } from '@/panels/Editor/editor-text-commands';
import { isEditorElement, isEditorTextElement } from '@/lib/editor-text-focus';
import { notify } from '@/notifications/notify';
import { FILE_NAME_TEXT_CLASS } from '@/lib/untrusted-text';
import { EXPLORER_DRAG_MIME } from '@/lib/explorer-drag';
import { editorCopyData } from '@/panels/Editor/codemirror-clipboard';

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  dirListeners: [] as Array<(dir: string, files?: readonly string[]) => void>,
  announce: vi.fn(),
  resolveConflict: vi.fn(async () => true),
}));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: mocks.readFile,
      onDirChanged: (cb: (dir: string, files?: readonly string[]) => void) => {
        mocks.dirListeners.push(cb);
        return () => {
          mocks.dirListeners.splice(mocks.dirListeners.indexOf(cb), 1);
        };
      },
    },
  },
}));
vi.mock('@/lib/announce', () => ({ announce: mocks.announce }));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/panels/Editor/conflict-compare', () => ({ resolveConflict: mocks.resolveConflict }));

const PATH = '/work/conflict.txt';
const DISK = 'alpha\nbeta\ngamma\ndelta\n';
const MINE = 'alpha\nBETA\ngamma\ndelta\nepsilon\n';

function setTab(path: string, content: string) {
  useEditorStore.setState({
    tabs: [{ id: path, filePath: path, content, originalContent: 'orig', dirty: true }],
    activeTabId: path,
  });
}

function renderPanel(path = PATH, api?: ConflictDiffPanelProps['api']) {
  const params = { tabId: path, groupId: 'editor', titleKey: CONFLICT_DIFF_TITLE_KEY, titleArgs: { name: 'x' } } as const;
  return render(
    <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
      <ConflictDiffPanel params={params} api={api} />
    </ThemeContext.Provider>,
  );
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const side = (s: 'a' | 'b') => document.querySelector<HTMLElement>(`.cm-merge-${s}`)!;
const viewOf = (s: 'a' | 'b') => EditorView.findFromDOM(side(s))!;
const docOf = (s: 'a' | 'b') => viewOf(s).state.doc.toString();

/** 注入到文档里的 CodeMirror 主题 CSS(StyleModule 在 jsdom 里写 <style>)。 */
const injectedCss = (): string =>
  [...document.querySelectorAll('style')].map((el) => el.textContent ?? '').join('\n').replace(/\s+/g, ' ');
/** 选择器(子串)命中的规则体,多条拼接。 */
const ruleBodies = (css: string, selector: RegExp): string =>
  Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    .filter((m) => selector.test(m[1]!))
    .map((m) => m[2]!)
    .join(' ');

beforeEach(() => {
  vi.clearAllMocks();
  mocks.dirListeners.length = 0;
  setLocale('zh');
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  mocks.readFile.mockResolvedValue({ ok: true, data: DISK });
  setTab(PATH, MINE);
});
afterEach(() => cleanup());

describe('两侧内容与高亮', () => {
  // VSCode diffEditor.renderIndicators(默认开):删除行 gutter「−」、新增行「+」,并排与内联都画 —— 色盲 / 强制颜色下不只靠红绿底。
  it('并排:左侧变更行 gutter 画「−」、右侧画「+」(形状不同的遮罩,颜色 = git 装饰色);强制颜色下保住指示符', async () => {
    renderPanel();
    await flush();
    expect(side('a').querySelectorAll('.cm-changeGutter .cm-changedLineGutter').length).toBeGreaterThan(0);
    expect(side('b').querySelectorAll('.cm-changeGutter .cm-changedLineGutter').length).toBeGreaterThan(0);
    const css = injectedCss();
    const minus = ruleBodies(css, /\.cm-merge-a \.cm-changedLineGutter::before/);
    const plus = ruleBodies(css, /\.cm-merge-b \.cm-changedLineGutter::before/);
    expect(minus).toContain(`mask-image: ${DIFF_REMOVE_INDICATOR}`.replace(/\s+/g, ' '));
    expect(plus).toContain(`mask-image: ${DIFF_INSERT_INDICATOR}`.replace(/\s+/g, ' '));
    expect(DIFF_REMOVE_INDICATOR).not.toBe(DIFF_INSERT_INDICATOR);
    for (const body of [minus, plus]) {
      expect(body).toMatch(/background-color: currentColor/);
      expect(body).toMatch(/mask-repeat: repeat-y/);
    }
    expect(ruleBodies(css, /\.cm-merge-a \.cm-changedLineGutter(?!::)/)).toMatch(/color: var\(--md-git-deleted\)/);
    expect(ruleBodies(css, /\.cm-merge-b \.cm-changedLineGutter(?!::)/)).toMatch(/color: var\(--md-git-added\)/);
    const forced = css.match(/@media \(forced-colors: active\) \{(.*?\})\s*\}/g)?.join(' ') ?? '';
    const forcedGutter = ruleBodies(forced, /\.cm-changeGutter \.cm-changedLineGutter/);
    expect(forcedGutter).toMatch(/forced-color-adjust: none/);
    expect(forcedGutter).toMatch(/color: CanvasText/);
    expect(ruleBodies(forced, /\.cm-changeGutter \.cm-deletedLineGutter/)).toMatch(/forced-color-adjust: none/);
    // @media 里的选择器都挂在主题类下(不是把「@media …」当成选择器前缀的无效规则)
    expect(css).not.toMatch(/@media \(forced-colors: active\)\s*[.&]/);
  });

  it('左 = 磁盘版本(只读),右 = 你的版本;逐行与行内差异高亮;读屏名称', async () => {
    renderPanel();
    await flush();
    expect(mocks.readFile).toHaveBeenCalledWith(PATH);
    expect(docOf('a')).toBe(DISK);
    expect(docOf('b')).toBe(MINE);
    expect(viewOf('a').state.readOnly).toBe(true);
    expect(viewOf('b').state.readOnly).toBe(false);
    expect(side('a').querySelectorAll('.cm-changedLine').length).toBeGreaterThan(0);
    expect(side('b').querySelectorAll('.cm-changedLine').length).toBeGreaterThan(0);
    expect(side('b').querySelector('.cm-changedText')).not.toBeNull();
    expect(side('a').querySelector('.cm-content')!.getAttribute('aria-label')).toBe(
      'conflict.txt（在磁盘上，只读），编辑器',
    );
    expect(side('b').querySelector('.cm-content')!.getAttribute('aria-label')).toBe('conflict.txt（你的版本），编辑器');
    expect(screen.getByRole('toolbar', { name: t('panels.editor.conflict_diff.toolbar') })).toBeTruthy();
    expect(screen.getByText('2 处差异')).toBeTruthy();
  });

  it('右侧输入即改原 tab;原 tab 的修改同步到右侧', async () => {
    renderPanel();
    await flush();
    act(() => {
      viewOf('b').dispatch({ changes: { from: 0, insert: 'zero\n' } });
    });
    expect(useEditorStore.getState().tabs[0]).toMatchObject({ content: `zero\n${MINE}`, dirty: true });
    act(() => {
      useEditorStore.getState().updateContent(PATH, 'from tab\n');
    });
    expect(docOf('b')).toBe('from tab\n');
  });

  it('CRLF 文档:右侧输入回写时保持 CRLF', async () => {
    setTab(PATH, 'a\r\nb\r\n');
    renderPanel();
    await flush();
    act(() => {
      viewOf('b').dispatch({ changes: { from: 0, insert: 'x' } });
    });
    expect(useEditorStore.getState().tabs[0]?.content).toBe('xa\r\nb\r\n');
  });

  // 第 291 轮 A1:行尾是文档属性(同 CodeEditor documentEolOf):无换行的文档按 tab.eol,打开后改选也跟上;左侧按磁盘内容行尾
  it('无换行的文档选了 CRLF:「你的版本」回车回写 CRLF、复制按 CRLF;之后改选 LF 同样跟上;左侧(磁盘)复制按其内容行尾', async () => {
    mocks.readFile.mockResolvedValue({ ok: true, data: 'p\r\nq\r\n' });
    useEditorStore.setState({
      tabs: [{ id: PATH, filePath: PATH, content: 'abc', originalContent: 'orig', dirty: true, eol: 'CRLF' }],
      activeTabId: PATH,
    });
    renderPanel();
    await flush();
    act(() => viewOf('b').dispatch({ changes: { from: 3, insert: '\nd' } }));
    expect(useEditorStore.getState().tabs[0]?.content).toBe('abc\r\nd');
    act(() => viewOf('b').dispatch({ selection: { anchor: 0, head: viewOf('b').state.doc.length } }));
    expect(editorCopyData(viewOf('b').state).text).toBe('abc\r\nd');
    act(() => viewOf('a').dispatch({ selection: { anchor: 0, head: viewOf('a').state.doc.length } }));
    expect(editorCopyData(viewOf('a').state).text).toBe('p\r\nq\r\n');
    // 换行删光后改选 LF(状态栏 / 命令面板改行尾):之后回车按 LF
    act(() => viewOf('b').dispatch({ changes: { from: 3, to: viewOf('b').state.doc.length } }));
    expect(useEditorStore.getState().tabs[0]?.content).toBe('abc');
    act(() => useEditorStore.setState({ tabs: useEditorStore.getState().tabs.map((x) => ({ ...x, eol: 'LF' as const })) }));
    act(() => viewOf('b').dispatch({ changes: { from: 3, insert: '\nd' } }));
    expect(useEditorStore.getState().tabs[0]?.content).toBe('abc\nd');
  });
});

// 第 284 轮 B 组:VSCode getCodeEditor 对差异编辑器取修改侧 → 状态栏光标位置项显示「你的版本」的位置(左侧光标移动不改变)
describe('状态栏光标位置(按差异 tab 登记)', () => {
  it('登记「你的版本」的光标位置,随选区变化;左侧光标移动不改变;卸载时移除', async () => {
    setTab(PATH, 'a\r\nbcd\r\n');
    const { unmount } = renderPanel();
    await flush();
    const probe = renderHook(() => useEditorSelectionStatus(PATH, conflictDiffPanelId(PATH)));
    expect(probe.result.current).toEqual({ line: 1, col: 1, selections: 1, chars: 0 });
    act(() => viewOf('b').dispatch({ selection: { anchor: 0, head: 5 } }));
    // CRLF:换行算 2(同代码编辑器)
    expect(probe.result.current).toEqual({ line: 2, col: 4, selections: 1, chars: 6 });
    act(() => viewOf('a').dispatch({ selection: { anchor: 2 } }));
    expect(probe.result.current).toEqual({ line: 2, col: 4, selections: 1, chars: 6 });
    unmount();
    expect(probe.result.current).toBeUndefined();
  });
});

describe('磁盘再次变化 → 左侧更新', () => {
  it('dir-changed 命中该文件 → 重读;别的文件不重读', async () => {
    renderPanel();
    await flush();
    mocks.readFile.mockResolvedValue({ ok: true, data: 'changed again\n' });
    await act(async () => {
      for (const l of [...mocks.dirListeners]) l('/work', ['other.txt']);
    });
    await flush();
    expect(mocks.readFile).toHaveBeenCalledTimes(1);
    await act(async () => {
      for (const l of [...mocks.dirListeners]) l('/work', ['conflict.txt']);
    });
    await flush();
    expect(mocks.readFile).toHaveBeenCalledTimes(2);
    expect(docOf('a')).toBe('changed again\n');
    // 右侧不受影响
    expect(docOf('b')).toBe(MINE);
  });

  it('读磁盘失败 → 提示原因;经常驻播报区 assertive 播一次,同一原因的重读不重播', async () => {
    mocks.readFile.mockResolvedValue({ ok: false, code: 'FS_NOT_FOUND', message: 'gone' });
    renderPanel();
    await flush();
    const note = document.querySelector('[data-conflict-diff-read-failed]')!;
    expect(note.textContent).toContain('无法读取磁盘上的文件');
    // 提示与内容同次出现,自身作 live region 多数读屏不播 → 只静态显示
    expect(note.closest('[role], [aria-live]')).toBeNull();
    const failedCalls = () => mocks.announce.mock.calls.filter((c) => String(c[0]).includes('无法读取磁盘上的文件'));
    expect(failedCalls()).toEqual([[note.textContent, expect.objectContaining({ politeness: 'assertive', doc: document })]]);
    await act(async () => {
      for (const l of [...mocks.dirListeners]) l('/work', ['conflict.txt']);
    });
    await flush();
    expect(mocks.readFile).toHaveBeenCalledTimes(2);
    expect(failedCalls()).toHaveLength(1);
  });
});

describe('差异导航', () => {
  it('下一处 / 上一处:跳到差异块、读屏播报位置与行号,工具栏显示第几处', async () => {
    renderPanel();
    await flush();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('panels.editor.conflict_diff.next') }));
    });
    expect(mocks.announce).toHaveBeenLastCalledWith('第 1 处差异，共 2 处，第 2 行', expect.anything());
    expect(screen.getByText('第 1 处差异，共 2 处')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('panels.editor.conflict_diff.next') }));
    });
    expect(mocks.announce).toHaveBeenLastCalledWith('第 2 处差异，共 2 处，第 5 行', expect.anything());
    // 循环:再下一处回到第 1 处;上一处回到第 2 处
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('panels.editor.conflict_diff.next') }));
    });
    expect(mocks.announce).toHaveBeenLastCalledWith('第 1 处差异，共 2 处，第 2 行', expect.anything());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('panels.editor.conflict_diff.previous') }));
    });
    expect(mocks.announce).toHaveBeenLastCalledWith('第 2 处差异，共 2 处，第 5 行', expect.anything());
  });

  // VSCode goToDiff 按行号:上一处取起始行小于光标行的最后一块。此前按字符位置,光标在块后一行行首被当成块内,上一处跳到第 2 处
  it('光标在差异块后一行的行首:上一处回到这一块', async () => {
    renderPanel();
    await flush();
    const b = viewOf('b');
    act(() => {
      b.dispatch({ selection: { anchor: b.state.doc.line(3).from } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('panels.editor.conflict_diff.previous') }));
    });
    expect(mocks.announce).toHaveBeenLastCalledWith('第 1 处差异，共 2 处，第 2 行', expect.anything());
    act(() => {
      b.dispatch({ selection: { anchor: b.state.doc.line(2).from + 1 } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('panels.editor.conflict_diff.next') }));
    });
    expect(mocks.announce).toHaveBeenLastCalledWith('第 2 处差异，共 2 处，第 5 行', expect.anything());
  });

  it('编辑器内 Alt+F5 = 下一处差异', async () => {
    renderPanel();
    await flush();
    const content = side('b').querySelector<HTMLElement>('.cm-content')!;
    await act(async () => {
      fireEvent.keyDown(content, { key: 'F5', code: 'F5', altKey: true });
    });
    expect(mocks.announce).toHaveBeenLastCalledWith('第 1 处差异，共 2 处，第 2 行', expect.anything());
  });

  // VSCode diffEditorWidget.goToDiff / _goTo:以修改侧(你的版本)的光标为准、移动修改侧的光标
  it('并排:工具栏「第几处」按右侧(你的版本)光标算,左侧光标移动不改变它', async () => {
    renderPanel();
    await flush();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('panels.editor.conflict_diff.next') }));
    });
    expect(screen.getByText('第 1 处差异，共 2 处')).toBeTruthy();
    // 左侧光标移到第 2 处差异(磁盘版本末尾,右侧多出的 epsilon 行对应处)
    act(() => {
      viewOf('a').dispatch({ selection: { anchor: DISK.length } });
    });
    expect(screen.getByText('第 1 处差异，共 2 处')).toBeTruthy();
  });

  it('并排:左侧按 Alt+F5 → 移动右侧光标到下一处并播报,焦点留在左侧', async () => {
    renderPanel();
    await flush();
    act(() => viewOf('a').focus());
    await act(async () => {
      fireEvent.keyDown(side('a').querySelector<HTMLElement>('.cm-content')!, { key: 'F5', code: 'F5', altKey: true });
    });
    expect(mocks.announce).toHaveBeenLastCalledWith('第 1 处差异，共 2 处，第 2 行', expect.anything());
    expect(viewOf('b').state.doc.lineAt(viewOf('b').state.selection.main.head).number).toBe(2);
    expect(screen.getByText('第 1 处差异，共 2 处')).toBeTruthy();
    expect(viewOf('a').hasFocus).toBe(true);
  });

  it('并排:磁盘再次变化 → 差异数与第几处随之刷新(按右侧光标)', async () => {
    renderPanel();
    await flush();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('panels.editor.conflict_diff.next') }));
    });
    expect(screen.getByText('第 1 处差异，共 2 处')).toBeTruthy();
    // 磁盘也加上 epsilon:只剩 BETA 一处,右侧光标仍在它上面
    mocks.readFile.mockResolvedValue({ ok: true, data: `${DISK}epsilon\n` });
    await act(async () => {
      for (const l of [...mocks.dirListeners]) l('/work', ['conflict.txt']);
    });
    await flush();
    expect(screen.getByText('第 1 处差异，共 1 处')).toBeTruthy();
  });

  it('两侧相同 → 没有差异,导航按钮禁用', async () => {
    mocks.readFile.mockResolvedValue({ ok: true, data: MINE });
    renderPanel();
    await flush();
    expect(screen.getByText('没有差异')).toBeTruthy();
    expect((screen.getByRole('button', { name: t('panels.editor.conflict_diff.next') }) as HTMLButtonElement).disabled).toBe(true);
  });

  // UTF-8 tab 文首是 U+FEFF:磁盘读回是「UTF-8 with BOM + 其后文字」,同一份字节(同保存前比对 / 外部同步)。此前第 1 行多一处看不见的差异
  it('UTF-8 tab 文首 U+FEFF、磁盘读成 UTF-8 with BOM 的同一份字节 → 没有差异', async () => {
    setTab(PATH, `\uFEFF${MINE}`);
    mocks.readFile.mockResolvedValue({ ok: true, data: MINE, encoding: 'utf8bom' });
    renderPanel();
    await flush();
    expect(screen.getByText('没有差异')).toBeTruthy();
  });
  // 先按行再按字符(同 VSCode):几十 KB 的文件只改分散几行,此前整篇按字符比较退回粗略匹配,并成横跨几百行的 1 处
  it('几十 KB 的文件改了分散的 4 行 → 4 处差异', async () => {
    const lines = Array.from({ length: 1000 }, (_, i) => `  const value${i} = compute(${i}, 'some longer text to make the file big');`);
    const disk = lines.join('\n') + '\n';
    setTab(PATH, lines.map((l, i) => ([50, 275, 500, 725].includes(i) ? `${l} // edited` : l)).join('\n') + '\n');
    mocks.readFile.mockResolvedValue({ ok: true, data: disk });
    renderPanel();
    await flush();
    expect(screen.getByText('4 处差异')).toBeTruthy();
  });
});

describe('Markdown 与大文件', () => {
  it('Markdown 按源码文本比较', async () => {
    const md = '/work/notes.md';
    setTab(md, '# Title\n\n**mine**\n');
    mocks.readFile.mockResolvedValue({ ok: true, data: '# Title\n\n**theirs**\n' });
    renderPanel(md);
    await flush();
    expect(docOf('b')).toBe('# Title\n\n**mine**\n');
    expect(docOf('a')).toBe('# Title\n\n**theirs**\n');
    expect(document.querySelector('.milkdown')).toBeNull();
  });

  it('两侧合计超过上限 → 不计算差异,显示提示;动作按钮仍可用', async () => {
    mocks.readFile.mockResolvedValue({ ok: true, data: 'x'.repeat(CONFLICT_DIFF_MAX_CHARS) });
    renderPanel();
    await flush();
    expect(document.querySelector('.cm-mergeView')).toBeNull();
    expect(screen.getByText(t('panels.editor.conflict_diff.too_large'))).toBeTruthy();
    // 提示只静态显示,经常驻播报区 polite 播一次(与内容同次出现的 live region 多数读屏不播)
    expect(screen.getByText(t('panels.editor.conflict_diff.too_large')).closest('[role], [aria-live]')).toBeNull();
    expect(mocks.announce.mock.calls.filter((c) => c[0] === t('panels.editor.conflict_diff.too_large'))).toEqual([
      [t('panels.editor.conflict_diff.too_large'), expect.objectContaining({ politeness: 'polite', doc: document })],
    ]);
    expect((screen.getByRole('button', { name: t('panels.editor.conflict_diff.accept') }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('工具栏动作', () => {
  it('接受我的版本 / 使用磁盘版本 → resolveConflict(tab, 组, accept / revert)', async () => {
    renderPanel();
    await flush();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('panels.editor.conflict_diff.accept') }));
    });
    expect(mocks.resolveConflict).toHaveBeenLastCalledWith(PATH, 'editor', 'accept');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('panels.editor.conflict_diff.revert') }));
    });
    expect(mocks.resolveConflict).toHaveBeenLastCalledWith(PATH, 'editor', 'revert');
    expect(t('panels.editor.conflict_diff.accept')).toBe('接受我的版本（覆盖磁盘）');
    expect(t('panels.editor.conflict_diff.revert')).toBe('使用磁盘版本（放弃我的更改）');
  });

  it('params 缺失(非 openConflictCompare 打开)→ 不渲染、不读盘', async () => {
    const { container } = render(<ConflictDiffPanel />);
    await flush();
    expect(container.textContent).toBe('');
    expect(mocks.readFile).not.toHaveBeenCalled();
  });

  it('原 tab 已不在 → 不渲染', async () => {
    const { container } = renderPanel('/work/none.txt');
    await flush();
    expect(container.textContent).toBe('');
  });
});

describe('并排对齐占位随行高 / 视口变化重算', () => {
  // @codemirror/merge 6.13.0:一侧视口变化时同步重算占位,但已排着一帧(非文档事务排的 mustMeasure = false)时跳过、那一帧到了
  // 也不测 —— 大跨度滚动后视口顶同步占位停在旧视口(两侧错开约千像素)。面板在行高 / 视口变化后让那一帧必测。
  it('非文档事务把两侧视口滚进未改动大段 → 下一帧 MergeView 重算占位', async () => {
    const lines = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join('\n');
    mocks.readFile.mockResolvedValue({ ok: true, data: `${lines}\nA\n` });
    setTab(PATH, `${lines}\nB\n`);
    renderPanel();
    await flush();
    const frame = () =>
      act(async () => {
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
      });
    await frame();
    await frame();
    const measure = vi.spyOn(MergeView.prototype as unknown as { measure: () => void }, 'measure');
    try {
      act(() => {
        for (const s of ['a', 'b'] as const) {
          const v = viewOf(s);
          v.dispatch({ effects: EditorView.scrollIntoView(v.state.doc.line(2000).from, { y: 'start' }) });
        }
      });
      expect(viewOf('a').viewport.from).toBeGreaterThan(1000);
      await frame();
      await frame();
      expect(measure).toHaveBeenCalled();
    } finally {
      measure.mockRestore();
    }
  });
});

describe('窄宽单栏内联(VSCode useInlineViewWhenSpaceIsLimited,宽 ≤ 900)', () => {
  // jsdom 无布局:差异区宽度由测试给,ResizeObserver 回调手动触发
  let width = 0;
  const observers: Array<() => void> = [];
  const realRect = Element.prototype.getBoundingClientRect;
  const realRO = globalThis.ResizeObserver;
  beforeEach(() => {
    width = 0;
    observers.length = 0;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this instanceof HTMLElement && this.hasAttribute('data-conflict-diff-body')) return new DOMRect(0, 0, width, 500);
      return realRect.call(this);
    };
    globalThis.ResizeObserver = class {
      private readonly cb: () => void;
      constructor(cb: () => void) {
        this.cb = cb;
      }
      observe() {
        observers.push(this.cb);
      }
      unobserve() {}
      disconnect() {
        const i = observers.indexOf(this.cb);
        if (i >= 0) observers.splice(i, 1);
      }
    } as unknown as typeof ResizeObserver;
  });
  afterEach(() => {
    Element.prototype.getBoundingClientRect = realRect;
    globalThis.ResizeObserver = realRO;
  });
  const resize = (w: number) =>
    act(() => {
      width = w;
      for (const cb of [...observers]) cb();
    });

  it('宽 ≤ 900:单个可编辑编辑器 = 你的版本,磁盘版本被改掉的行以只读块显示;标题合成一行;导航照常', async () => {
    width = 600;
    renderPanel();
    await flush();
    expect(document.querySelector('.cm-mergeView')).toBeNull();
    expect(document.querySelector('.cm-merge-a')).toBeNull();
    expect(docOf('b')).toBe(MINE);
    expect(viewOf('b').state.readOnly).toBe(false);
    expect(getOriginalDoc(viewOf('b').state).toString()).toBe(DISK);
    expect(side('b').querySelector('.cm-deletedChunk')!.textContent).toContain('beta');
    // 无逐块接受 / 拒绝按钮(动作只在工具栏)
    expect(side('b').querySelector('.cm-chunkButtons')).toBeNull();
    expect(side('b').querySelector('.cm-content')!.getAttribute('aria-label')).toBe('conflict.txt（你的版本），编辑器');
    expect(screen.getByText('2 处差异')).toBeTruthy();
    expect(document.querySelector('[data-conflict-diff-sides]')!.textContent).toBe(
      `${t('panels.editor.conflict_diff.disk_side', { name: 'conflict.txt' })} ↔ ${t('panels.editor.conflict_diff.mine_side', { name: 'conflict.txt' })}`,
    );
    // 两侧标题里的文件名:开头 / 结尾 / 连续空格照原样显示(BDD: file-name-invisible-chars)
    for (const el of document.querySelectorAll('[data-conflict-diff-sides] > div')) {
      expect(el.className.split(' ')).toEqual(expect.arrayContaining(FILE_NAME_TEXT_CLASS.split(' ')));
      expect(el.className.split(' ')).not.toContain('truncate');
    }
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('panels.editor.conflict_diff.next') }));
    });
    expect(mocks.announce).toHaveBeenLastCalledWith('第 1 处差异，共 2 处，第 2 行', expect.anything());
  });

  it('内联:磁盘版本被删 / 改掉的只读块 gutter 每行一个「−」(repeat-y,1lh 一个),你的版本的新增 / 改动行「+」', async () => {
    width = 600;
    renderPanel();
    await flush();
    expect(side('b').querySelector('.cm-changeGutter .cm-deletedLineGutter')).not.toBeNull();
    expect(side('b').querySelector('.cm-changeGutter .cm-changedLineGutter')).not.toBeNull();
    const css = injectedCss();
    const minus = ruleBodies(css, /\.cm-deletedLineGutter::before/);
    expect(minus).toContain(`mask-image: ${DIFF_REMOVE_INDICATOR}`);
    expect(minus).toMatch(/mask-size: 100% 1lh/);
    expect(ruleBodies(css, /\.cm-merge-b \.cm-changedLineGutter::before/)).toContain(`mask-image: ${DIFF_INSERT_INDICATOR}`);
  });

  it('宽度跨过阈值随之切换:你的版本内容(含未保存输入)/ 光标 / 焦点不丢,磁盘版本不变', async () => {
    width = 1200;
    renderPanel();
    await flush();
    expect(document.querySelector('.cm-mergeView')).not.toBeNull();
    act(() => {
      viewOf('b').dispatch({ changes: { from: 0, insert: 'typed\n' }, selection: { anchor: 3 } });
      viewOf('b').focus();
    });
    resize(700);
    expect(document.querySelector('.cm-mergeView')).toBeNull();
    expect(docOf('b')).toBe(`typed\n${MINE}`);
    expect(viewOf('b').state.selection.main.head).toBe(3);
    expect(viewOf('b').hasFocus).toBe(true);
    expect(getOriginalDoc(viewOf('b').state).toString()).toBe(DISK);
    // 内联时继续输入 → 原 tab
    act(() => {
      viewOf('b').dispatch({ changes: { from: 0, insert: 'more ' } });
    });
    expect(useEditorStore.getState().tabs[0]?.content).toBe(`more typed\n${MINE}`);
    resize(1000);
    expect(document.querySelector('.cm-mergeView')).not.toBeNull();
    expect(docOf('a')).toBe(DISK);
    expect(docOf('b')).toBe(`more typed\n${MINE}`);
    expect(viewOf('b').hasFocus).toBe(true);
    expect(useEditorStore.getState().tabs[0]?.content).toBe(`more typed\n${MINE}`);
    // 并排时两栏标题同样照原样显示文件名空格
    const sides = document.querySelectorAll('[data-conflict-diff-sides] > div');
    expect(sides).toHaveLength(2);
    for (const el of sides) expect(el.className.split(' ')).toEqual(expect.arrayContaining(FILE_NAME_TEXT_CLASS.split(' ')));
  });

  // popout:面板移到子窗只移动 DOM、不重挂。主窗的 ResizeObserver 观察子窗里的元素要等主窗下一次渲染才派发 →
  // 面板 location 变化后用子窗的 ResizeObserver 重新观察。
  it('面板移到 popout 子窗后:子窗变窄 → 由子窗的 ResizeObserver 切换为内联', async () => {
    width = 1200;
    let onLocation: (() => void) | null = null;
    const api = {
      onDidLocationChange: (cb: () => void) => {
        onLocation = cb;
        return { dispose: () => {} };
      },
    } as unknown as ConflictDiffPanelProps['api'];
    const child = makeChildDocument();
    const childObservers: Array<() => void> = [];
    (child.win as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      private readonly cb: () => void;
      constructor(cb: () => void) {
        this.cb = cb;
      }
      observe() {
        childObservers.push(this.cb);
      }
      disconnect() {
        const i = childObservers.indexOf(this.cb);
        if (i >= 0) childObservers.splice(i, 1);
      }
    };
    try {
      const { container } = renderPanel(PATH, api);
      await flush();
      expect(container.querySelector('.cm-mergeView')).not.toBeNull();
      child.host.appendChild(container);
      await act(async () => {
        onLocation!();
        await Promise.resolve();
      });
      expect(childObservers.length).toBeGreaterThan(0);
      act(() => {
        width = 700;
        for (const cb of [...childObservers]) cb();
      });
      expect(container.querySelector('.cm-mergeView')).toBeNull();
      expect(container.querySelector('.cm-deletedChunk')).not.toBeNull();
    } finally {
      cleanup();
      child.dispose();
    }
  });

  // 第 266 轮 B 组 1:面板移到子窗后两侧视图仍按主窗文档取选区 → 子窗里点第 2 行输入落到别处。location 变化落定后按所在文档重绑。
  it('面板移到 popout 子窗后:两侧视图按子窗文档重绑 root', async () => {
    width = 1200;
    let onLocation: (() => void) | null = null;
    const api = {
      onDidLocationChange: (cb: () => void) => {
        onLocation = cb;
        return { dispose: () => {} };
      },
    } as unknown as ConflictDiffPanelProps['api'];
    const child = makeChildDocument();
    try {
      const { container } = renderPanel(PATH, api);
      await flush();
      const views = () => [...container.querySelectorAll<HTMLElement>('.cm-editor')].map((el) => EditorView.findFromDOM(el)!);
      expect(views()).toHaveLength(2);
      child.host.appendChild(container);
      await act(async () => {
        onLocation!();
        await Promise.resolve();
      });
      for (const v of views()) expect(v.root).toBe(child.doc);
    } finally {
      cleanup();
      child.dispose();
    }
  });

  it('宽度 0(dock tab 隐藏)不切换', async () => {
    width = 600;
    renderPanel();
    await flush();
    resize(0);
    expect(document.querySelector('.cm-mergeView')).toBeNull();
    expect(document.querySelector('.cm-deletedChunk')).not.toBeNull();
  });

  it('内联时磁盘再次变化 → 被删 / 改的只读块随之更新;CRLF 文档输入回写保持 CRLF', async () => {
    setTab(PATH, 'a\r\nb\r\n');
    mocks.readFile.mockResolvedValue({ ok: true, data: 'a\r\nOLD\r\n' });
    width = 500;
    renderPanel();
    await flush();
    expect(side('b').querySelector('.cm-deletedChunk')!.textContent).toContain('OLD');
    mocks.readFile.mockResolvedValue({ ok: true, data: 'a\r\nNEWER\r\n' });
    await act(async () => {
      for (const l of [...mocks.dirListeners]) l('/work', ['conflict.txt']);
    });
    await flush();
    expect(getOriginalDoc(viewOf('b').state).toString()).toBe('a\nNEWER\n');
    expect(side('b').querySelector('.cm-deletedChunk')!.textContent).toContain('NEWER');
    // 磁盘改得与你的版本相同 → 工具栏随之「没有差异」、导航禁用(原文更新只是 originalDocChangeEffect,无文档 / 选区变化)
    expect(screen.getByText('1 处差异')).toBeTruthy();
    mocks.readFile.mockResolvedValue({ ok: true, data: 'a\r\nb\r\n' });
    await act(async () => {
      for (const l of [...mocks.dirListeners]) l('/work', ['conflict.txt']);
    });
    await flush();
    expect(screen.getByText('没有差异')).toBeTruthy();
    expect((screen.getByRole('button', { name: t('panels.editor.conflict_diff.next') }) as HTMLButtonElement).disabled).toBe(true);
    act(() => {
      viewOf('b').dispatch({ changes: { from: 0, insert: 'x' } });
    });
    expect(useEditorStore.getState().tabs[0]?.content).toBe('xa\r\nb\r\n');
  });
});

describe('工具栏窄宽', () => {
  it('工具栏可换行、按钮组靠右整体换到下一行;状态文字可截断;放不下时横向滚动而不是盖住代码', async () => {
    renderPanel();
    await flush();
    const bar = screen.getByRole('toolbar', { name: t('panels.editor.conflict_diff.toolbar') });
    expect(bar.className).toContain('flex-wrap');
    expect(bar.className).toContain('overflow-x-auto');
    expect(bar.className).not.toMatch(/(^|\s)h-9(\s|$)/);
    const accept = screen.getByRole('button', { name: t('panels.editor.conflict_diff.accept') });
    const group = accept.parentElement!;
    expect(group).toContain(screen.getByRole('button', { name: t('panels.editor.conflict_diff.revert') }));
    expect(group.className).toContain('ml-auto');
    expect(group.className).toContain('flex-wrap');
    expect(screen.getByText('2 处差异').className).toContain('truncate');
  });
});

// VSCode 差异编辑器两侧都是完整编辑器:修改侧可编辑命令全可用,只读侧查找 / 选择可用。文本命令的键已从 CodeMirror 键表去掉、
// 经命令注册表分发(editorTextFocus / editorFocus),此前两侧没有文本编辑器标记 → 全部无效。
describe('两侧是文本编辑器:文本命令作用于获焦的一侧', () => {
  const JS = '/work/conflict.js';
  const run = (id: string) => act(() => runTextCommand(id));
  const searchPanel = (s: 'a' | 'b') => side(s).querySelector('.cm-search');

  beforeEach(async () => {
    mocks.readFile.mockResolvedValue({ ok: true, data: 'let a = 1;\nlet b = 2;\n' });
    setTab(JS, 'let a = 1;\nlet b = 3;\n');
    renderPanel(JS);
    await flush();
    // 语言包(注释符号)加载完再测
    await vi.waitFor(() => expect(viewOf('b').state.languageDataAt('commentTokens', 0)).not.toHaveLength(0));
  });

  it('两侧正文 editorTextFocus / editorFocus 成立', () => {
    for (const s of ['a', 'b'] as const) {
      const content = side(s).querySelector('.cm-content')!;
      expect(isEditorTextElement(content)).toBe(true);
      expect(isEditorElement(content)).toBe(true);
    }
  });

  it('右侧(你的版本)获焦:⌘/ 注释、⌥↓ 移行、⌘D 选词、⌘F 在右侧打开查找;改动写回原 tab', () => {
    act(() => viewOf('b').focus());
    run('editor.action.commentLine');
    expect(docOf('b')).toBe('// let a = 1;\nlet b = 3;\n');
    expect(useEditorStore.getState().tabs[0]?.content).toBe('// let a = 1;\nlet b = 3;\n');
    run('editor.action.moveLinesDownAction');
    expect(docOf('b')).toBe('let b = 3;\n// let a = 1;\n');
    act(() => viewOf('b').dispatch({ selection: { anchor: 1 } }));
    run('editor.action.addSelectionToNextFindMatch');
    const sel = viewOf('b').state.selection.main;
    expect(viewOf('b').state.sliceDoc(sel.from, sel.to)).toBe('let');
    run('actions.find');
    expect(searchPanel('b')).not.toBeNull();
    expect(searchPanel('a')).toBeNull();
    // 左侧(磁盘版本)不受影响
    expect(docOf('a')).toBe('let a = 1;\nlet b = 2;\n');
  });

  it('左侧(磁盘版本,只读)获焦:⌘/ / ⌥↓ 不改文档,⌘D 选词与 ⌘F 查找可用;右侧不受影响', () => {
    act(() => viewOf('a').focus());
    run('editor.action.commentLine');
    run('editor.action.moveLinesDownAction');
    run('editor.action.triggerSuggest');
    expect(docOf('a')).toBe('let a = 1;\nlet b = 2;\n');
    expect(docOf('b')).toBe('let a = 1;\nlet b = 3;\n');
    act(() => viewOf('a').dispatch({ selection: { anchor: 1 } }));
    run('editor.action.addSelectionToNextFindMatch');
    const sel = viewOf('a').state.selection.main;
    expect(viewOf('a').state.sliceDoc(sel.from, sel.to)).toBe('let');
    run('actions.find');
    expect(searchPanel('a')).not.toBeNull();
    expect(searchPanel('b')).toBeNull();
  });

  // 第 210 轮 B 组 3:补全扩展自带键表的 ⌃Space(startCompletion)不判只读,左侧仍弹补全。VSCode triggerSuggest precondition 含 writable。
  it('只读侧按 ⌃Space 不弹补全;右侧照常', () => {
    const ctrlSpace = (s: 'a' | 'b') =>
      runScopeHandlers(viewOf(s), new KeyboardEvent('keydown', { key: ' ', code: 'Space', ctrlKey: true }), 'editor');
    act(() => viewOf('a').focus());
    act(() => void ctrlSpace('a'));
    expect(completionStatus(viewOf('a').state)).toBeNull();
    act(() => viewOf('b').focus());
    act(() => void ctrlSpace('b'));
    expect(completionStatus(viewOf('b').state)).not.toBeNull();
  });

  it('只读侧不执行编辑类命令(VSCode precondition writable):重命名 / 快速修复不弹「没有结果」;右侧照常', () => {
    const info = vi.spyOn(notify, 'info').mockImplementation(() => {});
    try {
      act(() => viewOf('a').focus());
      run('editor.action.rename');
      run('editor.action.quickFix');
      expect(info).not.toHaveBeenCalled();
      act(() => viewOf('b').focus());
      run('editor.action.rename');
      expect(info).toHaveBeenCalledTimes(1);
    } finally {
      info.mockRestore();
    }
  });
});

// 第 266 轮 B 组 2 / 3:右侧与代码编辑器同一 Tab 键表;拖来的文件不改两侧文档(事件冒泡给 dockview 打开),文字拖动照常。
describe('Tab 缩进与拖放', () => {
  const tabKey = (s: 'a' | 'b', shiftKey = false) =>
    runScopeHandlers(viewOf(s), new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', shiftKey }), 'editor');

  it('右侧 Tab 缩进当前行、⇧Tab 反缩进,写回原 tab;只读的左侧不处理 Tab(焦点照常移出)', async () => {
    renderPanel();
    await flush();
    act(() => viewOf('b').dispatch({ selection: { anchor: 0 } }));
    let handled = false;
    act(() => void (handled = tabKey('b')));
    expect(handled).toBe(true);
    expect(docOf('b')).toBe(`    ${MINE}`);
    expect(useEditorStore.getState().tabs[0]?.content).toBe(`    ${MINE}`);
    act(() => void tabKey('b', true));
    expect(docOf('b')).toBe(MINE);
    expect(tabKey('a')).toBe(false);
    expect(docOf('a')).toBe(DISK);
  });

  function fileDrop(kind: 'explorer' | 'os'): Event {
    const event = new Event('drop', { bubbles: true, cancelable: true });
    const dataTransfer =
      kind === 'explorer'
        ? {
            types: [EXPLORER_DRAG_MIME, 'text/plain'],
            files: [],
            getData: (f: string) =>
              f === EXPLORER_DRAG_MIME ? JSON.stringify([{ path: '/work/b.ts', isDirectory: false }]) : f === 'text/plain' ? '/work/b.ts' : '',
          }
        : { types: ['Files'], files: [], items: [], getData: () => '' };
    Object.defineProperties(event, { dataTransfer: { value: dataTransfer }, clientX: { value: 0 }, clientY: { value: 0 } });
    return event;
  }

  it.each(['explorer', 'os'] as const)('%s 文件放到两侧:不改文档、阻止内建插入,事件冒泡(dockview 打开)', async (kind) => {
    const { container } = renderPanel();
    await flush();
    let bubbled = 0;
    const onDrop = () => bubbled++;
    container.addEventListener('drop', onDrop);
    for (const s of ['a', 'b'] as const) {
      viewOf(s).posAtCoords = (() => 0) as never;
      const e = fileDrop(kind);
      act(() => void side(s).querySelector('.cm-content')!.dispatchEvent(e));
      expect(e.defaultPrevented).toBe(true);
    }
    expect(bubbled).toBe(2);
    expect(docOf('a')).toBe(DISK);
    expect(docOf('b')).toBe(MINE);
    container.removeEventListener('drop', onDrop);
  });
});

// BDD: src/__tests__/long-session-accumulation/ 契约 1 —— 主题扩展是模块级常量,重复打开不往文档样式表追加规则。
describe('重复打开不累积 CSS 规则', () => {
  it('打开 → 关闭 5 次,规则数与第一次打开后相同', async () => {
    const ruleCount = () => Array.from(document.styleSheets).reduce((n, s) => n + s.cssRules.length, 0);
    const openOnce = async () => {
      const r = renderPanel();
      await flush();
      r.unmount();
    };
    await openOnce();
    const base = ruleCount();
    expect(base).toBeGreaterThan(0);
    for (let i = 0; i < 5; i++) await openOnce();
    expect(ruleCount()).toBe(base);
  });
});

// React 未使用警告防护(JSX 运行时)
void React;
