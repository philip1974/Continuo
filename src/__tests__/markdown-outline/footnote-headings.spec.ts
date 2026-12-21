// @vitest-environment jsdom
// BDD: markdown-outline 第 1 条 —— GFM 脚注定义(第 348 轮 B):源码侧标题与编辑 / 预览(Milkdown:remark-gfm 的
// micromark-extension-gfm-footnote)一致。脚注定义是容器块:`[^x]:` 后同行内容与缩进 4 列的续行属于定义,定义里的 `# x` 是标题
// (Milkdown footnote_definition 的 block+ 里的 heading 节点);未缩进的下一行是懒续行(不能当 setext 下划线)或另起块。
// 真实 Crepe 解析出的 ProseMirror 标题 = 源码侧标题(级别 + 文字),大纲 / ⇧⌘O 按序号定位才对得上(milkdownHeadingsMatch)。
import { afterEach, describe, expect, it } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import type { EditorView } from '@milkdown/kit/prose/view';
import { parse, postprocess, preprocess } from 'micromark';
import { markdownHeadings } from '@/panels/Editor/markdown-fragment';
import { milkdownMicromarkSyntax } from '@/panels/Editor/milkdown-roundtrip-safety';

const editors: Crepe[] = [];
afterEach(async () => {
  for (const crepe of editors.splice(0)) await crepe.destroy();
  document.body.innerHTML = '';
});

/** 真实 Crepe 解析后 ProseMirror 文档里的标题(文档顺序,含脚注定义 / 引用 / 列表里的)。 */
async function milkdownHeadings(markdown: string): Promise<[number, string][]> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const crepe = new Crepe({
    root,
    defaultValue: markdown,
    features: { [Crepe.Feature.ImageBlock]: false, [Crepe.Feature.Latex]: false },
  });
  editors.push(crepe);
  await crepe.create();
  const out: [number, string][] = [];
  crepe.editor.ctx.get<EditorView, 'editorView'>('editorView').state.doc.descendants((node) => {
    if (node.type.name === 'heading') {
      out.push([Number(node.attrs.level), node.textContent]);
      return false;
    }
    return !node.isTextblock;
  });
  return out;
}

// keepEmpty:同大纲(空标题也收,与视图里的标题节点按序号对应)
const sourceHeadings = (markdown: string): [number, string][] =>
  markdownHeadings(markdown, { keepEmpty: true }).map((h) => [h.level, h.text]);

/** Milkdown 解析器同一套 micromark 语法(GFM + 公式)的标题级别序列(随机差分用,不建 ProseMirror 文档)。 */
function micromarkLevels(markdown: string): number[] {
  const events = postprocess(parse({ extensions: milkdownMicromarkSyntax() }).document().write(preprocess()(markdown, undefined, true)));
  const out: number[] = [];
  let atx = false;
  for (const [kind, token, ctx] of events) {
    if (kind !== 'enter') continue;
    if (token.type === 'atxHeading') atx = true;
    else if (token.type === 'atxHeadingSequence' && atx) {
      out.push(ctx.sliceSerialize(token).length);
      atx = false;
    } else if (token.type === 'setextHeadingLineSequence') out.push(ctx.sliceSerialize(token).startsWith('=') ? 1 : 2);
  }
  return out;
}

describe('GFM 脚注定义里的标题:源码侧与 Milkdown 一致', () => {
  it('复现 A:定义同行内容后紧接 `---`(懒续行)是分隔线,不是 setext 标题', async () => {
    const doc = '# Alpha\n\nText[^1]\n\n[^1]: note text\n---\n\n## Beta\n\nbeta body\n';
    expect(sourceHeadings(doc)).toEqual([
      [1, 'Alpha'],
      [2, 'Beta'],
    ]);
    expect(await milkdownHeadings(doc)).toEqual(sourceHeadings(doc));
  });

  it('复现 B:定义同行的 `# Note` 是标题(定义里的标题节点),其后标题序号随之对上', async () => {
    const doc = '# Alpha\n\nText[^1]\n\n[^1]: # Note\n\n## Beta\n\nbeta\n\n## Gamma\n\ngamma\n';
    expect(sourceHeadings(doc)).toEqual([
      [1, 'Alpha'],
      [1, 'Note'],
      [2, 'Beta'],
      [2, 'Gamma'],
    ]);
    expect(await milkdownHeadings(doc)).toEqual(sourceHeadings(doc));
  });

  it('缩进 4 列的续行属于定义(其中的 ATX / setext 是标题;空行不结束定义);未缩进的行结束定义', async () => {
    const doc = [
      '# Alpha',
      '',
      '[^1]: first line',
      '    ## Inside', // 续行:定义里的 ATX 标题(打断定义里的段落)
      '',
      '    Setext in note', // 空行后仍是续行
      '    ===',
      '',
      '\t### Tab', // tab 也是 4 列
      '[^2]:', // 同行为空
      '    #### After empty',
      '[^4]:',
      '    ===', // 同行为空的定义里没有打开的段落:`===` 是段落文字,不是下划线
      '[^3]: lazy line',
      'continued', // 懒续行
      '===', // 懒续行不能当下划线
      '## Out',
      '',
    ].join('\n');
    expect(sourceHeadings(doc)).toEqual([
      [1, 'Alpha'],
      [2, 'Inside'],
      [1, 'Setext in note'],
      [3, 'Tab'],
      [4, 'After empty'],
      [2, 'Out'],
    ]);
    expect(await milkdownHeadings(doc)).toEqual(sourceHeadings(doc));
  });

  it('不是脚注定义的写法照旧(标签有空白 / 为空、没有冒号、缩进 ≥ 4);定义可打断段落、可在引用 / 列表项里', async () => {
    const doc = [
      'para',
      '[^p]: # Interrupts', // 打断段落
      '',
      '[^a b]: x', // 标签含空白:普通链接定义
      '---',
      '',
      '[^]: y',
      '---', // 不是定义:段落 + setext
      '',
      '[^1] # not',
      '',
      '    [^1]: # code',
      '',
      '> [^q]: # Quoted',
      '>     ## Quoted inner',
      '',
      '- [^l]: # Listed',
      '',
      '[^e\\]x]: # Escaped',
      '',
    ].join('\n');
    expect(sourceHeadings(doc)).toEqual([
      [1, 'Interrupts'],
      [1, 'Quoted'],
      [2, 'Quoted inner'],
      [1, 'Listed'],
      [1, 'Escaped'],
    ]);
    expect(await milkdownHeadings(doc)).toEqual(sourceHeadings(doc));
  });

  // 随机差分:脚注定义与标题 / 段落 / 缩进 / 分隔线片段随机拼接,源码侧标题级别序列 = micromark(Milkdown 同一套语法)。
  // 片段不含引用 / 列表 / 表格(已登记的其它分歧:引用懒续行、孤立 `-` 行等)。FUZZ_N / FUZZ_SEED 可调。
  it('随机差分:含脚注定义的文档,源码侧标题级别序列与 micromark 一致', () => {
    const FUZZ_N = Number(process.env.FUZZ_N) > 0 ? Number(process.env.FUZZ_N) : 2000;
    let seed = Number.isFinite(Number(process.env.FUZZ_SEED ?? NaN)) ? Number(process.env.FUZZ_SEED) : 20261213;
    const rand = (n: number): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const snippets = [
      '[^1]: ', '[^n]:', '[^x]: note', '# H1', '## H2', 'para', 'Setext', '===', '---', '', '    ', '\t', '    # in',
      '    ===', '    ---', 'text', '  ', '[^', ']: ', '```', '        code',
    ];
    for (let k = 0; k < FUZZ_N; k++) {
      const lines = Array.from({ length: 2 + rand(8) }, () => snippets[rand(snippets.length)]! + (rand(3) ? '' : snippets[rand(snippets.length)]!));
      const doc = lines.join('\n') + '\n';
      expect(markdownHeadings(doc, { keepEmpty: true }).map((h) => h.level), JSON.stringify(doc)).toEqual(micromarkLevels(doc));
    }
  });
});

describe('`#` 后跟制表符的 ATX 标题:源码侧与 Milkdown 一致', () => {
  it('`#\\tb`(含闭合 `#`、引用 / 列表里、打断段落)是标题', async () => {
    const doc = '# a\n\npara\n##\tb ##\n\n> ###\tc\n\n- #\td\n';
    expect(sourceHeadings(doc)).toEqual([
      [1, 'a'],
      [2, 'b'],
      [3, 'c'],
      [1, 'd'],
    ]);
    expect(await milkdownHeadings(doc)).toEqual(sourceHeadings(doc));
  });
});
