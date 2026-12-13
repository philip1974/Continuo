// @vitest-environment jsdom
// BDD: editor-text-commands 第 5 条 —— 全部折叠在大文档上:语法树一次解析不完时分片接着解析、解析完一次全部折完(不只折已解析的
// 前一段,期间不冻结);区域超过 5000 个按 VSCode editor.foldingMaximumRegions 截断(外层整层保留,装不下的那层取前面的)。见同目录 README。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorState, StateEffect } from '@codemirror/state';
import * as cmLanguage from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import {
  allFoldableRanges,
  codeEditorTextCommands,
  FOLDING_MAXIMUM_REGIONS,
  foldAllLevels,
  limitFoldingRegions,
  unfoldAllLevels,
} from '@/panels/Editor/codemirror-text-commands';

// 每次解析预算压到 2ms:模拟「大文档一次解析不完」(真实情况是 850KB 的 TS 在 200ms 预算内解析不完)
vi.mock('@codemirror/language', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@codemirror/language')>();
  return { ...orig, forceParsing: (view: EditorView, upto?: number) => orig.forceParsing(view, upto, 2) };
});

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

function mount(doc: string): EditorView {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  const parent = document.body.appendChild(document.createElement('div'));
  const view = new EditorView({ parent, state: EditorState.create({ doc, extensions: [codeEditorTextCommands(), javascript()] }) });
  views.push(view);
  return view;
}

const foldCount = (v: EditorView) => cmLanguage.foldedRanges(v.state).size;

/** n 个函数,每个函数体有 bodyLines 行不可折叠的语句(区域 = n)。 */
function bigSource(n: number, bodyLines: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += `function f${i}(a) {\n${'  a = a + 1; // ............................................\n'.repeat(bodyLines)}}\n`;
  return s;
}

describe('全部折叠:大文档解析不完时最终全部折完', () => {
  it('一次解析不完 → 分片续解析,完成后一次折完所有区域(此前只折已解析的前一段)', async () => {
    const v = mount(bigSource(800, 20)); // 约 1MB
    expect(foldAllLevels(v)).toBe(true);
    // 命令返回时还没解析完、没折
    expect(foldCount(v)).toBe(0);
    await vi.waitFor(() => expect(foldCount(v)).toBe(800), { timeout: 20_000, interval: 20 });
    expect(cmLanguage.syntaxTree(v.state).length).toBe(v.state.doc.length);
  }, 30_000);

  // 第八十八轮审计 A:切 tab = 视图销毁、EditorState 存进视图状态缓存,切回来用它(reconfigure 同一组扩展)新建视图
  it('等解析期间切走 tab(视图销毁)再切回来 → 接着解析并全部折完(此前这次全部折叠被静默丢弃)', async () => {
    const extensions = [codeEditorTextCommands(), javascript()];
    const v = mount(bigSource(800, 20));
    expect(foldAllLevels(v)).toBe(true);
    await new Promise((r) => setTimeout(r, 0)); // 至少跑过一片
    const cached = v.state;
    v.destroy();
    await new Promise((r) => setTimeout(r, 50));
    expect(foldCount(v)).toBe(0);
    const parent = document.body.appendChild(document.createElement('div'));
    const back = new EditorView({ parent, state: cached.update({ effects: StateEffect.reconfigure.of(extensions) }).state });
    views.push(back);
    await vi.waitFor(() => expect(foldCount(back)).toBe(800), { timeout: 20_000, interval: 20 });
  }, 30_000);

  it('全部展开后再切回来 → 不再接着全部折叠', async () => {
    const extensions = [codeEditorTextCommands(), javascript()];
    const v = mount(bigSource(800, 20));
    foldAllLevels(v);
    unfoldAllLevels(v);
    const cached = v.state;
    v.destroy();
    const parent = document.body.appendChild(document.createElement('div'));
    const back = new EditorView({ parent, state: cached.update({ effects: StateEffect.reconfigure.of(extensions) }).state });
    views.push(back);
    await new Promise((r) => setTimeout(r, 300));
    expect(foldCount(back)).toBe(0);
  });

  it('等解析期间全部展开 → 取消这次全部折叠', async () => {
    const v = mount(bigSource(800, 20));
    foldAllLevels(v);
    expect(unfoldAllLevels(v)).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    expect(foldCount(v)).toBe(0);
  });
});

describe('全部折叠:区域上限 5000(VSCode editor.foldingMaximumRegions)', () => {
  it('超过上限:外层整层保留,装不下的那层按文档顺序取前面的', async () => {
    // 3000 个函数(第 0 层)+ 每个函数里一个 if(第 1 层)= 6000 个区域
    let src = '';
    for (let i = 0; i < 3000; i++) src += `function f${i}(x) {\n  if (x) {\n    y();\n  }\n}\n`;
    const v = mount(src);
    foldAllLevels(v);
    await vi.waitFor(() => expect(foldCount(v)).toBe(FOLDING_MAXIMUM_REGIONS), { timeout: 20_000, interval: 20 });
    const folded = new Set<number>();
    cmLanguage.foldedRanges(v.state).between(0, v.state.doc.length, (from) => void folded.add(v.state.doc.lineAt(from).number));
    // 所有函数都折了;if 只折前 2000 个
    for (let i = 0; i < 3000; i++) expect(folded.has(i * 5 + 1)).toBe(true);
    expect(folded.has(1999 * 5 + 2)).toBe(true);
    expect(folded.has(2000 * 5 + 2)).toBe(false);
  }, 30_000);

  it('limitFoldingRegions:不超上限原样;超了按层级截断', () => {
    const r = (from: number, to: number) => ({ from, to });
    const ranges = [r(0, 100), r(10, 20), r(12, 18), r(30, 40), r(50, 60), r(110, 200), r(120, 130)];
    expect(limitFoldingRegions(ranges, 7)).toEqual(ranges);
    // 第 0 层 2 个、第 1 层 4 个、第 2 层 1 个
    expect(limitFoldingRegions(ranges, 4)).toEqual([r(0, 100), r(10, 20), r(30, 40), r(110, 200)]);
    expect(limitFoldingRegions(ranges, 6)).toEqual([r(0, 100), r(10, 20), r(30, 40), r(50, 60), r(110, 200), r(120, 130)]);
    expect(limitFoldingRegions(ranges, 1)).toEqual([r(0, 100)]);
  });

  it('allFoldableRanges 仍列出全部区域(上限只作用于全部折叠)', () => {
    let src = '';
    for (let i = 0; i < 10; i++) src += `function f${i}() {\n  y();\n}\n`;
    const v = mount(src);
    cmLanguage.forceParsing(v, v.state.doc.length);
    expect(allFoldableRanges(v.state)).toHaveLength(10);
  });
});
