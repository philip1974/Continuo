// @vitest-environment jsdom
// 链接里只有部分文字带加粗 / 斜体(第九十四轮审计 A 组):同段别处改动后保存,链接不被拆成两个、紧贴前文时照常写出。
// 跑打过构建期补丁的 @milkdown/transformer(milkdown-patched project,补丁见 scripts/vite-milkdown-link-href.ts)。见同目录 README.md。
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { equivalentBlock } from '../../panels/Editor/milkdown-source-blocks';
import { patchSerializerMarkOrder } from '../../../scripts/vite-milkdown-link-href';
import { closeAll, open, posOf, type Opened } from './harness';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

afterEach(closeAll);

function save(o: Opened): string {
  const out = o.crepe.getMarkdown();
  expect(o.blocks.lossy(), out).toBe(false);
  expect(equivalentBlock(o.parse(out), o.view.state.doc), `读回与编辑器不同:\n${out}`).toBe(true);
  return out;
}

/** 给第一处 `word` 加斜体(同选中后 ⌘I)。 */
function italic(o: Opened, word: string): void {
  const a = posOf(o.view, word);
  o.view.dispatch(o.view.state.tr.addMark(a, a + word.length, o.view.state.schema.marks.emphasis!.create()));
}

const U = 'https://e.f';

describe('链接里部分文字带标记:同段别处加标记后保存,链接原样', () => {
  it('审计 A:`Alpha [**bold** tail](url) zed` 给 Alpha 加斜体 → 链接不拆成两个', async () => {
    const o = await open(`Alpha [**bold** tail](${U}) zed\n`);
    italic(o, 'Alpha');
    expect(save(o)).toBe(`*Alpha* [**bold** tail](${U}) zed\n`);
  });

  it('审计 B:链接紧贴前文 `see[**bold** tail](url) zed` 给 zed 加斜体 → 照常写出(不报告写不出)', async () => {
    const o = await open(`see[**bold** tail](${U}) zed\n`);
    italic(o, 'zed');
    expect(save(o)).toBe(`see[**bold** tail](${U}) *zed*\n`);
  });

  it.each([
    `[*it* tail](${U})`,
    `[~~st~~ tail](${U})`,
    `[\`co\` tail](${U})`,
    `[a **b** c](${U})`,
    `[**bo** *it*](${U})`,
    `[***bi*** *i* **b** ~~s~~ \`c\` t](${U})`,
    `[**bold** tail](${U} "T")`,
    // 相邻的另一个链接(地址不同 / 地址相同但隔着不带链接的空格)不并进来
    `[**a** x](${U})[b](https://g.h)`,
    `[**a** x](${U}) [b](${U})`,
  ])('`%s`:同段别处加斜体后原样写出(前有空格 / 紧贴前文)', async (link) => {
    for (const md of [`Alpha ${link} zed\n`, `see${link} zed\n`]) {
      const o = await open(md);
      italic(o, md.startsWith('see') ? 'zed' : 'Alpha');
      const out = save(o);
      expect(out).toContain(link);
      await closeAll();
    }
  });

  // 外层标记紧贴前文(`see*[`)在 CommonMark 里本就不是强调,只测前有空格
  it.each([`*[**bold** tail](${U})*`, `**[*it* tail](${U})**`])(
    '链接外层还有标记 `%s`:同段别处加斜体后原样写出',
    async (link) => {
      const o = await open(`Alpha ${link} zed\n`);
      italic(o, 'Alpha');
      expect(save(o)).toBe(`*Alpha* ${link} zed\n`);
    },
  );
});

describe('构建期补丁(@milkdown/transformer 新开标记的嵌套顺序)', () => {
  const ROOT = path.resolve(__dirname, '../../..');

  it('当前版本的产物命中锚点;锚点对不上直接报错', () => {
    const kit = realpathSync(path.join(ROOT, 'node_modules/@milkdown/kit'));
    const transformer = realpathSync(path.join(kit, '..', 'transformer'));
    const patched = patchSerializerMarkOrder(readFileSync(path.join(transformer, 'lib/index.js'), 'utf-8'));
    expect(patched).toContain('continuoReach');
    expect(() => patchSerializerMarkOrder('var unrelated=1;')).toThrow(/transformer/);
  });
});
