// @vitest-environment jsdom
// BDD:Markdown 切换 源码 / 编辑 / 预览 时按源码行交接阅读位置与光标(见同目录 README「交接」)。
// CodeMirror 与 Milkdown 都用真实实例;jsdom 无布局,顶部可见行的测量由 e2e(tests/e2e/markdown-mode-position.spec.ts)覆盖,
// 这里钉交接契约:谁记、谁取、同模式不取、光标按行带过去。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Crepe as CrepeType } from '@milkdown/crepe';
import { EditorView } from '@codemirror/view';
import { EditorState, type SelectionRange } from '@codemirror/state';
import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { applySourceModeAnchor, restoredTopLineScrollHandler } from '../../panels/Editor/codemirror-mode-anchor';
import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';
import { EditorGroupIdContext } from '../../panels/Editor/editor-group-context';
import { ThemeContext } from '../../theme/ThemeProvider';
import { createTab, useEditorStore } from '../../stores/editor.store';
import {
  clearEditorViewStates,
  renameEditorViewStates,
  retainEditorViewStates,
  saveMarkdownModeAnchor,
  takeMarkdownAnchor,
  takeMarkdownModeAnchor,
} from '../../panels/Editor/editor-view-state-cache';
import { parseMarkdownTree, sourceLineAtPos, type PmNode, type RemarkLike } from '../../panels/Editor/markdown-position-map';

const instances = vi.hoisted(() => [] as CrepeType[]);

vi.mock('@milkdown/crepe', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@milkdown/crepe')>();
  class RecordingCrepe extends mod.Crepe {
    constructor(...args: ConstructorParameters<typeof mod.Crepe>) {
      super(...args);
      instances.push(this);
    }
  }
  return { ...mod, Crepe: RecordingCrepe };
});

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

const TAB = '/w/doc.md';
const DOC = ['# Title', '', 'Para one', '', '- a', '- b', '', '```js', 'x = 1', 'y = 2', '```', '', 'End', ''].join('\n');
//            1          2   3           4   5      6      7   8        9        10       11     12  13

interface PmView {
  state: { doc: PmNode & { resolve(p: number): unknown }; selection: { head: number; constructor: { near(p: unknown): unknown } }; tr: { setSelection(s: unknown): unknown } };
  dispatch(tr: unknown): void;
}

function withTheme(node: React.ReactElement): React.ReactElement {
  return <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>{node}</ThemeContext.Provider>;
}

async function waitCrepe(): Promise<{ crepe: CrepeType; view: PmView }> {
  for (let i = 0; i < 200; i++) {
    const crepe = instances.at(-1);
    try {
      const view = crepe?.editor.ctx.get<PmView, 'editorView'>('editorView');
      // 就绪回调(listener.mounted)已跑过:同批 mounted 回调设置的可访问名称已在
      if (crepe && view?.state && document.querySelector('.ProseMirror[aria-label]')) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 0));
        });
        return { crepe, view };
      }
    } catch {
      /* 尚未就绪 */
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  throw new Error('Crepe 未挂载');
}

const nextFrames = () =>
  act(async () => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });

function cursorSourceLine(crepe: CrepeType, view: PmView): number {
  const tree = parseMarkdownTree(crepe.editor.ctx.get<RemarkLike, 'remark'>('remark'), DOC);
  return sourceLineAtPos(view.state.doc, tree, view.state.selection.head);
}

beforeEach(() => {
  clearEditorViewStates();
  useEditorStore.setState({ tabs: [createTab(TAB, DOC)], activeTabId: TAB });
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  cleanup();
  instances.length = 0;
  vi.restoreAllMocks();
});

describe('锚点存取(editor-view-state-cache)', () => {
  it('另一模式才取用,取一次即清;同模式重挂(切 tab 回来 / 外部修改重载)不取用', () => {
    saveMarkdownModeAnchor(TAB, { mode: 'source', topLine: 40 });
    expect(takeMarkdownModeAnchor(TAB, 'source')).toBeUndefined();
    expect(takeMarkdownModeAnchor(TAB, 'preview')).toBeUndefined(); // 已被清掉
    saveMarkdownModeAnchor(TAB, { mode: 'source', topLine: 40, cursorLine: 41 });
    expect(takeMarkdownModeAnchor(TAB, 'preview')).toEqual({ mode: 'source', topLine: 40, cursorLine: 41 });
    expect(takeMarkdownModeAnchor(TAB, 'preview')).toBeUndefined();
  });

  it('takeMarkdownAnchor 不论模式取出(Milkdown 同模式切回按它守住阅读位置),取一次即清', () => {
    saveMarkdownModeAnchor(TAB, { mode: 'edit', topLine: 12, topOffset: 30 });
    expect(takeMarkdownAnchor(TAB)).toEqual({ mode: 'edit', topLine: 12, topOffset: 30 });
    expect(takeMarkdownAnchor(TAB)).toBeUndefined();
  });

  it('重命名跟随新 id;关闭 tab 丢弃', () => {
    saveMarkdownModeAnchor(TAB, { mode: 'edit', topLine: 7 });
    renameEditorViewStates([[TAB, '/w/x.md']], () => []);
    expect(takeMarkdownModeAnchor('/w/x.md', 'source')).toEqual({ mode: 'edit', topLine: 7 });
    saveMarkdownModeAnchor('/w/x.md', { mode: 'edit', topLine: 7 });
    retainEditorViewStates(() => false);
    expect(takeMarkdownModeAnchor('/w/x.md', 'source')).toBeUndefined();
  });
});

describe('源码视图(CodeMirror)', () => {
  it('从编辑模式切来:光标落到编辑模式光标所在行的行首', async () => {
    saveMarkdownModeAnchor(TAB, { mode: 'edit', topLine: 5, cursorLine: 9 });
    const { container } = render(withTheme(<CodeEditor tabId={TAB} value={DOC} fileName={TAB} forceLanguage="markdown" />));
    await act(async () => {});
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>('.cm-editor')!)!;
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(9);
    expect(view.state.selection.main.head).toBe(view.state.doc.line(9).from);
  });

  it('锚点为第 1 行:滚到文档顶(scrollTop 0,含内容区上内边距),不按 scrollIntoView 把行顶贴到视口顶', () => {
    const state = EditorState.create({ doc: DOC, extensions: [restoredTopLineScrollHandler] });
    const view = new EditorView({ state, parent: document.body });
    view.scrollDOM.scrollTop = 99;
    const { scrollTo } = applySourceModeAnchor(state, { mode: 'preview', topLine: 1 });
    const { range } = scrollTo.value as { range: SelectionRange };
    const handled = view.state
      .facet(EditorView.scrollHandler)
      .some((h) => h(view, range, { x: 'nearest', y: 'start', xMargin: 5, yMargin: 5 }));
    expect(handled).toBe(true);
    expect(view.scrollDOM.scrollTop).toBe(0);
    view.destroy();
  });

  it('非 Markdown 文件的代码编辑器不取用锚点', async () => {
    saveMarkdownModeAnchor('/w/a.ts', { mode: 'edit', topLine: 1, cursorLine: 2 });
    useEditorStore.setState({ tabs: [createTab('/w/a.ts', 'a\nb\n')], activeTabId: '/w/a.ts' });
    const { container } = render(withTheme(<CodeEditor tabId="/w/a.ts" value={'a\nb\n'} fileName="/w/a.ts" />));
    await act(async () => {});
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>('.cm-editor')!)!;
    expect(view.state.selection.main.head).toBe(0);
  });

  it('卸载(切到编辑 / 预览)时记下顶部可见行与光标行', async () => {
    const { container, unmount } = render(withTheme(<CodeEditor tabId={TAB} value={DOC} fileName={TAB} forceLanguage="markdown" />));
    await act(async () => {});
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>('.cm-editor')!)!;
    view.dispatch({ selection: { anchor: view.state.doc.line(10).from + 2 } });
    unmount();
    expect(takeMarkdownModeAnchor(TAB, 'edit')).toMatchObject({ mode: 'source', topLine: 1, cursorLine: 10 });
  });

  it('祖先 CSS 缩放中卸载:顶部可见行按 scrollTop 查,不按含缩放的屏幕距离', async () => {
    const { container, unmount } = render(withTheme(<CodeEditor tabId={TAB} value={DOC} fileName={TAB} forceLanguage="markdown" />));
    await act(async () => {});
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>('.cm-editor')!)!;
    // scrollTop 50 万;屏幕上「滚动容器顶 − documentTop」只有 0.997 倍(差 1500px)
    Object.defineProperty(view.scrollDOM, 'scrollTop', { configurable: true, get: () => 500_000 });
    vi.spyOn(view.scrollDOM, 'getBoundingClientRect').mockReturnValue({ top: 100, height: 398.8 } as DOMRect);
    Object.defineProperty(view, 'documentTop', { configurable: true, get: () => 100 - 0.997 * 500_000 });
    const at = vi.spyOn(view, 'lineBlockAtHeight');
    unmount();
    // 卸载时各处(切模式锚点、视图状态快照)都不按屏幕距离(0.997 × 50 万 ≈ 498500)查
    expect(at).toHaveBeenCalledWith(500_000 - view.documentPadding.top);
    expect(Math.min(...at.mock.calls.map(([h]) => h))).toBeGreaterThan(499_900);
  });
});

describe('编辑 / 预览视图(Milkdown)', () => {
  it('从源码切到编辑:光标落到源码光标行对应的块(代码块内精确到行)', async () => {
    saveMarkdownModeAnchor(TAB, { mode: 'source', topLine: 1, cursorLine: 10 });
    render(<MilkdownEditor tabId={TAB} fileName={TAB} defaultValue={DOC} />);
    const { crepe, view } = await waitCrepe();
    await nextFrames(); // 列表项节点视图在挂载后下一帧恢复它记下的选区;光标须在其后设置
    expect(cursorSourceLine(crepe, view)).toBe(10);
  });

  it('预览只读:不动光标', async () => {
    saveMarkdownModeAnchor(TAB, { mode: 'source', topLine: 1, cursorLine: 10 });
    render(<MilkdownEditor tabId={TAB} fileName={TAB} readonly defaultValue={DOC} />);
    const { crepe, view } = await waitCrepe();
    await nextFrames();
    expect(cursorSourceLine(crepe, view)).toBe(1);
  });

  it('卸载时记下锚点:编辑模式带光标行,预览不带', async () => {
    // jsdom 无布局:给每个块一个非零外框,顶部可见块 = 第一个块
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 20));
    const edit = render(<MilkdownEditor tabId={TAB} fileName={TAB} defaultValue={DOC} />);
    const { crepe, view } = await waitCrepe();
    const tree = parseMarkdownTree(crepe.editor.ctx.get<RemarkLike, 'remark'>('remark'), DOC);
    const { posForSourceLine } = await import('../../panels/Editor/markdown-position-map');
    const near = view.state.selection.constructor.near(view.state.doc.resolve(posForSourceLine(view.state.doc, tree, 6)!));
    view.dispatch(view.state.tr.setSelection(near));
    edit.unmount();
    // topOffset:视口顶边在顶部可见行之下的像素(同模式切回时守住阅读位置用,见 editor-view-state)
    expect(takeMarkdownModeAnchor(TAB, 'source')).toEqual({ mode: 'edit', topLine: 1, topOffset: 0, cursorLine: 6 });

    render(<MilkdownEditor tabId={TAB} fileName={TAB} readonly defaultValue={DOC} />);
    await waitCrepe();
    cleanup();
    expect(takeMarkdownModeAnchor(TAB, 'source')).toEqual({ mode: 'preview', topLine: 1, topOffset: 0 });
  });

  // 第 340 轮:移到别的组后源组卸载仍记锚点 → 再移回本组时像素按转交值恢复,下一帧又被旧锚点守回第一次移走前的位置
  it('卸载时 tab 已不在本组(移到别的组 / 在本组关掉)→ 不记锚点;仍在本组照常记', async () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 20));
    const G1 = 'editor';
    const G2 = 'editor:2';
    const OTHER = '/w/t.txt';
    const inGroups = (g1: string[], g2: string[]) =>
      useEditorStore.setState({
        tabs: [createTab(TAB, DOC), createTab(OTHER, 'x')],
        groups: [
          { id: G1, tabIds: g1, activeTabId: g1[0] ?? null },
          { id: G2, tabIds: g2, activeTabId: g2[0] ?? null },
        ],
        activeGroupId: G1,
      });
    const mountInG1 = async () => {
      const r = render(
        <EditorGroupIdContext.Provider value={G1}>
          <MilkdownEditor tabId={TAB} fileName={TAB} defaultValue={DOC} />
        </EditorGroupIdContext.Provider>,
      );
      await waitCrepe();
      return r;
    };

    inGroups([TAB, OTHER], [OTHER]);
    (await mountInG1()).unmount();
    expect(takeMarkdownAnchor(TAB, G1)).toMatchObject({ mode: 'edit', topLine: 1 });

    inGroups([TAB, OTHER], [OTHER]);
    const moved = await mountInG1();
    inGroups([OTHER], [OTHER, TAB]); // 移到组 2(store 先改,源组视图随后卸载)
    moved.unmount();
    expect(takeMarkdownAnchor(TAB, G1)).toBeUndefined();
    expect(takeMarkdownAnchor(TAB, G2)).toBeUndefined();
    useEditorStore.setState({ groups: [{ id: G1, tabIds: [], activeTabId: null }], activeGroupId: G1 });
  });

  it('节点选择(⌘ / Ctrl 点击段落里的链接时 ProseMirror 选中整个块):光标行取该块,不落到下一个块', async () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 20));
    const edit = render(<MilkdownEditor tabId={TAB} fileName={TAB} defaultValue={DOC} />);
    const { crepe, view } = await waitCrepe();
    const tree = parseMarkdownTree(crepe.editor.ctx.get<RemarkLike, 'remark'>('remark'), DOC);
    const { posForSourceLine } = await import('../../panels/Editor/markdown-position-map');
    const { NodeSelection } = await import('@milkdown/kit/prose/state');
    const before = posForSourceLine(view.state.doc, tree, 3)! - 1; // 「Para one」段落之前
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc as never, before)));
    edit.unmount();
    expect(takeMarkdownModeAnchor(TAB, 'source')).toMatchObject({ mode: 'edit', cursorLine: 3 });
  });

  it('锚点为文件首行 / 第一个块之前:滚到文档顶(0),不把第一个块顶边贴到视口顶;其后的行照常对齐', async () => {
    // jsdom 无布局:滚动容器顶边 0,每个块顶边 70(内容区上内边距)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.classList.contains('overflow-auto') ? new DOMRect(0, 0, 100, 500) : new DOMRect(0, 70, 100, 20);
    });
    const scrollAfter = async (topLine: number, doc: string): Promise<number> => {
      saveMarkdownModeAnchor(TAB, { mode: 'source', topLine });
      const { container } = render(<MilkdownEditor tabId={TAB} fileName={TAB} readonly defaultValue={doc} />);
      await waitCrepe();
      await nextFrames();
      const top = container.querySelector<HTMLElement>('.overflow-auto')!.scrollTop;
      cleanup();
      instances.length = 0;
      return top;
    };
    expect(await scrollAfter(1, DOC)).toBe(0);
    // 文件开头两行空行:第一个块在第 3 行,锚点第 1~3 行都在顶
    expect(await scrollAfter(3, `\n\n${DOC}`)).toBe(0);
    expect(await scrollAfter(3, DOC)).toBeGreaterThan(0);
  });
});
