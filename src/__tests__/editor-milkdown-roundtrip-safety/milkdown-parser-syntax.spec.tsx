// @vitest-environment jsdom
// 第八十轮审计 A 组之一:不规整表格判定(milkdown-roundtrip-safety)所用的 micromark 语法必须与 Milkdown 实际解析器一致 ——
// 只按 GFM 解析时漏掉了 Crepe Latex 特性带的 remark-math(`$$` 公式块改变块结构)。这里用 MilkdownEditor 挂出的真实 Crepe 取它的
// remark 处理器(slice 'remark'):语法扩展逐个构造对上;块结构敏感的样例里,判定语法解析出的表格形状 = Milkdown 解析(含其全部
// remark 插件)出的 mdast 表格形状。以后 Milkdown / Crepe / 本项目加了语法插件,这里会失败,提示同步 milkdownMicromarkSyntax。
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Crepe as CrepeType } from '@milkdown/crepe';
import { parse, postprocess, preprocess } from 'micromark';
import { MilkdownEditor } from '../../panels/Editor/MilkdownEditor';
import { isMilkdownUnsafe, milkdownMicromarkSyntax } from '../../panels/Editor/milkdown-roundtrip-safety';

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

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  cleanup();
  instances.length = 0;
});

interface Md {
  type: string;
  children?: Md[];
}
interface Processor {
  parse(doc: string): unknown;
  runSync(tree: unknown, doc: string): unknown;
  data(): { micromarkExtensions?: unknown[] };
}

/** MilkdownEditor(编辑模式同一套配置)挂载后的 remark 处理器。 */
async function milkdownParser(): Promise<Processor> {
  render(<MilkdownEditor tabId="/r/doc.md" defaultValue={'x\n'} />);
  for (let i = 0; i < 200; i++) {
    const crepe = instances.at(-1);
    try {
      if (crepe?.editor.ctx.get<{ state?: unknown }, 'editorView'>('editorView').state) {
        return crepe.editor.ctx.get<Processor, 'remark'>('remark');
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

/** 语法扩展的构造清单:「挂点 / 字符码 / 构造名」(attentionMarkers 等非构造挂点记字符码)。 */
function syntaxSignature(extensions: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const ext of extensions.flat()) {
    for (const [hook, map] of Object.entries(ext as Record<string, Record<string, unknown>>)) {
      for (const [code, value] of Object.entries(map ?? {})) {
        for (const item of [value].flat()) {
          out.push(`${hook}/${code}/${typeof item === 'object' && item !== null ? String((item as { name?: string }).name) : String(item)}`);
        }
      }
    }
  }
  return out.sort();
}

/** mdast 里各表格每行的格数(先序)。 */
function tableShapes(node: Md, out: number[][] = []): number[][] {
  if (node.type === 'table') out.push(node.children!.map((row) => row.children!.length));
  for (const child of node.children ?? []) tableShapes(child, out);
  return out;
}

/** 判定所用语法(milkdownMicromarkSyntax)解析出的各表格每行格数 —— 与 hasIrregularGfmTable 数的是同一套事件。 */
function judgedTableShapes(doc: string): number[][] {
  const events = postprocess(parse({ extensions: milkdownMicromarkSyntax() }).document().write(preprocess()(doc, undefined, true)));
  const out: number[][] = [];
  let cells = 0;
  for (const [kind, token] of events) {
    const type = token.type as string;
    if (kind === 'enter') {
      if (type === 'table') out.push([]);
      else if (type === 'tableRow') cells = 0;
      else if (type === 'tableHeader' || type === 'tableData') cells += 1;
    } else if (type === 'tableRow') out.at(-1)!.push(cells);
  }
  return out;
}

const IRREGULAR = '| 名称 | 值 |\n|---|---|\n| a | b | c |\n| d | e |\n';
const REGULAR = '| 名称 | 值 |\n|---|---|\n| a | b |\n';
/** 块结构敏感的样例:容器里的公式块 / 围栏 / HTML 块之后紧接表格,公式块 / 围栏里形似表格的文字,脚注定义里的表格等。 */
const SAMPLES = [
  `> 质能方程:\n>\n> $$\n> E = mc^2\n> $$\n${IRREGULAR}`,
  `- $$\n  E = mc^2\n  $$\n${IRREGULAR}`,
  `> $$\n> E = mc^2\n> $$\n${REGULAR}`,
  `$$\n${IRREGULAR}$$\n`,
  `$$$\n$$\n${IRREGULAR}$$$\n`,
  `- $$ E $$\n${IRREGULAR}`,
  `  $$\n  x\n  $$\n${IRREGULAR}`,
  `> \`\`\`\n> x\n> \`\`\`\n${IRREGULAR}`,
  `\`\`\`\n${IRREGULAR}\`\`\`\n`,
  `<div>\n${IRREGULAR}</div>\n`,
  `[^1]: note\n    ${IRREGULAR.split('\n').join('\n    ')}`,
  `- [ ] task\n${IRREGULAR}`,
  `text\n${IRREGULAR}`,
  `> quote\n${IRREGULAR}`,
  `${REGULAR}$$\nx\n$$\n`,
  `${REGULAR}- next\n`,
];

describe('不规整表格判定的语法 = Milkdown 解析器的语法', () => {
  it('micromark 语法扩展逐个构造一致(Milkdown 加了语法插件时提示同步 milkdownMicromarkSyntax)', async () => {
    const parser = await milkdownParser();
    parser.parse(''); // 处理器冻结后 data 里才有各插件登记的扩展
    expect(syntaxSignature(milkdownMicromarkSyntax())).toEqual(syntaxSignature(parser.data().micromarkExtensions ?? []));
  });

  it('块结构敏感的样例:表格形状与 Milkdown 实际解析出的 mdast 一致,判定随之一致', async () => {
    const parser = await milkdownParser();
    for (const doc of SAMPLES) {
      const tree = parser.runSync(parser.parse(doc), doc) as Md;
      const shapes = tableShapes(tree);
      expect(judgedTableShapes(doc), JSON.stringify(doc)).toEqual(shapes);
      expect(isMilkdownUnsafe(doc), JSON.stringify(doc)).toBe(shapes.some((rows) => rows.some((n) => n !== rows[0])));
    }
  });
});
