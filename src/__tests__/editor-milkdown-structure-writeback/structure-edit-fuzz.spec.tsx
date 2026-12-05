// @vitest-environment jsdom
// 编辑序列模糊测试(第九十一轮审计 B 组的守护):随机文档 × 随机结构编辑序列(回车 / 退格 / Tab / 移块 / 剪切粘贴 / 粘贴 Markdown /
// 撤销重做……),保存后断言:读回与编辑器文档等价(或报告了写不出 —— 绝不静默写出结构 / 文字变了的 Markdown)、未触及的顶层块
// 逐字节不变、重新打开再保存不变(幂等)。见同目录 README.md。
// FUZZ_SEED / FUZZ_N / FUZZ_FROM:本地加大轮数找问题(每轮独立随机数 = 种子 + 轮次,失败信息里的 round 可单独重放)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { redo, undo } from '@milkdown/kit/prose/history';
import type { Node as PmNode } from '@milkdown/kit/prose/model';
import { TextSelection } from '@milkdown/kit/prose/state';
import { ReplaceAroundStep } from '@milkdown/kit/prose/transform';
import type { EditorView } from '@milkdown/kit/prose/view';
import { isMilkdownUnsafe } from '../../panels/Editor/milkdown-roundtrip-safety';
import { equivalentBlock, flowKids, sameBlock } from '../../panels/Editor/milkdown-source-blocks';
import { closeAll, cut, key, open, paste, posOf, setSel, typeText } from './harness';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

afterEach(closeAll);

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

const BLOCKS = [
  '# Heading one',
  '## Second *em* head',
  'Setext\n======',
  'Plain paragraph with **bold** and `code` and [link](https://x.y).',
  'Soft\nwrapped line',
  'Hard break  \nnext',
  'Back\\\nslash break',
  'Inline <kbd>K</kbd> html',
  '<div align="center">\n  <b>hi</b>\n</div>',
  '---',
  '***',
  '- a\n- b\n- c',
  '* star\n* two',
  '1. one\n2. two\n3. three',
  '3. three\n4. four',
  '1. same\n1. same2',
  '- [ ] todo\n- [x] done',
  '- loose\n\n- list',
  '- parent\n  - child\n  - child2\n- after',
  '1. a\n   1. nested\n2. b',
  // 有序列表跨位数(9→10、99→100)带续行 / 围栏 / 引用 / 子列表(第一百六十二、一百六十三轮:重排编号同步续行缩进)
  '8. eight\n9. nine\n\n   para\n\n   ```\n   x\n      \n   ```',
  '98. a98\n99. a99\n    > q\n    1) sub',
  '  9. ind\n  10. ten\n\n      more',
  '> 9. q9\n> 10. q10',
  '- item\n\n  ```js\n  x = 1\n  ```\n- next',
  '> quote line\n> more',
  '> outer\n> > inner',
  '> - ql\n> - ql2',
  '| h1 | h2 |\n|---|---|\n| a | b |\n| c | d |',
  '| L | C | R |\n|:--|:-:|--:|\n| 1 | 2 | 3 |',
  // 列表项 / 引用里的表格(第一百三十五轮审计 B3:改动后分隔行与未改的行按原文写)
  '- ti\n\n  | x | y |\n  | --- | :-: |\n  | 1 | 2 |\n- tn',
  '> |q|r|\n> |---|--:|\n> |3|4|',
  '```py\nprint(1)\n```',
  '~~~\ntilde\n~~~',
  '    indented code',
  // 整体缩进的围栏代码 / HTML 块(第一百六十四轮 A2 #1:改动后代码行按块前缩进写,代码块内容逐字比较)
  '  ```py\n  def f():\n      return 1\n  ```',
  '  <div>\n    <b>in</b>\n  </div>',
  // 带 meta / ~~~~ 的缩进围栏(第一百六十五轮 A1 #1:接在列表 / 脚注定义后原地未动时逐字,移走后去掉块前缩进原样写)
  '  ```js {1,3} title="app.js"\n  const x = 1;\n  ```',
  ' ~~~~ js title=x\n x\n ~~~~',
  // 内容行用 tab / 空格 + tab 缩进(第一百六十六轮 A1:移到列表后按列去掉块前缩进,tab 被切开的部分写成空格)
  '  ```py\n\tx = 1\n \ty\n  ```',
  '  $$\n\ta\n \tb\n  $$',
  'Math $x^2$ inline',
  '$$\na = b\n$$',
  'Bare https://exam$ple.com/path. link and `$x` code',
  'Strike ~~del~~ and <https://a.b>',
];

// 与 `# Heading one` 同名不同写法的标题(第 293 轮 A1 复审:别的块 ⌥↑ 移到前面后,两个标题曾都对上同一个原文标题、未触及的
// 标题写成另一种写法)。只加进下面查「未触及的块逐字节不变」的编辑序列模糊测试
const EDIT_BLOCKS = [...BLOCKS, 'Heading one\n===', '# Heading one #'];

const CHARS = ['a', ' ', '*', '_', '`', '\\', '<', '|', '#', '[', ']', '$', '-', '1', '.', '~', '中'];
const PASTES = [
  '- p1\n- p2',
  '1. n1\n2. n2',
  '> pq',
  '| a | b |\n|---|---|\n| 1 | 2 |',
  'para one\n\npara two',
  'x\n\n---\n\ny',
  't\n\n3. three\n4. four',
  ' x\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nafter',
  '**bold** `c`',
];

type Op = (v: EditorView, r: () => number) => void;
const OPS: ReadonlyArray<readonly [string, Op]> = [
  ['type', (v, r) => typeText(v, Array.from({ length: 1 + Math.floor(r() * 3) }, () => CHARS[Math.floor(r() * CHARS.length)]!).join(''))],
  ['Enter', (v) => key(v, 'Enter')],
  ['Backspace', (v) => key(v, 'Backspace')],
  ['Tab', (v) => key(v, 'Tab')],
  ['S-Tab', (v) => key(v, 'Tab', { shift: true })],
  ['S-Enter', (v) => key(v, 'Enter', { shift: true })],
  ['A-Up', (v) => key(v, 'ArrowUp', { alt: true })],
  ['A-Down', (v) => key(v, 'ArrowDown', { alt: true })],
  ['M-Enter', (v) => key(v, 'Enter', { mod: true })],
  ['M-A-Enter', (v) => key(v, 'Enter', { mod: true, alt: true })],
  ['undo', (v) => undo(v.state, v.dispatch)],
  ['redo', (v) => redo(v.state, v.dispatch)],
  [
    'cutpaste',
    (v, r) => {
      select(v, r, true);
      if (v.state.selection.empty) return;
      const clip = cut(v);
      select(v, r, false);
      paste(v, clip);
    },
  ],
  ['pastemd', (v, r) => paste(v, { text: PASTES[Math.floor(r() * PASTES.length)]! })],
];

function select(view: EditorView, r: () => number, range: boolean): void {
  const doc = view.state.doc;
  const a = Math.floor(r() * (doc.content.size + 1));
  const b = range ? Math.floor(r() * (doc.content.size + 1)) : a;
  view.dispatch(view.state.tr.setSelection(TextSelection.between(doc.resolve(Math.min(a, b)), doc.resolve(Math.max(a, b)))));
}

function topBlocks(doc: PmNode): PmNode[] {
  const out: PmNode[] = [];
  doc.forEach((c) => {
    if (!(c.type.name === 'paragraph' && c.childCount === 0)) out.push(c);
  });
  return out;
}

/** 各文字块(段落 / 标题 / 代码)的身份(`idOf` 从文字取;取不到的不算),按文档顺序。 */
function leafIds(doc: PmNode, idOf: (text: string) => string | undefined): string[] {
  const out: string[] = [];
  doc.descendants((n) => {
    if (!n.isTextblock) return true;
    const id = idOf(n.textContent.trim());
    if (id !== undefined) out.push(id);
    return false;
  });
  return out;
}

const isList = (n: PmNode | undefined): boolean => n?.type.name === 'bullet_list' || n?.type.name === 'ordered_list';

/**
 * 整体缩进 lead 列的围栏原文(首行不含块前缩进)移到列表 / 脚注定义之后的期望写法(第一百六十五轮 A1 #1)。与实现独立按列算
 *(第一百六十六轮 A1):除首行外各行行首空白展开成各列(tab 到下一个 4 的倍数),去掉前 lead 列;落在被切开的 tab 里的列写成空格。
 */
function dedentCols(slice: string, lead: number): string {
  return slice
    .split('\n')
    .map((line, j) => {
      if (j === 0) return line;
      const ws = /^[ \t]*/.exec(line)![0];
      const cols: string[] = [];
      for (const ch of ws) {
        const width = ch === '\t' ? 4 - (cols.length % 4) : 1;
        cols.push(...Array.from({ length: width }, (_x, w) => (ch === '\t' ? (w === 0 ? '\t' : '') : ' ')));
      }
      const kept = cols.slice(lead);
      // 被切开的 tab:保留下来的头几列不是 tab 起点 → 每列一个空格
      const cut = kept.findIndex((c) => c !== '');
      const head = (cut < 0 ? kept : kept.slice(0, cut)).map(() => ' ').join('');
      return head + (cut < 0 ? '' : kept.slice(cut).join('')) + line.slice(ws.length);
    })
    .join('\n');
}

describe('编辑序列模糊测试', () => {
  it('随机文档 × 随机结构编辑序列:读回等价或报告写不出、未触及的块逐字节不变、再保存不变', async () => {
    const rounds = Number(process.env.FUZZ_N ?? 40);
    const seed = Number(process.env.FUZZ_SEED ?? 91);
    const from = Number(process.env.FUZZ_FROM ?? 0);
    let checked = 0;
    for (let round = from; round < from + rounds; round += 1) {
      const r = rng(Math.imul(seed, 100_003) + round);
      const n = 2 + Math.floor(r() * 5);
      const doc = Array.from({ length: n }, () => EDIT_BLOCKS[Math.floor(r() * EDIT_BLOCKS.length)]!).join('\n\n') + '\n';
      if (isMilkdownUnsafe(doc)) continue;
      const o = await open(doc);
      const mount = topBlocks(o.view.state.doc);
      const steps: string[] = [];
      // 编辑命令自己抛错(粘贴等在事件监听里抛的经 window error 报出):不是序列化的事,这一轮不查
      let crashed = false;
      const onError = (e: ErrorEvent): void => {
        e.preventDefault();
        crashed = true;
      };
      window.addEventListener('error', onError);
      for (let k = 1 + Math.floor(r() * 5); k > 0 && !crashed; k -= 1) {
        const [name, run] = OPS[Math.floor(r() * OPS.length)]!;
        if (name !== 'cutpaste' && name !== 'undo' && name !== 'redo') select(o.view, r, r() < 0.25);
        steps.push(`${name}@${o.view.state.selection.from}-${o.view.state.selection.to}`);
        try {
          run(o.view, r);
        } catch {
          crashed = true;
        }
      }
      window.removeEventListener('error', onError);
      if (crashed) {
        await closeAll();
        continue;
      }
      const out = o.crepe.getMarkdown();
      const label = `seed=${seed} round=${round} steps=${steps.join(', ')}\nIN : ${JSON.stringify(doc)}\nOUT: ${JSON.stringify(out)}`;
      const lossy = o.blocks.lossy();
      // 跑打过构建期补丁的产物(milkdown-patched project):缩进代码块之后起始号非 1 的有序列表照 CommonMark 读成列表
      //(上游 micromark 读成段落,见 src/__tests__/milkdown-list-integrity/),不再跳过这一形状
      expect(lossy || equivalentBlock(o.parse(out), o.view.state.doc), `读回与编辑器不同且没报告写不出\n${label}`).toBe(true);
      // 未触及的顶层块(挂载时的同一节点仍在)原文原样在输出里;与同种列表相邻的列表除外(原样拼接会合并,须换符号重写),
      // 紧跟列表 / 脚注定义 / 代码块的缩进代码块除外(会并进前者,须写成围栏)
      const remark = o.crepe.editor.ctx.get<{ parse(s: string): unknown; runSync(t: unknown, f?: string): unknown }, 'remark'>('remark');
      const tree = remark.runSync(remark.parse(doc), doc) as {
        children: Array<{ type: string; position?: { start: { offset: number }; end: { offset: number } } }>;
      };
      const md = tree.children.filter((c) => c.type !== 'definition');
      const now = topBlocks(o.view.state.doc);
      if (md.length === mount.length) {
        mount.forEach((node, i) => {
          const at = now.indexOf(node);
          if (at < 0) return;
          if (isList(node) && [now[at - 1], now[at + 1]].some((m) => m?.type === node.type)) return;
          const p = md[i]!.position!;
          const slice = doc.slice(p.start.offset, p.end.offset);
          const prev = now[at - 1];
          const swallowed = prev && (isList(prev) || /^(?:code_block|footnote_definition)$/.test(prev.type.name));
          if (node.type.name === 'code_block' && /^ {4}/.test(slice) && swallowed) return;
          // 整体缩进的围栏代码 / 列表变成紧跟列表 / 脚注定义(移过去或前一块变成了列表):去掉块前缩进原样写(第一百六十五轮 A1 #1;
          // 列表第 292 轮,此前走 remark 重写)
          const lead = /^ *$/.exec(doc.slice(doc.lastIndexOf('\n', p.start.offset - 1) + 1, p.start.offset))?.[0].length ?? 0;
          const moved = (node.type.name === 'code_block' || isList(node)) && swallowed && out.includes(dedentCols(slice, lead));
          expect(moved || out.includes(slice), `未触及的块被改写:${JSON.stringify(slice)}\n${label}`).toBe(true);
        });
      }
      if (!lossy) {
        const again = await open(out);
        expect(again.crepe.getMarkdown(), `重新打开再保存变了\n${label}`).toBe(out);
        checked += 1;
      }
      await closeAll();
    }
    if (rounds >= 20) expect(checked).toBeGreaterThan(rounds * 0.6);
  }, 600_000);
});

// 第九十六轮审计 A 组 F1:写不出时写回原文不能丢块 / 重复块。文末放一个没闭合的 HTML 块(写不出的结构:后面再有块就闭合不了),
// 随机移动 / 删除 / 复制顶层块(同一节点或内容相同的新节点)。
const OPEN_HTML = ['<!-- TODO: finish\nthe draft', '<!--\nopen', '<script>\nlet a = 1', '<?php\necho 1;', '<style>\np { }', '<![CDATA[\nraw'];

describe('写不出时不丢块、不重复块', () => {
  it('随机文档(含没闭合的 HTML 块)× 随机移动 / 删除 / 复制块:读回等价,或磁盘上的块 ⊇ 没删的原文块且不重复', async () => {
    const rounds = Number(process.env.FUZZ_N ?? 40);
    const seed = Number(process.env.FUZZ_SEED ?? 96);
    const from = Number(process.env.FUZZ_FROM ?? 0);
    let lossyRounds = 0;
    for (let round = from; round < from + rounds; round += 1) {
      const r = rng(Math.imul(seed, 100_003) + round);
      const parts = Array.from({ length: 2 + Math.floor(r() * 4) }, () => BLOCKS[Math.floor(r() * BLOCKS.length)]!);
      if (r() < 0.8) parts.push(OPEN_HTML[Math.floor(r() * OPEN_HTML.length)]!);
      const doc = parts.join('\n\n') + '\n';
      if (isMilkdownUnsafe(doc)) continue;
      const o = await open(doc);
      const mount = topBlocks(o.view.state.doc);
      const steps: string[] = [];
      for (let k = 1 + Math.floor(r() * 4); k > 0; k -= 1) {
        const kids = topBlocks(o.view.state.doc);
        if (kids.length === 0) break;
        const i = Math.floor(r() * kids.length);
        const node = kids[i]!;
        const starts: number[] = [];
        o.view.state.doc.forEach((_n, pos) => starts.push(pos));
        const at = (j: number): number => (j < starts.length ? starts[j]! : o.view.state.doc.content.size);
        const src = starts.findIndex((p) => o.view.state.doc.nodeAt(p) === node);
        const dest = Math.floor(r() * (starts.length + 1));
        const op = r();
        let tr = o.view.state.tr;
        if (op < 0.5) {
          steps.push(`move ${src}->${dest}`);
          tr = tr.insert(at(dest), node).delete(tr.mapping.map(at(src)), tr.mapping.map(at(src) + node.nodeSize));
        } else if (op < 0.7) {
          steps.push(`delete ${src}`);
          tr = tr.delete(at(src), at(src) + node.nodeSize);
        } else {
          const copy = r() < 0.5 ? node : o.view.state.schema.nodeFromJSON(node.toJSON());
          steps.push(`copy ${src}->${dest}`);
          tr = tr.insert(at(dest), copy);
        }
        o.view.dispatch(tr);
      }
      const out = o.crepe.getMarkdown();
      const label = `seed=${seed} round=${round} steps=${steps.join(', ')}\nIN : ${JSON.stringify(doc)}\nOUT: ${JSON.stringify(out)}`;
      if (!o.blocks.lossy()) {
        expect(equivalentBlock(o.parse(out), o.view.state.doc), `读回与编辑器不同且没报告写不出\n${label}`).toBe(true);
      } else {
        lossyRounds += 1;
        const now = topBlocks(o.view.state.doc);
        const disk = topBlocks(o.parse(out));
        const count = (list: readonly PmNode[], m: PmNode): number => list.filter((n) => sameBlock(n, m)).length;
        for (const m of mount) {
          const need = Math.min(count(mount, m), count(now, m));
          const has = count(disk, m);
          expect(has, `没删的原文块不在磁盘上:${JSON.stringify(m.textContent)}\n${label}`).toBeGreaterThanOrEqual(need);
          expect(has, `原文块在磁盘上重复:${JSON.stringify(m.textContent)}\n${label}`).toBeLessThanOrEqual(
            Math.max(count(mount, m), count(now, m)),
          );
        }
      }
      await closeAll();
    }
    // 确实走到了写不出的组合(没闭合的 HTML 块后面移来 / 复制来块)
    if (rounds >= 20) expect(lossyRounds).toBeGreaterThan(0);
  }, 600_000);
});

// 第九十七轮审计 A 组:写不出时写回的「原文」不得比最近一次写出的内容更旧(此前重建原文块失败时退回挂载时的原文,已存盘的改动
// 被写回旧内容)。随机文档 × 随机编辑序列,穿插保存(写得出 / 写不出)、制造写不出的块、外部同步。
describe('写不出时不退回比最近一次写出更旧的内容', () => {
  const pick = <T,>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length)]!;
  /** 一段写不出的行内内容(`~~d**e**~~f`:收尾的 `~~` 前是标点、后是字母)。 */
  const unwritableText = (v: EditorView): PmNode[] => {
    const schema = v.state.schema;
    const strike = schema.marks.strike_through!.create();
    return [schema.text('d', [strike]), schema.text('e', [schema.marks.strong!.create(), strike]), schema.text('f')];
  };
  // 另加写出时与编辑器结构有差异(仍算写得出)的编辑:只含硬换行的段落(写出时不写)、Delete(把 HTML 块并进段落,写出时拆成块)
  const EDIT_OPS: ReadonlyArray<readonly [string, Op]> = [
    ...OPS,
    [
      'hardbreak-paragraph',
      (v, r) => {
        const starts: number[] = [v.state.doc.content.size];
        v.state.doc.forEach((_n, pos) => starts.push(pos));
        const { paragraph, hardbreak } = v.state.schema.nodes;
        v.dispatch(v.state.tr.insert(pick(r, starts), paragraph!.create(null, hardbreak!.create())));
      },
    ],
    ['Delete', (v) => key(v, 'Delete')],
  ];

  it('随机文档 × 随机编辑 / 保存 / 写不出 / 外部同步:写不出时磁盘上的块都来自最近一次写出的内容或编辑器,且不丢两者共有的块', async () => {
    const rounds = Number(process.env.FUZZ_N ?? 40);
    const seed = Number(process.env.FUZZ_SEED ?? 97);
    const from = Number(process.env.FUZZ_FROM ?? 0);
    let lossySaves = 0;
    const makeDoc = (r: () => number): string => {
      const parts = Array.from({ length: 2 + Math.floor(r() * 4) }, () => pick(r, BLOCKS));
      if (r() < 0.4) parts.push(pick(r, OPEN_HTML));
      return parts.join('\n\n') + '\n';
    };
    for (let round = from; round < from + rounds; round += 1) {
      const r = rng(Math.imul(seed, 100_003) + round);
      const doc = makeDoc(r);
      if (isMilkdownUnsafe(doc)) continue;
      const o = await open(doc);
      // 最近一次实际写出的内容(写不出时按块写出的也算,第一百轮审计 A 组);挂载 / 外部同步时 = 该内容
      let good = doc;
      const steps: string[] = [];
      let crashed = false;
      const onError = (e: ErrorEvent): void => {
        e.preventDefault();
        crashed = true;
      };
      window.addEventListener('error', onError);
      const count = (list: readonly PmNode[], m: PmNode): number => list.filter((n) => equivalentBlock(n, m)).length;
      const save = (): void => {
        const out = o.crepe.getMarkdown();
        const label = `seed=${seed} round=${round} steps=${steps.join(', ')}\nIN  : ${JSON.stringify(doc)}\nGOOD: ${JSON.stringify(good)}\nOUT : ${JSON.stringify(out)}`;
        if (!o.blocks.lossy()) {
          good = out;
          return;
        }
        lossySaves += 1;
        // 按写出后的样子比(段落里独占成块的 HTML 拆成块、只含硬换行的段落不算:写出时被允许的结构差异)
        const now = flowKids(topBlocks(o.view.state.doc));
        const last = flowKids(topBlocks(o.parse(good)));
        const disk = flowKids(topBlocks(o.parse(out)));
        for (const m of last) {
          const need = Math.min(count(last, m), count(now, m));
          expect(count(disk, m), `最近写出且仍在编辑器里的块不在磁盘上:${JSON.stringify(m.textContent)}\n${label}`).toBeGreaterThanOrEqual(need);
        }
        // 更旧的内容:既不在最近写出的内容里、也不在编辑器里的块;重复块:比两者都多(移走的块原位置插入写不出的块后,按位置写回
        // 原文曾把移走的块再写一份)
        for (const m of disk) {
          expect(count(last, m) + count(now, m), `磁盘上的块既不在最近写出的内容里也不在编辑器里:${JSON.stringify(m.textContent)}\n${label}`).toBeGreaterThan(0);
          expect(count(disk, m), `磁盘上的块重复:${JSON.stringify(m.textContent)}\n${label}`).toBeLessThanOrEqual(
            Math.max(count(last, m), count(now, m)),
          );
        }
        // 按身份数(第九十八轮审计 A 组):块移走后又改了内容,按写法相同数抓不到磁盘上「旧版 + 新版」各一份
        const ids = (doc: PmNode): string[] => leafIds(doc, (t) => /^[A-Za-z]{4,}/.exec(t)?.[0]);
        const [idNow, idLast, idDisk] = [ids(o.view.state.doc), ids(o.parse(good)), ids(o.parse(out))];
        for (const id of new Set(idDisk)) {
          const n = (xs: readonly string[]): number => xs.filter((x) => x === id).length;
          expect(n(idDisk), `磁盘上同一块旧版、新版各一份:${id}\n${label}`).toBeLessThanOrEqual(Math.max(n(idLast), n(idNow)));
        }
        good = out;
      };
      for (let k = 3 + Math.floor(r() * 8); k > 0 && !crashed; k -= 1) {
        const act = r();
        try {
          if (act < 0.45) {
            const [name, run] = pick(r, EDIT_OPS);
            if (name !== 'cutpaste' && name !== 'undo' && name !== 'redo') select(o.view, r, r() < 0.25);
            steps.push(`${name}@${o.view.state.selection.from}-${o.view.state.selection.to}`);
            run(o.view, r);
          } else if (act < 0.6) {
            // 写不出的块:改写一个顶层段落,或插入一段
            const paras: number[] = [];
            const starts: number[] = [];
            o.view.state.doc.forEach((n, pos) => {
              starts.push(pos);
              if (n.type.name === 'paragraph' && n.childCount > 0) paras.push(pos);
            });
            if (paras.length > 0 && r() < 0.6) {
              const pos = pick(r, paras);
              const node = o.view.state.doc.nodeAt(pos)!;
              steps.push(`unwritable@${pos}`);
              o.view.dispatch(o.view.state.tr.replaceWith(pos + 1, pos + node.nodeSize - 1, unwritableText(o.view)));
            } else {
              const at = pick(r, [...starts, o.view.state.doc.content.size]);
              steps.push(`insert-unwritable@${at}`);
              o.view.dispatch(o.view.state.tr.insert(at, o.view.state.schema.nodes.paragraph!.create(null, unwritableText(o.view))));
            }
          } else if (act < 0.92) {
            steps.push('save');
            save();
          } else {
            const synced = makeDoc(r);
            if (isMilkdownUnsafe(synced)) continue;
            steps.push(`sync ${JSON.stringify(synced)}`);
            const next = o.blocks.parse(synced) as PmNode;
            o.view.dispatch(o.view.state.tr.replaceWith(0, o.view.state.doc.content.size, next.content));
            o.blocks.resync(synced);
            good = synced;
          }
        } catch (e) {
          if ((e as { name?: string }).name === 'AssertionError') throw e;
          crashed = true;
        }
      }
      window.removeEventListener('error', onError);
      if (!crashed) {
        steps.push('save');
        save();
      }
      await closeAll();
    }
    if (rounds >= 20) expect(lossySaves).toBeGreaterThan(0);
  }, 600_000);
});

// 第九十八轮审计 A 组 1:块被移走 / 剪切后又改了内容(与原文不再逐字相同),原位置写不出的块按位置写回它的原文 → 磁盘上旧版、新版
// 各一份。文字块都带身份(`p3` / `h1` / `l2` 开头,改动只追加在末尾),按身份数,不按写法相同数。
// 第一百零一轮审计 A 组 1:文档含嵌套容器(多段引用、带子列表的列表项),段首退格 / 段末 Delete 把嵌套的段落并进相邻的块;
// 身份按文字块里出现的每个身份记号数(并进别段的段落,身份不在段首也算)。
describe('写不出时按身份不重复、不丢、不退回更旧的版本', () => {
  const pick = <T,>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length)]!;
  const idOf = (t: string): string | undefined => /^[plh]\d+/.exec(t)?.[0];
  /** 文字里的全部身份记号。 */
  const idsIn = (t: string): string[] => t.match(/[plhw]\d+/g) ?? [];
  /** 带身份的文字块的文字。 */
  const texts = (doc: PmNode): string[] => {
    const out: string[] = [];
    doc.descendants((n) => {
      if (!n.isTextblock) return true;
      const t = n.textContent.trim();
      if (idsIn(t).length > 0) out.push(t);
      return false;
    });
    return out;
  };

  it.each([1, 2, 3])('种子 %i:随机移动(⌥↑↓)/ 改字 / 剪切粘贴 / 复制 / 删除 / 制造写不出的块 / 保存', async (seed) => {
    const rounds = Number(process.env.FUZZ_N ?? 300);
    const from = Number(process.env.FUZZ_FROM ?? 0);
    const fails: string[] = [];
    let lossySaves = 0;
    for (let round = from; round < from + rounds; round += 1) {
      const r = rng(Math.imul(seed, 100_003) + round);
      let pid = 0;
      let lid = 0;
      let wid = 0; // 行内身份(行内文字挪动按它数)
      const parts: string[] = [];
      for (let i = 2 + Math.floor(r() * 5); i > 0; i -= 1) {
        const c = r();
        if (c < 0.6) parts.push(`p${pid++} text w${wid++} more w${wid++}`);
        else if (c < 0.75) parts.push(`# h${pid++} head`);
        // 容器里的文字也带行内身份(第一百零三轮:从列表项 / 引用剪切带容器上下文的片段)
        else if (c < 0.82) parts.push(Array.from({ length: 1 + Math.floor(r() * 3) }, () => `- l${lid++} item w${wid++}`).join('\n'));
        else if (c < 0.9) parts.push(`- l${lid++} parent w${wid++}\n  - l${lid++} child`);
        else if (c < 0.95) parts.push(`> p${pid++} quoted w${wid++}`);
        else parts.push(`> p${pid++} quoted w${wid++}\n>\n> p${pid++} more`);
      }
      const doc = parts.join('\n\n') + '\n';
      const o = await open(doc);
      const v = o.view;
      const schema = v.state.schema;
      // 最近一次实际写出的内容(写不出时按块写出的也算:其中别段的改动已上抛 / 存盘;第一百轮审计 A 组)
      let good = doc;
      const steps: string[] = [];
      /** 写不出的行内内容 `~~d**e**~~f`(见上)。 */
      const unwritable = (): PmNode[] => {
        const strike = schema.marks.strike_through!.create();
        return [schema.text('d', [strike]), schema.text('e', [schema.marks.strong!.create(), strike]), schema.text('f')];
      };
      const textblocks = (): Array<{ pos: number; node: PmNode }> => {
        const out: Array<{ pos: number; node: PmNode }> = [];
        v.state.doc.descendants((node, pos) => {
          if (!node.isTextblock) return true;
          out.push({ pos, node });
          return false;
        });
        return out;
      };
      const tops = (d: PmNode = v.state.doc): number[] => {
        const out: number[] = [];
        d.forEach((_n, pos) => out.push(pos));
        return [...out, d.content.size];
      };
      const save = (): void => {
        const out = o.crepe.getMarkdown();
        if (!o.blocks.lossy()) {
          good = out;
          return;
        }
        lossySaves += 1;
        const [now, last, disk] = [texts(v.state.doc), texts(o.parse(good)), texts(o.parse(out))];
        const label = `seed=${seed} round=${round} steps=${steps.join(', ')}\nIN  : ${JSON.stringify(doc)}\nGOOD: ${JSON.stringify(good)}\nOUT : ${JSON.stringify(out)}\nNOW : ${JSON.stringify(now)}`;
        const n = (xs: readonly string[], id: string): number => xs.flatMap(idsIn).filter((x) => x === id).length;
        for (const id of new Set([...now, ...last, ...disk].flatMap(idsIn))) {
          if (n(disk, id) > Math.max(n(last, id), n(now, id))) fails.push(`DUP ${id}\n${label}`);
          if (n(disk, id) < Math.min(n(last, id), n(now, id))) fails.push(`LOST ${id}\n${label}`);
        }
        for (const t of disk) if (!last.includes(t) && !now.includes(t)) fails.push(`OLDER ${t}\n${label}`);
        good = out;
      };
      for (let k = 3 + Math.floor(r() * 9); k > 0; k -= 1) {
        const act = r() * 1.3;
        const top = v.state.doc;
        if (act < 0.2) {
          const tb = pick(r, textblocks());
          v.dispatch(v.state.tr.setSelection(TextSelection.create(top, tb.pos + tb.node.nodeSize - 1)));
          const up = r() < 0.5;
          steps.push(`move${up ? 'Up' : 'Down'}:${tb.node.textContent}`);
          key(v, up ? 'ArrowUp' : 'ArrowDown', { alt: true });
        } else if (act < 0.38) {
          const tb = pick(r, textblocks());
          const ch = pick(r, ['Z', 'Y', 'X']);
          steps.push(`edit:${tb.node.textContent}+${ch}`);
          v.dispatch(v.state.tr.insertText(ch, tb.pos + tb.node.nodeSize - 1));
        } else if (act < 0.5) {
          const at = pick(r, tops());
          steps.push(`insert-unwritable@${at}`);
          v.dispatch(v.state.tr.insert(at, schema.nodes.paragraph!.create(null, unwritable())));
        } else if (act < 0.58) {
          // 把文字块身份之后的内容换成写不出的(留着身份:复制出的同一块与它仍算同一身份,不把「原地写回旧版 + 别处的副本」当重复)
          const tb = pick(r, textblocks());
          steps.push(`unwritable:${tb.node.textContent}`);
          const keep = (idOf(tb.node.textContent) ?? '').length;
          v.dispatch(v.state.tr.replaceWith(tb.pos + 1 + keep, tb.pos + tb.node.nodeSize - 1, unwritable()));
        } else if (act < 0.82) {
          if (act < 0.76 && act >= 0.7) {
            // 复制一个顶层块(同一节点)到别处
            const i = Math.floor(r() * top.childCount);
            const at = pick(r, tops());
            steps.push(`copy#${i}->${at}`);
            v.dispatch(v.state.tr.insert(at, top.child(i)));
            continue;
          }
          if (top.childCount < 2) continue;
          const i = Math.floor(r() * top.childCount);
          const start = tops()[i]!;
          const node = top.child(i);
          const tr = v.state.tr.delete(start, start + node.nodeSize);
          if (act < 0.7) {
            // 剪切一个顶层块粘到别处
            const at = pick(r, tops(tr.doc));
            steps.push(`cutpaste#${i}->${at}`);
            tr.insert(at, node);
          } else steps.push(`delete#${i}`);
          v.dispatch(tr);
        } else if (act < 0.9) {
          // 第九十九轮审计 A 组:按块内容起点认原地改 —— 段首回车 / 段首退格(并进上一块)/ 标题改级别 / 标题 id 同步
          const tb = pick(r, textblocks());
          const c = r();
          if (c < 0.3) {
            steps.push(`enterAtStart:${tb.node.textContent}`);
            v.dispatch(v.state.tr.setSelection(TextSelection.create(top, tb.pos + 1)));
            key(v, 'Enter');
          } else if (c < 0.6) {
            steps.push(`backspaceAtStart:${tb.node.textContent}`);
            v.dispatch(v.state.tr.setSelection(TextSelection.create(top, tb.pos + 1)));
            key(v, 'Backspace');
          } else if (tb.node.type.name === 'heading') {
            const level = 1 + Math.floor(r() * 3);
            steps.push(`heading${c < 0.8 ? 'Level' + level : 'Id'}:${tb.node.textContent}`);
            const tr = v.state.tr;
            if (c < 0.8) tr.setBlockType(tb.pos + 1, tb.pos + 1, schema.nodes.heading!, { ...tb.node.attrs, level });
            else tr.setNodeMarkup(tb.pos, undefined, { ...tb.node.attrs, id: `id-${level}` }).setMeta('addToHistory', false);
            v.dispatch(tr);
          }
        } else if (act < 1) {
          steps.push('save');
          save();
        } else if (act >= 1.15) {
          // 第一百零二轮:行内文字(整词的一段,不是整块)剪切粘贴 / 拖动到另一个文字块的词边界,多半挑写不出的块(此前源块按编辑器
          // 写出、写不出的目标块按原文写回,那段两边都不在)
          const all = textblocks().filter(({ node }) => /\S/.test(node.textContent));
          if (all.length < 2) continue;
          // 第一百零三轮:从列表项 / 引用剪切的片段带容器上下文,粘进引用段首生成 ReplaceAroundStep(此前认不出挪动)
          const inside = (pos: number, types: readonly string[]): boolean => {
            const $p = v.state.doc.resolve(pos);
            for (let d = $p.depth; d > 0; d -= 1) if (types.includes($p.node(d).type.name)) return true;
            return false;
          };
          const quoted = all.filter((tb) => inside(tb.pos, ['blockquote']));
          const contained = all.filter((tb) => inside(tb.pos, ['blockquote', 'list_item']));
          const ctx = quoted.length > 0 && contained.length > 1 && r() < 0.6;
          const src = pick(r, ctx ? contained : all);
          const words = [...src.node.textContent.matchAll(/\S+/g)];
          const i = Math.floor(r() * words.length);
          const j = i + Math.floor(r() * (words.length - i));
          const [a, b] = [src.pos + 1 + words[i]!.index, src.pos + 1 + words[j]!.index + words[j]![0].length];
          const others = (ctx ? quoted : all).filter((tb) => tb.pos !== src.pos);
          if (others.length === 0) continue;
          const struck = others.filter(({ node }) => node.rangeHasMark(0, node.content.size, schema.marks.strike_through!));
          const dst = pick(r, struck.length > 0 && r() < 0.6 ? struck : others);
          const gaps = [0, ...[...dst.node.textContent.matchAll(/ /g)].map((m) => m.index + 1), dst.node.content.size];
          const at = dst.pos + 1 + (ctx ? 0 : pick(r, gaps));
          const drag = !ctx && r() < 0.5;
          steps.push(`${drag ? 'drag' : 'cutpaste'}「${src.node.textContent.slice(a - src.pos - 1, b - src.pos - 1)}」->${dst.node.textContent}@${at - dst.pos - 1}`);
          if (drag) {
            const slice = v.state.doc.slice(a, b);
            const tr = v.state.tr.delete(a, b);
            const to = tr.mapping.map(at);
            v.dispatch(tr.replaceRange(to, to, slice).setMeta('uiEvent', 'drop'));
          } else {
            setSel(v, a, b);
            const clip = cut(v);
            setSel(v, at > a ? at - (b - a) : at);
            paste(v, clip);
          }
          const nested = textblocks().filter((t) => inside(t.pos, ['blockquote', 'list_item']));
          if (ctx && nested.length > 0 && r() < 0.5) {
            // 同一次写出里让某个容器里的文字块写不出(多半是挪动的源 / 目标块之一)
            const tb = pick(r, nested);
            steps.push(`unwritableEnd:${tb.node.textContent}`);
            v.dispatch(v.state.tr.insert(tb.pos + tb.node.nodeSize - 1, unwritable()));
          }
        } else {
          // 第一百零一轮审计 A 组 1:顶层文字块 P 紧接着引用 / 列表 C 时,(多半先把 P 换成写不出的)C 的首段段首退格或 P 段末
          // Delete,把嵌套的首段并进 P(此前 P 写不出时仍判原地,按块写回原文,并进来的那段丢);没有这样的接缝 → 随机文字块
          const seams: Array<{ p: number; t: number }> = [];
          top.forEach((node, pos) => {
            const next = top.nodeAt(pos + node.nodeSize);
            if (node.isTextblock && node.childCount > 0 && next && !next.isTextblock && !next.isLeaf) {
              let t = -1;
              next.descendants((n, p) => {
                if (t < 0 && n.isTextblock) t = pos + node.nodeSize + 1 + p;
                return t < 0;
              });
              if (t >= 0) seams.push({ p: pos, t });
            }
          });
          const back = r() < 0.6;
          if (seams.length > 0) {
            const s = pick(r, seams);
            const p = top.nodeAt(s.p)!;
            if (r() < 0.6 && !p.rangeHasMark(0, p.content.size, schema.marks.strike_through!)) {
              const keep = (idOf(p.textContent) ?? '').length;
              steps.push(`unwritable:${p.textContent}`);
              v.dispatch(v.state.tr.replaceWith(s.p + 1 + keep, s.p + p.nodeSize - 1, unwritable()));
            }
            // P 换了内容:C 里的位置随 P 的长度变化平移
            const now = v.state.doc;
            const at = back ? s.t + (now.content.size - top.content.size) + 1 : s.p + now.nodeAt(s.p)!.nodeSize - 1;
            steps.push(`${back ? 'backspaceAtStart' : 'deleteAtEnd'}:${now.resolve(at).parent.textContent}`);
            v.dispatch(v.state.tr.setSelection(TextSelection.create(now, at)));
          } else {
            const tb = pick(r, textblocks());
            steps.push(`${back ? 'backspaceAtStart' : 'deleteAtEnd'}:${tb.node.textContent}`);
            v.dispatch(v.state.tr.setSelection(TextSelection.create(top, back ? tb.pos + 1 : tb.pos + tb.node.nodeSize - 1)));
          }
          key(v, back ? 'Backspace' : 'Delete');
        }
      }
      steps.push('save');
      save();
      await closeAll();
    }
    expect(fails.slice(0, 3).join('\n\n')).toBe('');
    // 确实走到了写不出的保存
    if (rounds >= 20) expect(lossySaves).toBeGreaterThan(rounds / 2);
  }, 600_000);
});

// 第一百零四轮审计 A 组:跨块剪切粘到前一块 / 后一块的任意位置(块边界挪过的文字既没被删除也没被插入)、拖动任意范围(跨容器时
// 生成 ReplaceAroundStep,其 gap 挪进别的文字块)。写不出时由写出后的文字守护兜底,断言同上(按身份不丢 / 不重复 / 不退回)。
// 身份是互不共享二元组的两个汉字(第 i 个 = U+4E00 起第 2i、2i+1 个字),与守护的二元组口径无关地数。
describe('写不出时文字守护:跨块剪切粘贴 / 拖动任意范围不丢、不重复', () => {
  const pick = <T,>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length)]!;
  const token = (i: number): string => String.fromCharCode(0x4e00 + 2 * i, 0x4e01 + 2 * i);
  const texts = (doc: PmNode): string[] => {
    const out: string[] = [];
    doc.descendants((n) => {
      if (!n.isTextblock) return true;
      out.push(n.textContent.trim());
      return false;
    });
    return out.filter((t) => t !== '');
  };

  it.each([1, 2, 3])('种子 %i', async (seed) => {
    const rounds = Number(process.env.FUZZ_N ?? 150);
    const from = Number(process.env.FUZZ_FROM ?? 0);
    const fails: string[] = [];
    let lossySaves = 0;
    let ras = 0;
    let typedAfterWhole = 0;
    for (let round = from; round < from + rounds; round += 1) {
      const r = rng(Math.imul(seed, 100_003) + round);
      let id = 0;
      const words = (): string => `${token(id++)} text ${token(id++)}`;
      const parts: string[] = [];
      for (let i = 2 + Math.floor(r() * 4); i > 0; i -= 1) {
        const c = r();
        if (c < 0.45) parts.push(words());
        else if (c < 0.6) parts.push(`# ${words()}`);
        else if (c < 0.75) parts.push(`- ${words()}\n- ${words()}`);
        else if (c < 0.85) parts.push(`- ${words()}\n  - ${words()}`);
        else parts.push(`> ${words()}\n>\n> ${words()}`);
      }
      const doc = parts.join('\n\n') + '\n';
      const ids = Array.from({ length: id }, (_, i) => token(i));
      const o = await open(doc);
      const v = o.view;
      const schema = v.state.schema;
      const dispatch = v.dispatch.bind(v);
      v.dispatch = (tr) => {
        if (tr.steps.some((s) => s instanceof ReplaceAroundStep)) ras += 1;
        dispatch(tr);
      };
      let good = doc;
      // 最近一次保存是否整篇写回(输出 = 先前写出的内容)
      let wholeBack = false;
      const steps: string[] = [];
      const textblocks = (): Array<{ pos: number; node: PmNode }> => {
        const out: Array<{ pos: number; node: PmNode }> = [];
        v.state.doc.descendants((node, pos) => {
          if (!node.isTextblock) return true;
          out.push({ pos, node });
          return false;
        });
        return out;
      };
      /** 文字块里的任意位置。 */
      const anyIn = (tb: { pos: number; node: PmNode }): number => tb.pos + 1 + Math.floor(r() * (tb.node.content.size + 1));
      const save = (): void => {
        const out = o.crepe.getMarkdown();
        wholeBack = o.blocks.lossy() && out === good;
        if (!o.blocks.lossy()) {
          good = out;
          return;
        }
        lossySaves += 1;
        const [now, last, disk] = [texts(v.state.doc), texts(o.parse(good)), texts(o.parse(out))];
        const label = `seed=${seed} round=${round} steps=${steps.join(' | ')}\nIN  : ${JSON.stringify(doc)}\nGOOD: ${JSON.stringify(good)}\nOUT : ${JSON.stringify(out)}\nNOW : ${JSON.stringify(now)}`;
        const n = (xs: readonly string[], t: string): number => xs.reduce((s, x) => s + x.split(t).length - 1, 0);
        for (const t of ids) {
          if (n(disk, t) > Math.max(n(last, t), n(now, t))) fails.push(`DUP ${t}\n${label}`);
          if (n(disk, t) < Math.min(n(last, t), n(now, t))) fails.push(`LOST ${t}\n${label}`);
        }
        for (const t of disk) if (!last.includes(t) && !now.includes(t)) fails.push(`OLDER ${t}\n${label}`);
        good = out;
      };
      /** 写不出:末尾加 `~~d**e**~~f`,或末尾加斜体的「.」(标点紧挨字母的强调)。 */
      const unwritable = (tb: { pos: number; node: PmNode }): void => {
        const end = tb.pos + tb.node.nodeSize - 1;
        steps.push(`unwritable:${tb.node.textContent}`);
        if (r() < 0.5) v.dispatch(v.state.tr.insert(end, schema.text('.', [schema.marks.emphasis!.create()])));
        else {
          const strike = schema.marks.strike_through!.create();
          const nodes = [schema.text('d', [strike]), schema.text('e', [schema.marks.strong!.create(), strike]), schema.text('f')];
          v.dispatch(v.state.tr.insert(end, nodes));
        }
      };
      /**
       * 整篇写回后接着编辑(第一百零五轮审计 A 组 1):在任意文字块的任意位置逐字打出一个身份 —— 多半是该块里已有的(挪进写不出的
       * 块的那个身份再打一遍),然后多半再保存。
       */
      const typeAfterWhole = (): void => {
        const tb = pick(r, textblocks());
        const own = ids.filter((t) => tb.node.textContent.includes(t));
        const t = own.length > 0 && r() < 0.7 ? pick(r, own) : pick(r, ids);
        const at = anyIn(tb);
        steps.push(`typeAfterWhole:${t}@${tb.node.textContent}:${at - tb.pos - 1}`);
        setSel(v, at);
        typeText(v, t);
        typedAfterWhole += 1;
        if (r() < 0.7) {
          steps.push('save');
          save();
        }
      };
      for (let k = 3 + Math.floor(r() * 7); k > 0; k -= 1) {
        const act = r();
        let tbs = textblocks();
        if (act < 0.2) {
          unwritable(pick(r, tbs));
        } else if (act < 0.3) {
          if (wholeBack) {
            typeAfterWhole();
            continue;
          }
          const tb = pick(r, tbs);
          steps.push(`type:${tb.node.textContent}`);
          setSel(v, tb.pos + tb.node.nodeSize - 1);
          typeText(v, 'X');
        } else if (act < 0.65) {
          // 跨两个相邻文字块选中剪切,粘到合并后那块 / 其前一块 / 后一块的任意位置(有时剪切与粘贴之间写出一次)
          if (tbs.length < 2) continue;
          const i = Math.floor(r() * (tbs.length - 1));
          // 多半先让其中一块写不出(审计:后一块写不出、粘回前一块里)
          if (r() < 0.6) {
            unwritable(tbs[i + (r() < 0.7 ? 1 : 0)]!);
            tbs = textblocks();
          }
          const [a, b] = [anyIn(tbs[i]!), anyIn(tbs[i + 1]!)];
          steps.push(`cut[${v.state.doc.textBetween(a, b, '⏎')}]`);
          setSel(v, a, b);
          const clip = cut(v);
          if (r() < 0.3) {
            steps.push('save');
            save();
          }
          const after = textblocks();
          const cutAt = v.state.selection.from;
          const j = after.findIndex((tb) => tb.pos + tb.node.nodeSize > cutAt);
          const joined = after[j < 0 ? after.length - 1 : j]!;
          // 多半粘回合并后那块里剪切点之前(块边界挪过那段文字);否则其前一块 / 后一块 / 它自己的任意位置
          const back = r() < 0.5 && cutAt > joined.pos;
          const dst = back ? joined : after[Math.max(0, Math.min(after.length - 1, after.indexOf(joined) + pick(r, [-1, 0, 1])))]!;
          const at = back ? joined.pos + 1 + Math.floor(r() * (cutAt - joined.pos)) : anyIn(dst);
          steps.push(`paste@${dst.node.textContent}:${at - dst.pos - 1}`);
          setSel(v, at);
          paste(v, clip);
        } else if (act < 0.85) {
          // 拖动任意范围(可跨块 / 跨容器)放到任意文字块的任意位置
          const [x, y] = [anyIn(pick(r, tbs)), anyIn(pick(r, tbs))];
          const [a, b] = x <= y ? [x, y] : [y, x];
          if (a === b) continue;
          const at = anyIn(pick(r, tbs));
          steps.push(`drag[${v.state.doc.textBetween(a, b, '⏎')}]->${at}`);
          try {
            const slice = v.state.doc.slice(a, b);
            const tr = v.state.tr.delete(a, b);
            const to = tr.mapping.map(at);
            v.dispatch(tr.replaceRange(to, to, slice).setMeta('uiEvent', 'drop'));
          } catch {
            steps.push('(drag rejected)');
          }
        } else {
          steps.push('save');
          save();
          while (wholeBack && r() < 0.6) typeAfterWhole();
        }
      }
      steps.push('save');
      save();
      await closeAll();
    }
    expect(fails.slice(0, 3).join('\n\n')).toBe('');
    if (rounds >= 20) {
      expect(lossySaves).toBeGreaterThan(rounds / 2);
      expect(ras).toBeGreaterThan(0);
      expect(typedAfterWhole).toBeGreaterThan(0);
    }
  }, 1_800_000);
});

// 第九十九轮审计 A 组(差分):只做原地改(打字 / 制造写不出 / 标题改级别 / 标题 id 同步 / 段首回车 / 删空段落 / 撤销重做)时,
// 不得把原文块误判成移走 —— 误判就整篇写回最近写出的内容,写不出期间写出过的别段改动被退回、之后的改动不落盘。第九十八轮前的
// 实现不按事务认原地改(写法相同的不在别处就按块写回),只做原地改时它的输出是「不含写不出改动的顶层块都按编辑器里的内容写出」,
// 按此断言(写不出的改动只用删除线造,没有删除线的顶层块都写得出)。
describe('只做原地改时不误判成移走:写不出的块之外的改动照常写出', () => {
  const pick = <T,>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length)]!;
  const idOf = (t: string): string | undefined => /[plh]\d+/.exec(t)?.[0];
  /** 节点(含自身)里带身份的文字块的文字。 */
  const texts = (node: PmNode): string[] => {
    const out: string[] = [];
    const visit = (n: PmNode): boolean => {
      if (!n.isTextblock) return true;
      const t = n.textContent.trim();
      if (idOf(t) !== undefined) out.push(t);
      return false;
    };
    if (visit(node)) node.descendants(visit);
    return out;
  };

  it.each([1, 2, 3])('种子 %i:随机原地改 / 保存,写不出时没有删除线的顶层块都按编辑器内容写出', async (seed) => {
    const rounds = Number(process.env.FUZZ_N ?? 100);
    const from = Number(process.env.FUZZ_FROM ?? 0);
    const fails: string[] = [];
    let lossySaves = 0;
    for (let round = from; round < from + rounds; round += 1) {
      const r = rng(Math.imul(seed, 100_003) + round);
      let id = 0;
      const parts: string[] = [];
      for (let i = 2 + Math.floor(r() * 4); i > 0; i -= 1) {
        const c = r();
        // 段首有时是不带身份的词(双击选中它连同段首打的字重打,身份仍在)
        if (c < 0.5) parts.push(`${r() < 0.5 ? 'ab ' : ''}p${id++} text`);
        else if (c < 0.8) parts.push(`${'#'.repeat(1 + Math.floor(r() * 3))} h${id++} head`);
        else if (c < 0.9) parts.push(`- l${id++} item\n- l${id++} item`);
        else if (c < 0.95) parts.push(`> p${id++} quoted`);
        else parts.push(`> p${id++} quoted\n>\n> p${id++} more`);
      }
      const doc = parts.join('\n\n') + '\n';
      const o = await open(doc);
      const v = o.view;
      const schema = v.state.schema;
      const steps: string[] = [];
      const unwritable = (): PmNode[] => {
        const strike = schema.marks.strike_through!.create();
        return [schema.text('d', [strike]), schema.text('e', [schema.marks.strong!.create(), strike]), schema.text('f')];
      };
      const textblocks = (): Array<{ pos: number; node: PmNode }> => {
        const out: Array<{ pos: number; node: PmNode }> = [];
        v.state.doc.descendants((node, pos) => {
          if (!node.isTextblock) return true;
          if (idOf(node.textContent) !== undefined) out.push({ pos, node });
          return false;
        });
        return out;
      };
      const tops = (match: (n: PmNode) => boolean): Array<{ pos: number; node: PmNode }> => {
        const out: Array<{ pos: number; node: PmNode }> = [];
        v.state.doc.forEach((node, pos) => {
          if (match(node)) out.push({ pos, node });
        });
        return out;
      };
      const isEmpty = (n: PmNode): boolean => n.type.name === 'paragraph' && n.childCount === 0;
      const save = (): void => {
        const out = o.crepe.getMarkdown();
        if (!o.blocks.lossy()) return;
        lossySaves += 1;
        const disk = texts(o.parse(out));
        const missing: string[] = [];
        v.state.doc.forEach((top) => {
          let struck = false;
          top.descendants((n) => {
            if (n.marks.some((m) => m.type.name === 'strike_through')) struck = true;
          });
          if (!struck) missing.push(...texts(top).filter((t) => !disk.includes(t)));
        });
        if (missing.length > 0) {
          fails.push(
            `seed=${seed} round=${round} steps=${steps.join(', ')}\nIN  : ${JSON.stringify(doc)}\nOUT : ${JSON.stringify(out)}\n缺: ${JSON.stringify(missing)}`,
          );
        }
      };
      for (let k = 4 + Math.floor(r() * 10); k > 0; k -= 1) {
        const act = r() * 1.35;
        if (act < 0.2) {
          const tb = pick(r, textblocks());
          const atStart = r() < 0.3;
          const ch = pick(r, ['X', 'Y', 'Z', 'Big ']);
          steps.push(`type${atStart ? 'Start' : ''}:${tb.node.textContent}+${ch}`);
          setSel(v, atStart ? tb.pos + 1 : tb.pos + tb.node.nodeSize - 1);
          typeText(v, ch);
        } else if (act < 0.32) {
          const tb = pick(r, textblocks());
          steps.push(`unwritable:${tb.node.textContent}`);
          const t = tb.node.textContent;
          const keep = t.indexOf(idOf(t)!) + idOf(t)!.length;
          v.dispatch(v.state.tr.replaceWith(tb.pos + 1 + keep, tb.pos + tb.node.nodeSize - 1, unwritable()));
        } else if (act < 0.44) {
          const hs = tops((n) => n.type.name === 'heading');
          if (hs.length === 0) continue;
          const h = pick(r, hs);
          const level = 1 + Math.floor(r() * 3);
          steps.push(`level${level}:${h.node.textContent}`);
          v.dispatch(v.state.tr.setBlockType(h.pos + 1, h.pos + 1, schema.nodes.heading!, { ...h.node.attrs, level }));
        } else if (act < 0.54) {
          const hs = tops((n) => n.type.name === 'heading');
          if (hs.length === 0) continue;
          const h = pick(r, hs);
          steps.push(`idSync:${h.node.textContent}`);
          // 同 markdown-heading-id 的 syncHeadingIds
          const tr = v.state.tr.setNodeMarkup(h.pos, undefined, { ...h.node.attrs, id: `id-${Math.floor(r() * 1000)}` });
          v.dispatch(tr.setMeta('addToHistory', false));
        } else if (act < 0.66) {
          const ts = tops((n) => n.isTextblock && !isEmpty(n));
          if (ts.length === 0) continue;
          const t = pick(r, ts);
          steps.push(`enterAtStart:${t.node.textContent}`);
          setSel(v, t.pos + 1);
          key(v, 'Enter');
        } else if (act < 0.74) {
          const es = tops(isEmpty);
          if (es.length === 0) continue;
          const e = pick(r, es);
          const next = v.state.doc.nodeAt(e.pos + e.node.nodeSize);
          if (r() < 0.5 && next?.type.name === 'paragraph') {
            // 下一段段首退格(与空段落合并)
            steps.push(`backspaceInto:${next.textContent}`);
            setSel(v, e.pos + e.node.nodeSize + 1);
            key(v, 'Backspace');
          } else {
            steps.push(`dropEmpty@${e.pos}`);
            v.dispatch(v.state.tr.delete(e.pos, e.pos + e.node.nodeSize));
          }
        } else if (act < 0.8) {
          steps.push('undo');
          undo(v.state, v.dispatch);
        } else if (act < 0.86) {
          steps.push('redo');
          redo(v.state, v.dispatch);
        } else if (act < 1) {
          steps.push('save');
          save();
        } else if (act >= 1.25) {
          // 第一百零二轮 A 组:容器(引用 / 列表)里的文字块 ⌥↑ / ⌥↓(容器内整段替换兄弟节点,仍是容器原地改;此前容器里全部文字块
          // 端点被越过,误判成移走)
          const nested = textblocks().filter(({ pos }) => v.state.doc.resolve(pos).depth > 0);
          if (nested.length === 0) continue;
          const tb = pick(r, nested);
          const up = r() < 0.5;
          steps.push(`containerMove${up ? 'Up' : 'Down'}:${tb.node.textContent}`);
          setSel(v, tb.pos + tb.node.nodeSize - 1);
          key(v, up ? 'ArrowUp' : 'ArrowDown', { alt: true });
        } else {
          // 第一百轮审计 A 组:块内选区替换 / 删除跨过先前段首打字的插入点(此前按段首插入点后的位置认原地,被删除区间包住 → 误判
          // 成移走)。从段首起到身份之前的一段,或双击选中一个不含身份的词(含段首打的字连着原来的首词),重打或删掉
          // 多半挑写不出的块(只有它们写不出时才问是不是原地改),多半先在段首打几个字再选
          const struck = textblocks().filter(({ node }) => node.rangeHasMark(0, node.content.size, schema.marks.strike_through!));
          let tb = pick(r, struck.length > 0 && r() < 0.6 ? struck : textblocks());
          if (r() < 0.5) {
            const prefix = pick(r, ['Big ', 'Q', 'zz']);
            steps.push(`typeStart:${tb.node.textContent}+${prefix}`);
            setSel(v, tb.pos + 1);
            typeText(v, prefix);
            tb = { pos: tb.pos, node: v.state.doc.nodeAt(tb.pos)! };
          }
          const t = tb.node.textContent;
          const lead = t.indexOf(idOf(t)!);
          const words = [...t.matchAll(/\S+/g)].filter((w) => idOf(w[0]) === undefined);
          let a: number;
          let b: number;
          if (r() < 0.5) {
            if (lead === 0) continue;
            a = Math.floor(r() * lead);
            b = lead;
          } else {
            if (words.length === 0) continue;
            const w = pick(r, words);
            a = w.index;
            b = w.index + w[0].length;
          }
          const retype = r() < 0.6 ? pick(r, ['N', 'Wx', 'Big ']) : '';
          steps.push(`${retype ? 'retype' : 'delete'}[${a},${b})${retype}:${t}`);
          setSel(v, tb.pos + 1 + a, tb.pos + 1 + b);
          if (retype) typeText(v, retype);
          else key(v, 'Backspace');
        }
      }
      steps.push('save');
      save();
      await closeAll();
    }
    expect(fails.length, fails.slice(0, 3).join('\n\n')).toBe(0);
    // 确实走到了写不出的保存
    if (rounds >= 20) expect(lossySaves).toBeGreaterThan(rounds / 2);
  }, 600_000);
});

// 第九十五轮审计 B 组 1:两块原样相邻拼接可能被 CommonMark 合并 / 改义(同符号列表合并、缩进代码块并进前面的列表 / 脚注定义 /
// 缩进代码块……)。各种块两两之间夹一段、删掉这段后保存:读回的顶层块与编辑器里一致、不报告写不出。
const PAIR_BLOCKS = [
  '# Heading one',
  'Setext\n======',
  'Plain paragraph with **bold** and `code`.',
  'Soft\nwrapped line',
  'Hard break  \nnext',
  'Inline <kbd>K</kbd> html',
  '<div align="center">\n  <b>hi</b>\n</div>',
  '<!-- c -->',
  '---',
  '- a\n- b',
  '* star\n* two',
  '1. one\n2. two',
  '3. three\n4. four',
  '1) paren',
  '- [ ] todo\n- [x] done',
  '- loose\n\n- list',
  '> quote line\n> more',
  '| h1 | h2 |\n|---|---|\n| a | b |',
  '```py\nprint(1)\n```',
  '~~~\ntilde\n~~~',
  '    indented code',
  '$$\na = b\n$$',
  'x[^1]\n\n[^1]: foot',
];

describe('任意两种块变成相邻', () => {
  it('删掉夹在中间的段落后保存:读回的顶层块与编辑器里一致,不报告写不出', async () => {
    let checked = 0;
    for (const a of PAIR_BLOCKS) {
      for (const b of PAIR_BLOCKS) {
        const doc = `${a}\n\nMIDDLE\n\n${b}\n`;
        if (isMilkdownUnsafe(doc)) continue;
        const o = await open(doc);
        o.view.state.doc.forEach((node, pos) => {
          if (node.textContent === 'MIDDLE') o.view.dispatch(o.view.state.tr.delete(pos, pos + node.nodeSize));
        });
        const out = o.crepe.getMarkdown();
        const label = `${JSON.stringify(a)} + ${JSON.stringify(b)}\nOUT: ${JSON.stringify(out)}`;
        expect(o.blocks.lossy(), `报告写不出\n${label}`).toBe(false);
        const back = o.parse(out);
        expect(topBlocks(back).map((n) => n.type.name), `读回的顶层块变了\n${label}`).toEqual(
          topBlocks(o.view.state.doc).map((n) => n.type.name),
        );
        expect(equivalentBlock(back, o.view.state.doc), `读回与编辑器不同\n${label}`).toBe(true);
        checked += 1;
        await closeAll();
      }
    }
    expect(checked).toBeGreaterThan(PAIR_BLOCKS.length ** 2 * 0.9);
  }, 600_000);

  // 第一百三十六轮:选中夹在中间那段的文字按 ⇧Enter(换成硬换行)→ 只含硬换行的段落写出来什么都没有,两侧的块照样相邻。
  // 此前不当它是空段落:同符号的两个列表原样拼接并成一个列表(缩进代码块并进列表项),且没报告写不出
  it('夹在中间的段落换成只含硬换行(选中文字 ⇧Enter)后保存:读回的顶层块与编辑器里一致(不算只含硬换行的段落),不报告写不出', async () => {
    let checked = 0;
    for (const a of PAIR_BLOCKS) {
      for (const b of PAIR_BLOCKS) {
        const doc = `${a}\n\nMIDDLE\n\n${b}\n`;
        if (isMilkdownUnsafe(doc)) continue;
        const o = await open(doc);
        o.view.state.doc.forEach((node, pos) => {
          if (node.textContent === 'MIDDLE') setSel(o.view, pos + 1, pos + node.nodeSize - 1);
        });
        key(o.view, 'Enter', { shift: true });
        const out = o.crepe.getMarkdown();
        const label = `${JSON.stringify(a)} + ${JSON.stringify(b)}\nOUT: ${JSON.stringify(out)}`;
        expect(o.blocks.lossy(), `报告写不出\n${label}`).toBe(false);
        const back = o.parse(out);
        expect(flowKids(topBlocks(back)).map((n) => n.type.name), `读回的顶层块变了\n${label}`).toEqual(
          flowKids(topBlocks(o.view.state.doc)).map((n) => n.type.name),
        );
        expect(equivalentBlock(back, o.view.state.doc), `读回与编辑器不同\n${label}`).toBe(true);
        checked += 1;
        await closeAll();
      }
    }
    expect(checked).toBeGreaterThan(PAIR_BLOCKS.length ** 2 * 0.9);
  }, 600_000);

  // 守护用例(第 137 轮审计 A2-3:回退 isEmptyParagraph 后仍通过,无鉴别力):引用 / 列表项里改了子块,整个容器(引用 / 列表项)
  // 都按 remark 写(列表逐项、只按项配对,不按项里的子块配对),相邻列表换符号由 remark 处理,不经过 isEmptyParagraph。
  // 有鉴别力的是上面顶层的「夹在中间的段落换成只含硬换行」;这里守护嵌套时同样不并成一个列表、不报告写不出
  it('引用 / 列表项里两个列表之间的段落换成只含硬换行后保存:两个列表不并成一个,不报告写不出', async () => {
    for (const doc of ['> - a\n>\n> MIDDLE\n>\n> - b\n', '- x\n\n  - a\n\n  MIDDLE\n\n  - b\n', '> 1. a\n>\n> MIDDLE\n>\n> 2. b\n']) {
      const o = await open(doc);
      o.view.state.doc.descendants((node, pos) => {
        if (node.type.name === 'paragraph' && node.textContent === 'MIDDLE') setSel(o.view, pos + 1, pos + node.nodeSize - 1);
      });
      key(o.view, 'Enter', { shift: true });
      const out = o.crepe.getMarkdown();
      const label = `IN : ${JSON.stringify(doc)}\nOUT: ${JSON.stringify(out)}`;
      expect(o.blocks.lossy(), `报告写不出\n${label}`).toBe(false);
      expect(equivalentBlock(o.parse(out), o.view.state.doc), `读回与编辑器不同\n${label}`).toBe(true);
      await closeAll();
    }
  });
});

// 第一百六十三轮 A1 #5:有序列表(起始号使增删项后编号跨位数:9→10、99→100、10→9)随机插 / 删项,保存后编号连续、未改的项逐字
// (只换编号、按旧内容列缩进的续行同步增减对齐空格)。只用能对齐的夹具(续行用空格缩进到内容列;制表符等对不齐的退回不重排
// 编号的原文,是刻意差异,见 README)。
describe('有序列表增删项:编号连续、未改的项逐字(跨位数)', () => {
  // 项的身份 `iN`;`W` 换成该项内容列宽的空格
  const BODIES = [
    (id: string) => `${id} b\\_c *a*`,
    (id: string) => `${id}\n\nW para _x_`,
    (id: string) => `${id}\nW\`\`\`js\nWx  =  1\nW   \n\nW\`\`\``,
    (id: string) => `${id}\nW> quote *q*\nW> more`,
    (id: string) => `${id}\nW- sub _s_\nW  more`,
    (id: string) => `${id}\n\nW    indented\nW      \nW    code`,
  ];
  const BOUNDARIES = [10, 11, 100, 101];
  const width = (n: number): number => String(n).length + 2;

  it.each([1, 2])('种子 %i', async (seed) => {
    const rounds = Number(process.env.FUZZ_N ?? 30);
    const from = Number(process.env.FUZZ_FROM ?? 0);
    for (let round = from; round < from + rounds; round += 1) {
      const r = rng(Math.imul(seed, 7919) + round);
      for (let w = 0; w < 8; w += 1) r(); // 相邻种子的头几个数几乎相同
      const count = 2 + Math.floor(r() * 3);
      // 起始号让编号位数的分界(10 / 100)落在列表里或紧挨着:增删项后未改的项跨位数
      const start = Math.max(1, BOUNDARIES[Math.floor(r() * BOUNDARIES.length)]! - 1 - Math.floor(r() * count));
      const loose = r() < 0.5;
      const items = Array.from({ length: count }, (_, k) => {
        const n = start + k;
        const body = BODIES[Math.floor(r() * BODIES.length)]!(`i${k}`).replace(/^W/gm, ' '.repeat(width(n)));
        return { id: `i${k}`, text: `${n}. ${body}` };
      });
      const doc = items.map((i) => i.text).join(loose ? '\n\n' : '\n') + '\n';
      const o = await open(doc);
      const steps: string[] = [];
      // 随机插 / 删一到两项(直接改文档:回车 / 退格在多块的项里会拆动未改的项)
      for (let k = 1 + Math.floor(r() * 2); k > 0; k -= 1) {
        const cur = o.view.state.doc.firstChild!;
        const at = Math.floor(r() * cur.childCount);
        let pos = 1;
        for (let c = 0; c < at; c += 1) pos += cur.child(c).nodeSize;
        const item = cur.child(at);
        if (r() < 0.5 && cur.childCount > 1) {
          steps.push(`del ${at}`);
          o.view.dispatch(o.view.state.tr.delete(pos, pos + item.nodeSize));
        } else {
          const schema = o.view.state.schema;
          const fresh = item.type.create(item.attrs, schema.nodes.paragraph!.create(null, schema.text(`nw${k}`)));
          const after = r() < 0.5;
          steps.push(`ins ${after ? 'after' : 'before'} ${at}`);
          o.view.dispatch(o.view.state.tr.insert(after ? pos + item.nodeSize : pos, fresh));
        }
      }
      const out = o.crepe.getMarkdown();
      const label = `seed=${seed} round=${round} steps=${steps.join(', ')}\nIN : ${JSON.stringify(doc)}\nOUT: ${JSON.stringify(out)}`;
      expect(o.blocks.lossy(), `报告写不出\n${label}`).toBe(false);
      expect(equivalentBlock(o.parse(out), o.view.state.doc), `读回与编辑器不同\n${label}`).toBe(true);
      const remark = o.crepe.editor.ctx.get<{ parse(s: string): unknown }, 'remark'>('remark');
      type Pos = { start: { offset: number }; end: { offset: number } };
      const tree = remark.parse(out) as { children: Array<{ type: string; children?: Array<{ position: Pos }> }> };
      expect(tree.children.map((c) => c.type), label).toEqual(['list']);
      const outItems = tree.children[0]!.children!.map((c) => out.slice(c.position.start.offset, c.position.end.offset));
      const numbers = outItems.map((t) => Number(/^(\d+)/.exec(t)![1]));
      expect(numbers, `编号不连续\n${label}`).toEqual(numbers.map((_, k) => numbers[0]! + k));
      for (const [k, text] of outItems.entries()) {
        const orig = items.find((i) => new RegExp(`^\\d+\\. ${i.id}(?!\\d)`).test(text));
        if (!orig) continue; // 新插的项
        const [o0, ...oRest] = orig.text.split('\n');
        const [t0, ...tRest] = text.split('\n');
        const [ow, tw] = [width(Number(/^\d+/.exec(o0!)![0])), width(numbers[k]!)];
        expect(t0, `未改项首行变了\n${label}`).toBe(o0!.replace(/^\d+/, String(numbers[k])));
        expect(
          tRest.map((l) => (l.length >= tw ? l.slice(tw) : l)),
          `未改项续行变了(去掉内容列对齐后应逐字)\n${label}`,
        ).toEqual(oRest.map((l) => (l.length >= ow ? l.slice(ow) : l)));
      }
      await closeAll();
    }
  }, 600_000);
});

// 第一百六十五轮 A1 #1:列表 / 脚注定义后紧接整体缩进的围栏(带 meta、~~~~、`$$`、行尾空白),只编辑列表 / 脚注里的字 → 后面的块
// (连同块间空白与块前缩进)逐字不变;读回等价且不报告写不出
// `col`:宿主最后一项的内容列(块前缩进达到它的块属于该项,不在此列)
const HOSTS = [
  { doc: '- step one', text: 'step one', col: 2 },
  { doc: '1. step one\n2. step two', text: 'step two', col: 3 },
  { doc: '- [ ] step one', text: 'step one', col: 2 },
  { doc: 'Text[^1]\n\n[^1]: note one', text: 'note one', col: 4 },
];
// L = 块前缩进
const INDENTED_FENCES = [
  'L```js {1,3} title="app.js"\nLconst x = 1;\nL```',
  'L~~~~ js title=x\nLx\nL~~~~',
  'L$$\nLa =\nL  b\nL$$',
  'L```mermaid\nLgraph TD\nL  A-->B\nL```',
  'L```py\nLa\n\nLb   \nL```',
  // tab / 空格 + tab 缩进的内容行(第一百六十六轮 A1)
  'L```py\n\tx\nL\ty\n \tz\nL```',
  'L$$\n\ta\n \tb\nL$$',
  // 带 meta 且内容行 tab 缩进(第一百六十九轮 A1):无 meta 时安全网改走 remark 写出的文本恰与按列去缩进相同,
  // 按空格去缩进的回归测不出;带 meta 时 remark 写法不同,只有按列去缩进才逐字
  'L```js title="a.js"\n\tx\nL\ty\nL```',
  'L~~~~ js title=x\n\tx\n \ty\nL~~~~',
];
const TAILS = ['', '\n\nAfter para', '\n\n- other list'];

describe('列表 / 脚注定义后紧接缩进围栏,只编辑列表:未改块逐字', () => {
  it('随机宿主 × 缩进围栏 × 列表里随机打字 / 退格:列表之后的原文逐字不变', async () => {
    const rounds = Number(process.env.FUZZ_N ?? 30);
    const seed = Number(process.env.FUZZ_SEED ?? 165);
    const from = Number(process.env.FUZZ_FROM ?? 0);
    const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
    for (let round = from; round < from + rounds; round += 1) {
      const r = rng(Math.imul(seed, 100_003) + round);
      for (let w = 0; w < 8; w += 1) r();
      const host = pick(r, HOSTS);
      const lead = ' '.repeat(1 + Math.floor(r() * Math.min(3, host.col - 1)));
      const rest = `\n\n${pick(r, INDENTED_FENCES).replace(/^L/gm, lead)}${pick(r, TAILS)}\n`;
      const doc = host.doc + rest;
      const o = await open(doc);
      const steps: string[] = [];
      // 编辑动作(位置 + 退格 / 打的字),报告写不出时在只有宿主的文档上重放
      const edits: Array<readonly [number, string | null]> = [];
      // 宿主里的文字(列表最后一项 / 脚注定义的段落):每步按位置重新找,只在其中编辑
      const start = posOf(o.view, host.text);
      let hostAt = 0;
      o.view.state.doc.forEach((node, p) => {
        if (p <= start && start < p + node.nodeSize) hostAt = p;
      });
      for (let k = 1 + Math.floor(r() * 3); k > 0; k -= 1) {
        let a = -1;
        let size = 0;
        o.view.state.doc.nodeAt(hostAt)!.descendants((n, p) => {
          if (n.isTextblock) [a, size] = [hostAt + 1 + p + 1, n.content.size];
          return !n.isTextblock;
        });
        setSel(o.view, a + Math.floor(r() * (size + 1)));
        if (r() < 0.25 && o.view.state.selection.from > a) {
          steps.push(`Backspace@${o.view.state.selection.from}`);
          edits.push([o.view.state.selection.from, null]);
          key(o.view, 'Backspace');
        } else {
          const text = Array.from({ length: 1 + Math.floor(r() * 2) }, () => pick(r, CHARS)).join('');
          steps.push(`type ${JSON.stringify(text)}@${o.view.state.selection.from}`);
          edits.push([o.view.state.selection.from, text]);
          typeText(o.view, text);
        }
      }
      const out = o.crepe.getMarkdown();
      const label = `seed=${seed} round=${round} steps=${steps.join(', ')}\nIN : ${JSON.stringify(doc)}\nOUT: ${JSON.stringify(out)}`;
      const lossy = o.blocks.lossy();
      if (lossy) {
        // 打的字经输入规则成了写不出的行内内容(`ste*]p t*` → 斜体以标点开头、前面紧挨字母,README「刻意差异」已登记):
        // 只允许宿主自身的写不出 —— 同样的编辑在只有宿主的文档上也报告写不出,不是后面的缩进围栏引起的
        await closeAll();
        const alone = await open(`${host.doc}\n`);
        for (const [at, text] of edits) {
          setSel(alone.view, at);
          if (text === null) key(alone.view, 'Backspace');
          else typeText(alone.view, text);
        }
        alone.crepe.getMarkdown();
        expect(alone.blocks.lossy(), `报告写不出,而只有宿主时写得出\n${label}`).toBe(true);
      } else {
        expect(equivalentBlock(o.parse(out), o.view.state.doc), `读回与编辑器不同\n${label}`).toBe(true);
      }
      expect(out.endsWith(rest), `列表之后的未改块被改写\n${label}`).toBe(true);
      await closeAll();
    }
  }, 600_000);
});

// 第一百六十八轮 A1 #3:主模糊测试默认轮数里很难出现「带 tab 内容行的缩进围栏移到列表后」(此前要 FUZZ_FROM=400 才碰到),
// 这里确定性地遍历:宿主 × 缩进围栏 × 块前缩进,删掉夹在中间的段落让围栏紧跟宿主 → 读回等价、不报告写不出,围栏按列去掉块前缩进
// 原样写(dedentCols,与实现独立计算)。
describe('缩进围栏移到列表 / 脚注定义后(删掉夹在中间的段落)', () => {
  it('各宿主 × 各缩进围栏(含 tab / 空格 + tab 内容行)× 块前缩进 1–3:读回等价、不报告写不出,围栏按列去掉块前缩进原样写', async () => {
    let checked = 0;
    for (const host of HOSTS) {
      for (const fence of INDENTED_FENCES) {
        for (let lead = 1; lead < Math.min(4, host.col); lead += 1) {
          const body = fence.replace(/^L/gm, ' '.repeat(lead));
          const doc = `${host.doc}\n\nMIDDLE\n\n${body}\n`;
          const o = await open(doc);
          o.view.state.doc.forEach((node, pos) => {
            if (node.textContent === 'MIDDLE') o.view.dispatch(o.view.state.tr.delete(pos, pos + node.nodeSize));
          });
          const out = o.crepe.getMarkdown();
          const label = `lead=${lead}\nIN : ${JSON.stringify(doc)}\nOUT: ${JSON.stringify(out)}`;
          expect(o.blocks.lossy(), `报告写不出\n${label}`).toBe(false);
          expect(equivalentBlock(o.parse(out), o.view.state.doc), `读回与编辑器不同\n${label}`).toBe(true);
          expect(out.endsWith(`\n\n${dedentCols(body.slice(lead), lead)}\n`), `围栏没有按列去掉块前缩进原样写\n${label}`).toBe(true);
          checked += 1;
          await closeAll();
        }
      }
    }
    expect(checked).toBeGreaterThan(HOSTS.length * INDENTED_FENCES.length);
  }, 600_000);
});
