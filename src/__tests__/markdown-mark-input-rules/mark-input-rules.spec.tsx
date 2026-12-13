// @vitest-environment jsdom
// 真实 Crepe(jsdom):行内标记的输入规则只在打出的文字按 CommonMark / GFM 定界规则确实构成该标记时才转换(第 280 轮 B 组)。
// 见同目录 README.md。
import type { Node as PmNode } from '@milkdown/kit/prose/model';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeAll, key, open, posOf, setSel, typeText, type Opened } from '../editor-milkdown-structure-writeback/harness';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

afterEach(closeAll);

/** 在 `para` 段尾逐字输入。 */
async function typeAtEnd(text: string): Promise<Opened> {
  const o = await open('para\n');
  setSel(o.view, posOf(o.view, 'para', true));
  typeText(o.view, text);
  return o;
}

function marksIn(doc: PmNode): string[] {
  const out: string[] = [];
  doc.descendants((node) => {
    if (node.isText) for (const m of node.marks) out.push(`${m.type.name}:${node.text}`);
  });
  return out;
}

describe('不构成强调 / 删除线 / 行内代码的输入不转换,字符原样保存(第 280 轮 B 组)', () => {
  it.each([
    ' cp ~/a ~/b; match *.ts and *.js; 2 * 3 = 6 and 4 * 5',
    ' takes ~5 min to ~10 min',
    ' a ** b ** c',
    ' **foo__',
    ' __foo**',
    ' snake_case_name',
    ' ~~~a~~~',
    ' ``a`',
    // micromark 让紧跟 `~` / `_` 的 `*` 能开强调,而它们写出时转义(`\~`),读回开不了 → 按原文定界规则不转换(写出带转义)
    ' b*~*',
    ' 中*_a*',
  ])('`%s`', async (typed) => {
    const o = await typeAtEnd(typed);
    expect(marksIn(o.view.state.doc), o.view.state.doc.toString()).toEqual([]);
    expect(o.view.state.doc.textContent).toBe(`para${typed}`);
    const md = o.crepe.getMarkdown();
    const back = o.parse(md);
    expect(marksIn(back), md).toEqual([]);
    expect(back.textContent, md).toBe(`para${typed}`);
    // 只有 `b*~*` / `中*_a*` 两例写出时带转义(读回仍是同样的文字),其余逐字
    if (![' b*~*', ' 中*_a*'].includes(typed)) expect(md).toBe(`para${typed}\n`);
  });
});

describe('光标后已有文字:收定界符按真实后继字符判定(第 281 轮 A1)', () => {
  /** `foo bar` 里光标放在 `bar` 前逐字输入。 */
  async function typeBeforeBar(typed: string): Promise<Opened> {
    const o = await open('foo bar\n');
    setSel(o.view, posOf(o.view, 'bar'));
    typeText(o.view, typed);
    return o;
  }

  // `_` 后紧跟字母不是 right-flanking 之外还 left-flanking(不能收);`.*` 后紧跟字母不是 right-flanking
  it.each(['_a_', '*a.*', '**a.**'])('`%s` 插在 `bar` 前不转换,序列化即打出的文字', async (typed) => {
    const o = await typeBeforeBar(typed);
    expect(marksIn(o.view.state.doc), o.view.state.doc.toString()).toEqual([]);
    expect(o.crepe.getMarkdown()).toBe(`foo ${typed}bar\n`);
  });

  it.each([
    ['*a*', 'emphasis:a', 'foo *a*bar\n'],
    ['**a**', 'strong:a', 'foo **a**bar\n'],
    ['~a~', 'strike_through:a', null],
  ])('`%s` 插在 `bar` 前照常转换并能写出', async (typed, mark, md) => {
    const o = await typeBeforeBar(typed);
    expect(marksIn(o.view.state.doc), o.view.state.doc.toString()).toEqual([mark]);
    const out = o.crepe.getMarkdown();
    if (md !== null) expect(out).toBe(md);
    expect(marksIn(o.parse(out)), out).toEqual([mark]);
  });

  // 光标后是带格式的文字(第 282 轮 A1):写出时收定界符后紧跟的是加粗 / 链接 / 行内代码 / 删除线的开定界符(标点),照常转换
  it.each([
    ['foo **bar**\n', '_a_', 'strong:bar'],
    ['foo [bar](u)\n', '_a_', 'link:bar'],
    ['foo `bar`\n', '_a_', 'inlineCode:bar'],
    ['foo ~~bar~~\n', '_a_', 'strike_through:bar'],
    ['foo [bar](u)\n', '*a.*', 'link:bar'],
  ])('`%s` 里在 `bar` 前打 `%s` 照常转换,读回一致', async (doc, typed, host) => {
    const o = await open(doc);
    setSel(o.view, posOf(o.view, 'bar'));
    typeText(o.view, typed);
    const em = `emphasis:${typed.slice(1, -1)}`;
    expect(marksIn(o.view.state.doc), o.view.state.doc.toString()).toEqual([em, host]);
    const out = o.crepe.getMarkdown();
    const back = o.parse(out);
    expect([back.textContent, marksIn(back)], out).toEqual([o.view.state.doc.textContent, [em, host]]);
  });

  it('定界符串连在一起按整串判定:`foo **bar**` 在 `bar` 前打 `*a.*`(写出 `*a.***bar**`,`***` 后紧跟字母收不了)不转换', async () => {
    const o = await open('foo **bar**\n');
    setSel(o.view, posOf(o.view, 'bar'));
    typeText(o.view, '*a.*');
    expect(marksIn(o.view.state.doc), o.view.state.doc.toString()).toEqual(['strong:bar']);
    const back = o.parse(o.crepe.getMarkdown());
    expect([back.textContent, marksIn(back)]).toEqual(['foo *a.*bar', ['strong:bar']]);
  });
});

describe('构成标记的输入照常转换', () => {
  it.each([
    [' *a*', 'emphasis:a', 'para *a*\n'],
    [' _a_', 'emphasis:a', 'para _a_\n'],
    [' **a**', 'strong:a', 'para **a**\n'],
    [' __a__', 'strong:a', 'para __a__\n'],
    [' ~~a~~', 'strike_through:a', 'para ~~a~~\n'],
    [' ~a~', 'strike_through:a', null],
    [' `a`', 'inlineCode:a', 'para `a`\n'],
    [' 2 * 3 and *b*', 'emphasis:b', null],
  ])('`%s`', async (typed, mark, md) => {
    const o = await typeAtEnd(typed);
    expect(marksIn(o.view.state.doc), o.view.state.doc.toString()).toEqual([mark]);
    if (md !== null) expect(o.crepe.getMarkdown()).toBe(md);
  });

  it('段首 `*a*`、中文 `中*文*字` 里的 `*文*`', async () => {
    const o = await open('\n');
    typeText(o.view, '*a* 中*文*字');
    expect(marksIn(o.view.state.doc)).toEqual(['emphasis:a', 'emphasis:文']);
  });

  it('`***a***` → 斜体 + 加粗;`*a *b* c*` 外层不转换(同种标记不嵌套,会丢里层定界符)', async () => {
    const o = await typeAtEnd(' ***a*** *x *b* c*');
    expect(marksIn(o.view.state.doc).sort()).toEqual(['emphasis:a', 'emphasis:b', 'strong:a']);
    const md = o.crepe.getMarkdown();
    expect(marksIn(o.parse(md)).sort(), md).toEqual(['emphasis:a', 'emphasis:b', 'strong:a']);
    expect(o.parse(md).textContent, md).toBe('para a *x b c*');
  });

  it.each([
    // 开定界符在斜体里、收定界符在外:原文里斜体的 `*` 先配对,这对 `~` 开不成
    [' *x~y* z~', ['emphasis:x~y']],
    // 行内代码盖住已有删除线:原文里是代码的字面内容
    [' `~a~`', ['strike_through:a']],
  ])('定界符跨过已有标记 / 行内代码盖住已有标记不转换:`%s`', async (typed, marks) => {
    const o = await typeAtEnd(typed);
    expect(marksIn(o.view.state.doc), o.view.state.doc.toString()).toEqual(marks);
    const md = o.crepe.getMarkdown();
    expect(marksIn(o.parse(md)), md).toEqual(marks);
  });

  // 随机输入:每次转换都得是读回时同样的标记 —— 保存再打开,文字与标记都不变(FUZZ_SEED / FUZZ_N 加大)
  it('模糊测试:随机键入 `*` `_` `~` `` ` `` 与字母 / 空格 / 标点 → 序列化读回的文字与标记与编辑器一致', async () => {
    let seed = Number(process.env.FUZZ_SEED ?? 280);
    const rand = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const alphabet = ['*', '*', '_', '~', '~', '`', 'a', 'b', '中', ' ', ' ', '/', '.'];
    const rounds = Number(process.env.FUZZ_N ?? 40);
    for (let i = 0; i < rounds; i++) {
      // 转换后紧接一个空格:输入规则在收尾时判定,之后紧贴的字母可能让收尾定界符不再 right-flanking(所有输入规则共有,不在此测)
      const o = await typeAtEnd(' ');
      let typed = ' ';
      for (let n = 4 + rand(14); n > 0; n--) {
        const marks = marksIn(o.view.state.doc).length;
        const ch = alphabet[rand(alphabet.length)]!;
        typeText(o.view, ch);
        typed += ch;
        if (marksIn(o.view.state.doc).length !== marks) {
          typeText(o.view, ' ');
          typed += ' ';
        }
      }
      typeText(o.view, 'z'); // 段尾空白写出时去掉,与本规则无关
      typed += 'z';
      const md = o.crepe.getMarkdown();
      const back = o.parse(md);
      expect([back.textContent, marksIn(back)], `${JSON.stringify(typed)} → ${JSON.stringify(md)}`).toEqual([
        o.view.state.doc.textContent,
        marksIn(o.view.state.doc),
      ]);
      await closeAll();
    }
  }, 600_000);

  // 光标后已有文字(第 281 轮 A1):在随机后缀前随机键入,第一次转换即停 —— 收定界符紧贴后缀,序列化读回须与编辑器一致
  it('模糊测试:在已有文字前随机键入 → 第一次转换时收定界符紧贴后文,序列化读回的文字与标记与编辑器一致', async () => {
    let seed = Number(process.env.FUZZ_SEED ?? 281);
    const rand = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const alphabet = ['*', '*', '_', '~', '~', '`', 'a', 'b', '中', ' ', ' ', '/', '.'];
    // 带格式的后缀(第 282 轮 A1):写出时收定界符后紧跟加粗 / 链接 / 行内代码 / 删除线 / 斜体的开定界符
    //(不用 `_q_`:前面紧贴字母时宿主自身的 `_` 斜体就写不出,与输入规则无关)
    const suffixes = ['bar', '中文', '.x', ',y', ' z', '*q', '_q', '~q', '`q', '/q', '**bar**', '[bar](u)', '`bar`', '~~bar~~', '*q*'];
    const rounds = Number(process.env.FUZZ_N ?? 40);
    for (let i = 0; i < rounds; i++) {
      const suffix = suffixes[rand(suffixes.length)]!;
      const o = await open(`para ${suffix}\n`);
      setSel(o.view, posOf(o.view, 'para ', true));
      // 比较带文字的标记列表:转换出的斜体紧贴后缀的斜体时两者并成一段,标记个数不变
      const initial = JSON.stringify(marksIn(o.view.state.doc));
      let typed = '';
      for (let n = 4 + rand(14); n > 0; n--) {
        const ch = alphabet[rand(alphabet.length)]!;
        typeText(o.view, ch);
        typed += ch;
        if (JSON.stringify(marksIn(o.view.state.doc)) !== initial) break;
      }
      const md = o.crepe.getMarkdown();
      const back = o.parse(md);
      expect([back.textContent, marksIn(back)], `${JSON.stringify(typed)} + ${suffix} → ${JSON.stringify(md)}`).toEqual([
        o.view.state.doc.textContent,
        marksIn(o.view.state.doc),
      ]);
      await closeAll();
    }
  }, 600_000);

  it('转换后紧接着退格 → 撤销输入规则,回到打出的文字', async () => {
    const o = await typeAtEnd(' **a**');
    key(o.view, 'Backspace');
    expect(marksIn(o.view.state.doc)).toEqual([]);
    expect(o.view.state.doc.textContent).toBe('para **a**');
  });
});
