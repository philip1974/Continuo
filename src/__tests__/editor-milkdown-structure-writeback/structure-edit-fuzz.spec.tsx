// @vitest-environment jsdom
// 编辑序列模糊测试(第九十一轮审计 B 组的守护):随机文档 × 随机结构编辑序列(回车 / 退格 / Tab / 移块 / 剪切粘贴 / 粘贴 Markdown /
// 撤销重做……),保存后断言:读回与编辑器文档等价(或报告了写不出 —— 绝不静默写出结构 / 文字变了的 Markdown)、未触及的顶层块
// 逐字节不变、重新打开再保存不变(幂等)。见同目录 README.md。
// FUZZ_SEED / FUZZ_N / FUZZ_FROM:本地加大轮数找问题(每轮独立随机数 = 种子 + 轮次,失败信息里的 round 可单独重放)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { redo, undo } from '@milkdown/kit/prose/history';
import type { Node as PmNode } from '@milkdown/kit/prose/model';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { isMilkdownUnsafe } from '../../panels/Editor/milkdown-roundtrip-safety';
import { equivalentBlock, flowKids, sameBlock } from '../../panels/Editor/milkdown-source-blocks';
import { closeAll, cut, key, open, paste, typeText } from './harness';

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
  '- item\n\n  ```js\n  x = 1\n  ```\n- next',
  '> quote line\n> more',
  '> outer\n> > inner',
  '> - ql\n> - ql2',
  '| h1 | h2 |\n|---|---|\n| a | b |\n| c | d |',
  '| L | C | R |\n|:--|:-:|--:|\n| 1 | 2 | 3 |',
  '```py\nprint(1)\n```',
  '~~~\ntilde\n~~~',
  '    indented code',
  'Math $x^2$ inline',
  '$$\na = b\n$$',
  'Bare https://exam$ple.com/path. link and `$x` code',
  'Strike ~~del~~ and <https://a.b>',
];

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

const isList = (n: PmNode | undefined): boolean => n?.type.name === 'bullet_list' || n?.type.name === 'ordered_list';

describe('编辑序列模糊测试', () => {
  it('随机文档 × 随机结构编辑序列:读回等价或报告写不出、未触及的块逐字节不变、再保存不变', async () => {
    const rounds = Number(process.env.FUZZ_N ?? 40);
    const seed = Number(process.env.FUZZ_SEED ?? 91);
    const from = Number(process.env.FUZZ_FROM ?? 0);
    let checked = 0;
    for (let round = from; round < from + rounds; round += 1) {
      const r = rng(Math.imul(seed, 100_003) + round);
      const n = 2 + Math.floor(r() * 5);
      const doc = Array.from({ length: n }, () => BLOCKS[Math.floor(r() * BLOCKS.length)]!).join('\n\n') + '\n';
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
          expect(out.includes(slice), `未触及的块被改写:${JSON.stringify(slice)}\n${label}`).toBe(true);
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
      let good = doc; // 最近一次写出(写得出)的内容;挂载 / 外部同步时 = 该内容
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
});
