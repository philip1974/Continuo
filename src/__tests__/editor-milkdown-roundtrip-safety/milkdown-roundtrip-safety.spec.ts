import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { describe, expect, it, vi } from 'vitest';
import {
  isMilkdownUnsafe,
  milkdownUnsafeReasons,
  quickMilkdownUnsafe,
  toPreviewMarkdown,
} from '../../panels/Editor/milkdown-roundtrip-safety';
import { cpuMs } from '../_helpers/cpu-time';

describe('isMilkdownUnsafe', () => {
  it('detects standard YAML frontmatter', () => {
    expect(isMilkdownUnsafe('---\nid: demo\n---\n# Title\n')).toBe(true);
  });

  it('detects BOM-prefixed frontmatter', () => {
    expect(isMilkdownUnsafe('\uFEFF---\nid: demo\n---\n# Title\n')).toBe(true);
  });

  it('detects CRLF frontmatter', () => {
    expect(isMilkdownUnsafe('---\r\nid: demo\r\n---\r\n# Title\r\n')).toBe(true);
  });

  it('detects EOF-terminated frontmatter', () => {
    expect(isMilkdownUnsafe('---\nid: demo\n---')).toBe(true);
  });

  it('detects wiki-links', () => {
    expect(isMilkdownUnsafe('See [[FLOW-orders-balance-checkout-refund]].')).toBe(
      true,
    );
  });

  it('detects hazards with character scanning instead of RegExp.test', () => {
    const testSpy = vi.spyOn(RegExp.prototype, 'test');
    try {
      expect(isMilkdownUnsafe('---\nid: demo\n---\n# Title\n')).toBe(true);
      expect(isMilkdownUnsafe('See [[note]].')).toBe(true);
      expect(testSpy).not.toHaveBeenCalled();
    } finally {
      testSpy.mockRestore();
    }
  });

  // micromark 丢掉文首 BOM,mdast 偏移相对去掉它的文本,原文块按带 BOM 的原文切 → 整体错一位,改一处就写坏文档
  // (`\uFEFF# Head\n\npara\n` 段落末打字得 `\uFEFF# Head\nparaZa\n`)。正文以 U+FEFF 开头(双 BOM 文件 / 粘贴)锁源码
  it('正文以 U+FEFF 开头:不安全', () => {
    expect(isMilkdownUnsafe('\uFEFF# Head\n\npara\n')).toBe(true);
    expect(isMilkdownUnsafe('\uFEFF# Head\r\n\r\npara\r\n')).toBe(true);
    expect(milkdownUnsafeReasons('\uFEFFpara\n')).toEqual(new Set(['bom']));
    // 只有文首算(正文中间的 U+FEFF 是普通字符)
    expect(isMilkdownUnsafe('# Head\n\npa\uFEFFra\n')).toBe(false);
  });

  it('ignores [[ inside top-level fenced code blocks', () => {
    expect(isMilkdownUnsafe('# Cargo\n\n```toml\n[[bin]]\nname = "x"\n```\n')).toBe(false);
    expect(isMilkdownUnsafe('~~~bash\nif [[ -f x ]]; then :; fi\n~~~\n')).toBe(false);
    // 文首 U+FEFF 本身锁源码(见下),这里只看代码块里的 `[[` 不算 wiki-link
    expect(milkdownUnsafeReasons('\uFEFF```toml\n[[bin]]\n```\n')).toEqual(new Set(['bom']));
    expect(isMilkdownUnsafe('Intro.\r\n\r\n````md\r\n```\r\n[[x]]\r\n````\r\n')).toBe(false);
  });

  it('still flags wiki-links outside code', () => {
    expect(isMilkdownUnsafe('```\ncode\n```\n\nSee [[Note]].\n')).toBe(true);
    expect(isMilkdownUnsafe('`code` and [[Note]]\n')).toBe(true);
    // 行内代码不剥(同段落可跨行,按行配对会把正文当代码):保守判不安全。
    expect(isMilkdownUnsafe('Use `[[ -n "$x" ]]` in bash.\n')).toBe(true);
    expect(isMilkdownUnsafe('Use `foo\nbar` and [[Note]] with `x`\n')).toBe(true);
    // 缩进闭栏 / 缩进开栏 / HTML 块 / 段落内开栏 / 单独 \r 换行:按 CommonMark [[X]] 是正文。
    expect(isMilkdownUnsafe('```\nfoo\n  ```\n[[X]]\n```\n')).toBe(true);
    expect(isMilkdownUnsafe('  ```\nfoo\n\n```\n[[X]]\n```\n')).toBe(true);
    expect(isMilkdownUnsafe('<div>\n```\n\n[[X]]\n```\n')).toBe(true);
    expect(isMilkdownUnsafe('<!--\n\n```\n-->\n[[X]]\n```\n')).toBe(true);
    expect(isMilkdownUnsafe('`a\r\r[[X]]\r`b`\n')).toBe(true);
    // 文首 BOM 被 CommonMark 丢弃:第 0 行仍是围栏(否则开闭栏错位,把正文当代码)。
    expect(isMilkdownUnsafe('\uFEFF```\n```\n[[X]]\n```\n')).toBe(true);
    // 段落后紧接的第 0 列围栏照样开栏(fuzz 对照 mdast 找到的反例)。
    expect(isMilkdownUnsafe('\rtext\r```js\r\r````\r- [[X]]\r```\t\r````\r')).toBe(true);
    expect(isMilkdownUnsafe('> quote\n```js\n    code\n\n```\n> [[X]]\n```\t\n')).toBe(true);
    // 孤立反引号不得跨段落与后面的反引号配对而把 wiki-link 藏掉。
    expect(isMilkdownUnsafe('a ` stray\n\n[[Note]]\n\nb ` c\n')).toBe(true);
    // 行首 4 空格以上不是围栏。
    expect(isMilkdownUnsafe('    ```\n[[Note]]\n')).toBe(true);
    // 误差只许偏向「不安全」:下列写法里 [[Note]] 都是正文(经 CommonMark 解析核对),不得被当代码藏掉。
    expect(isMilkdownUnsafe('- press ` key\n- link [[Note]]\n- use ` again\n')).toBe(true);
    expect(isMilkdownUnsafe('# Title `x\nsee [[Note]] and ` y\n')).toBe(true);
    expect(isMilkdownUnsafe('Use \\` then [[Real]] then ` end\n')).toBe(true);
    expect(isMilkdownUnsafe('<http://a.com/`>[[Note]] and `x`\n')).toBe(true);
    expect(isMilkdownUnsafe('| `a | [[Note]] | b` |\n')).toBe(true);
    expect(isMilkdownUnsafe('- item\n  ```\n  code\n- next [[Note]]\n')).toBe(true);
    expect(isMilkdownUnsafe('1. item\n   ```js\n   code\n    ```\n\n[[Note]]\n')).toBe(true);
    expect(isMilkdownUnsafe('````\n[[Note]]\n```\n')).toBe(true); // 未闭合:保守
  });

  // 公式不再判不安全:Latex 特性把公式解析成公式节点,未改动的公式原样写回(见 src/__tests__/markdown-math/)。
  it('does not flag math (round-tripped by the Latex feature)', () => {
    expect(isMilkdownUnsafe('Energy $x_1 + y_2 = z_{max}$ here.\n')).toBe(false);
    expect(isMilkdownUnsafe('Thin $a\\,b$ space.\n')).toBe(false);
    expect(isMilkdownUnsafe('Set $\\{x\\}$.\n')).toBe(false);
    expect(isMilkdownUnsafe('$$\n\\int_0^1 x\\,dx\n$$\n')).toBe(false);
    expect(isMilkdownUnsafe('Inline $$E = mc^2$$ display.\n')).toBe(false);
    expect(isMilkdownUnsafe('Between $5 and $10 per seat.\n')).toBe(false);
  });

  it('still flags other unsafe syntax next to math', () => {
    expect(isMilkdownUnsafe('$x_1$\n\n[ref]: https://example.com\n')).toBe(true);
    expect(isMilkdownUnsafe('$$\nx\n$$\n\n[[Note]]\n')).toBe(true);
  });

  // 引用式链接定义:Milkdown 解析时把 `[text][ref]` 内联、删掉 `[ref]: …`(schema 没有对应节点)。
  it('flags reference-style link definitions', () => {
    expect(isMilkdownUnsafe('See [the docs][ref].\n\n[ref]: https://example.com/docs "Title"\n')).toBe(true);
    expect(isMilkdownUnsafe('[Other]\n\n   [other]: <https://example.com>\n')).toBe(true);
    expect(isMilkdownUnsafe('> [a]: https://a.com\n')).toBe(true);
    expect(isMilkdownUnsafe('- [a\\]b]: https://a.com\n')).toBe(true);
    expect(isMilkdownUnsafe('```\n[ref]: x\n```\n\n[ref2]: y\n')).toBe(true);
  });

  // 此前正则只认行首 0-3 空格、单行标签:下面这些 micromark 都解析出 definition,编辑模式里改别处后定义被删、引用成断链
  it('列表续行 / 嵌套列表里缩进 4 格或 tab 的定义、跨行标签:同样不安全', () => {
    expect(isMilkdownUnsafe('- alpha\n\n\t[r]: http://x\n\nsee [t][r]\n')).toBe(true);
    expect(isMilkdownUnsafe('- a\n  - beta\n\n    [r]: http://x\n\nsee [t][r]\n')).toBe(true);
    expect(isMilkdownUnsafe('10. alpha\n\n    [r]: http://x\n\nsee [t][r]\n')).toBe(true);
    expect(isMilkdownUnsafe('[foo\nbar]: http://x\n\nsee [t][foo bar]\n')).toBe(true);
    expect(isMilkdownUnsafe('[foo\r\nbar]: http://x\r\n')).toBe(true);
  });

  it('does not flag footnotes, inline links or definitions inside code', () => {
    expect(isMilkdownUnsafe('Text[^1].\n\n[^1]: A footnote.\n')).toBe(false);
    expect(isMilkdownUnsafe('See [docs](https://example.com): ok.\n')).toBe(false);
    expect(isMilkdownUnsafe('```ini\n[section]: x\n```\n')).toBe(false);
    expect(isMilkdownUnsafe('    [x]: y\n')).toBe(false);
  });

  it('definition scans stay linear', () => {
    const ms = cpuMs(() => {
      expect(isMilkdownUnsafe('$5 '.repeat(200_000))).toBe(false);
      expect(isMilkdownUnsafe('`'.repeat(3000) + ' $5 '.repeat(50_000))).toBe(false);
      expect(isMilkdownUnsafe('[a]: '.repeat(1) + '\n' + '[x'.repeat(100_000))).toBe(true);
    });
    expect(ms).toBeLessThan(1000);
  });

  it('pathological inputs stay linear', () => {
    let line = '[[';
    for (let n = 1; n <= 1500; n += 1) line += '`'.repeat(n) + 'x';
    const fences = '\n```a'.repeat(100_000) + '\n[[X]]\n';
    const ms = cpuMs(() => {
      isMilkdownUnsafe(line + '\n');
      expect(isMilkdownUnsafe(fences)).toBe(true);
    });
    expect(ms).toBeLessThan(500);
  });

  // 不规整表格(第七十五轮审计 A1):Milkdown 编辑时把各行补齐到最宽一行,保存时未改的行整行换列。
  it('flags tables whose body rows have more or fewer cells than the header', () => {
    expect(isMilkdownUnsafe('| h1 | h2 |\n|---|---|\n| a | b |\n| c | d | e |\n')).toBe(true);
    expect(isMilkdownUnsafe('| h1 | h2 | h3 |\n|---|---|---|\n| a | b |\n| c | d | e |\n')).toBe(true);
    expect(isMilkdownUnsafe('| h1 | h2 |\n|---|---|\n| a | b |\n| c |\n')).toBe(true);
    // 行内代码里的 `|` 在 GFM 里照样拆格(最常见的来路)
    expect(isMilkdownUnsafe('a | b\n--|--\n`x|y` | z\n')).toBe(true);
    // 表格后紧接的段落行在 GFM 里是一格的表格行
    expect(isMilkdownUnsafe('| a | b |\n|---|---|\n| 1 | 2 |\ntrailing text\n')).toBe(true);
    // 引用 / 列表项里的表格、CRLF
    expect(isMilkdownUnsafe('> | a | b |\n> |---|---|\n> | 1 | 2 | 3 |\n')).toBe(true);
    expect(isMilkdownUnsafe('- | a | b |\n  |---|---|\n  | 1 |\n')).toBe(true);
    expect(isMilkdownUnsafe('| a | b |\r\n|---|---|\r\n| 1 | 2 | 3 |\r\n')).toBe(true);
  });

  it('does not flag regular tables, escaped pipes or tables inside code', () => {
    expect(isMilkdownUnsafe('| h1 | h2 |\n|:--|--:|\n| a | b |\n| c \\| d | e |\n\nnext\n')).toBe(false);
    expect(isMilkdownUnsafe('x | y\n--|--\np | q\n')).toBe(false);
    expect(isMilkdownUnsafe('```\n| a | b |\n|---|---|\n| 1 | 2 | 3 |\n```\n')).toBe(false);
    // 表头与分隔行格数不同 → 不是表格
    expect(isMilkdownUnsafe('| a | b | c |\n|---|---|\n| 1 |\n')).toBe(false);
    // `text\n---` 是 Setext 标题
    expect(isMilkdownUnsafe('Title\n---\n| a | b |\n')).toBe(false);
  });

  // 第七十六轮审计 A1:GFM 表格遇空行或另一个块级结构即结束(spec 201/202);围栏里示范的表格不是表格 —— 这些规整表格不得锁源码模式。
  it('does not flag regular tables ended by another block or shown inside fenced code', () => {
    const table = '| a | b |\n|---|---|\n| 1 | 2 |\n';
    expect(isMilkdownUnsafe('- item\n\n  | a | b |\n  |---|---|\n  | 1 | 2 |\n- next item\n')).toBe(false);
    expect(isMilkdownUnsafe('- | a | b |\n  |---|---|\n  | 1 | 2 |\n- next item\n')).toBe(false);
    for (const after of ['# Heading', '## Sub', '- item', '* item', '1. item', '> quote', '---', '***', '<br>', '<!-- note -->', '<div>x</div>', '```\ncode\n```']) {
      expect(isMilkdownUnsafe(`${table}${after}\n`), JSON.stringify(after)).toBe(false);
    }
    // 文档里有 HTML 行(stripCode 整篇不剥围栏)时,围栏里示范的不规整表格仍不是表格
    expect(isMilkdownUnsafe('<br>\n\n```md\n| a | b |\n|---|---|\n| 1 | 2 | 3 |\n```\n')).toBe(false);
    expect(isMilkdownUnsafe('<div>\nhtml\n</div>\n\n~~~\n| a |\n|---|\n| 1 | 2 |\n~~~\n')).toBe(false);
  });

  it('still flags genuinely irregular tables next to other blocks', () => {
    expect(isMilkdownUnsafe('| a | b |\n|---|---|\n| 1 | 2 | 3 |\n# Heading\n')).toBe(true);
    expect(isMilkdownUnsafe('- | a | b |\n  |---|---|\n  | 1 |\n- next item\n')).toBe(true);
    expect(isMilkdownUnsafe('<br>\n\n| a | b |\n|---|---|\n| 1 | 2 | 3 |\n')).toBe(true);
    expect(isMilkdownUnsafe('```\nx\n```\n\n| a | b |\n|---|---|\n| 1 |\n')).toBe(true);
  });

  // 只有表头的表格:Milkdown 解析时补出一行没有格的数据行,碰到这张表的编辑全被兜底拦下(打字 / Tab 都无反应)→ 锁在源码模式
  it('flags header-only tables (top level, in a quote / list, aligned)', () => {
    expect(isMilkdownUnsafe('| a | b |\n|---|---|\n\ntail\n')).toBe(true);
    expect(isMilkdownUnsafe('| a | b |\n|---|---|')).toBe(true);
    expect(isMilkdownUnsafe('> | a | b |\n> |---|---|\n\ntail\n')).toBe(true);
    expect(isMilkdownUnsafe('- | a | b |\n  |---|---|\n\ntail\n')).toBe(true);
    expect(isMilkdownUnsafe('| a |\n| :-: |\n')).toBe(true);
    // 不以 `|` 开头、有数据行的表格由预检直接判安全(不进整篇解析:长文档在编辑模式下每键都要判)
    expect(quickMilkdownUnsafe('a | b\n--|--\n1 | 2\n')).toBe(false);
    expect(quickMilkdownUnsafe('x\n\n  a | b\n  --|--\n  1 | 2\n')).toBe(false);
    // 下一行是带空格的分隔线 / 脚注定义(另起一块,表格只有表头):预检须交给整篇解析(上轮放宽后判成了安全)
    for (const doc of ['para\n\n| a | b |\n|---|---|\n[^1]: a | b\n\ntail\n', '|a\n|-\n_ _ _\n', '|a\n|-\n[^1]: a\n', '> a | b\n> --|--\n> _ _ _\n']) {
      expect(isMilkdownUnsafe(doc)).toBe(true);
      expect(quickMilkdownUnsafe(doc)).not.toBe(false);
    }
    // 有数据行 / 围栏里示范的 → 不锁
    expect(isMilkdownUnsafe('| a | b |\n|---|---|\n| 1 | 2 |\n')).toBe(false);
    expect(isMilkdownUnsafe('```\n| a | b |\n|---|---|\n```\n')).toBe(false);
  });

  it('table scans stay linear', () => {
    const ms = cpuMs(() => {
      expect(isMilkdownUnsafe('| a | b |\n|---|---|\n' + '| 1 | 2 |\n'.repeat(100_000))).toBe(false);
      expect(isMilkdownUnsafe('|-|\n'.repeat(100_000))).toBe(false);
    });
    expect(ms).toBeLessThan(1000);
  });

  // 第七十七轮审计 A1:两层容器写在同一行时表头行前缀没剥干净,漏判 → 编辑保存后表头错位。
  it('flags irregular tables whose header line opens two containers', () => {
    expect(isMilkdownUnsafe('- > | a | b |\n  > |---|---|\n  > | 1 | 2 | 3 |\n')).toBe(true);
    expect(isMilkdownUnsafe('- - | a | b |\n    |---|---|\n    | 1 | 2 | 3 |\n')).toBe(true);
    expect(isMilkdownUnsafe('1. 1. | a | b |\n      |---|---|\n      | 1 | 2 | 3 |\n')).toBe(true);
    expect(isMilkdownUnsafe('> - | a | b |\n>   |---|---|\n>   | 1 |\n')).toBe(true);
    expect(isMilkdownUnsafe('>  > | a | b |\n>  > |---|---|\n>  > | 1 | 2 | 3 |\n')).toBe(true);
    expect(isMilkdownUnsafe('- > | a | b |\n  > |---|---|\n  > | 1 | 2 |\n')).toBe(false);
    expect(isMilkdownUnsafe('1. 1. | a | b |\n      |---|---|\n      | 1 | 2 |\n')).toBe(false);
  });

  // 第七十七轮审计 A2:表格之前跨空行的块(围栏 / HTML 块 / 列表 / 缩进代码)照 GFM 认。
  it('honours blocks that span blank lines before a table', () => {
    const irregular = '| a | b |\n|---|---|\n| 1 | 2 | 3 |\n';
    // 未闭合的围栏 / HTML 块吞掉后文:不是表格
    for (const before of ['```\ncode\n\n', '~~~~\n\n~~~\n\n', '<!--\n\n', '<pre>\n\n', '<?php\n\n', '<![CDATA[\n\n', '<!DOCTYPE\n\n', ' ```\n\n', '<div>\n```\n</div>\n\n```\n\n']) {
      expect(isMilkdownUnsafe(`${before}x\n\n${irregular}`), JSON.stringify(before)).toBe(false);
    }
    // 已闭合 / 在列表项里的:表格照判
    for (const before of ['```\ncode\n\n```\n\n', '<!--\n\n-->\n\n', '1. step\n\n   ```sh\n   run\n\n   ```\n\n', '- ```\n  x\n\n  ```\n\n', '    code\n\n', '> q\n>\n> ```\n\n', '<div>\n```\n</div>\n\n']) {
      expect(isMilkdownUnsafe(`${before}x\n\n${irregular}`), JSON.stringify(before)).toBe(true);
    }
    // 空行后的空列表项 `* ` 是列表项(缩进代码块之后同样 —— 构建期补丁照 CommonMark 修正 micromark,见
    // src/__tests__/milkdown-list-integrity/);`</pre>` 开的 HTML 块(类型 7)遇空行结束,表格照判
    expect(isMilkdownUnsafe(`    code\n\n* \n</pre>\n<pre>\n\n${irregular}`)).toBe(true);
    expect(isMilkdownUnsafe(`text\n\n* \n</pre>\n<pre>\n\n${irregular}`)).toBe(true);
    expect(isMilkdownUnsafe(`    code\n\n* \n</pre>\n\n${irregular}`)).toBe(true);
  });

  // 第七十八轮审计 A:HTML 块开始 / 结束条件照 CommonMark 4.6 / micromark html-flow —— `<pre/>` 不是类型 1(是类型 7,遇空行结束);
  // `<!-->`、`<!--->` 当行闭合(结束标记可与开始标记重叠),`<?>` 同理;类型 1 的标签名后只认空格 / tab / `>` / 行尾。
  // 认错会把其后真正开着的围栏当成已闭合,把围栏里示范的表格当成表格。
  it('reads HTML block start / end conditions like micromark', () => {
    const irregular = '| a | b |\n|---|---|\n| 1 | 2 | 3 |\n';
    for (const [open, close] of [['<pre/>', '</pre>'], ['<!-->', '-->'], ['<!--->', '-->'], ['<?>', '?>'], ['<pre\f', '</pre>'], ['<style/>', '</style>']]) {
      expect(isMilkdownUnsafe(`${open}\n\n\`\`\`\n${close}\n\n${irregular}`), JSON.stringify(open)).toBe(false);
    }
    // 真的类型 1 / 未闭合的注释仍跨空行吞掉后文
    for (const open of ['<pre', '<PRE class=x>', '<script\t', '<!-- x ->', '<?x']) {
      expect(isMilkdownUnsafe(`${open}\n\n${irregular}`), JSON.stringify(open)).toBe(false);
    }
    for (const open of ['<pre></pre>', '<!-- x -->', '<?x ?>', '<![CDATA[]]>', '<!A>']) {
      expect(isMilkdownUnsafe(`${open}\n\n${irregular}`), JSON.stringify(open)).toBe(true);
    }
  });

  // 容器里的块结构照 GFM:引用里未闭合的围栏吞掉其后的表格;惰性续行 / 同级下一项不当作同一容器
  it('reads block structure inside quotes and list items like GFM', () => {
    const irregular = '| a | b |\n|---|---|\n| `x|y` | 2 |\n\n';
    expect(isMilkdownUnsafe(`> \`\`\`\n>\n> x\n>\n> ${irregular.split('\n').join('\n> ')}`)).toBe(false);
    expect(isMilkdownUnsafe(`> x\n>\n> ${irregular.split('\n').join('\n> ')}`)).toBe(true);
    expect(isMilkdownUnsafe(`- \`\`\`\n\n  x\n\n  ${irregular.split('\n').join('\n  ')}`)).toBe(false);
    expect(isMilkdownUnsafe(`- x\n\n  ${irregular.split('\n').join('\n  ')}`)).toBe(true);
  });

  // 第七十九轮审计 A 组之二:此前按「顶层段首」切段解析,手写状态机近似 micromark 的块结构屡有反例;现在候选一律整篇解析。
  it('agrees with GFM where segment splitting used to misjudge (indented code lines starting with `>`)', () => {
    // 缩进代码行里的 `>` 不是引用标记:此前把它连前导空白一起剥掉,认错段首 → 漏判 / 误判
    expect(isMilkdownUnsafe('# Build\n\n    > npm run build\n\nName | Role\n--|--\nAlice | admin | extra\n')).toBe(true);
    // 缩进代码块之后的 `2) Name | Role` 是有序列表项(CommonMark;构建期补丁修正 micromark),下一行是惰性续行、不成表格
    expect(isMilkdownUnsafe('# Build\n\n    > npm run build\n\n2) Name | Role\n--|--\nAlice | admin | extra\n')).toBe(false);
    // 同理 `0. >x` 是列表项里的引用,其中 `x` / `-|` / `||x` 是不规整表格(与没有前面缩进代码块时相同)
    expect(isMilkdownUnsafe('    >\n\n0. >x\n   >-|\n   >||x')).toBe(true);
    expect(isMilkdownUnsafe('0. >x\n   >-|\n   >||x')).toBe(true);
  });

  // 第八十轮审计 A 组之一:Milkdown 的解析器还带 remark-math(Crepe Latex 特性),`$$` 公式块改变块结构 —— 纯 GFM 下是惰性续行、
  // 没有表格,加上公式块后公式块结束、表格是顶层(不规整)表格;反过来公式块里形似表格的文字不是表格。
  it('reads `$$` math blocks like the Milkdown parser (remark-math) before judging tables', () => {
    const irregular = '| 名称 | 值 |\n|---|---|\n| a | b | c |\n| d | e |\n';
    expect(isMilkdownUnsafe(`> 质能方程:\n>\n> $$\n> E = mc^2\n> $$\n${irregular}`)).toBe(true);
    expect(isMilkdownUnsafe(`- $$\n  E = mc^2\n  $$\n${irregular}`)).toBe(true);
    expect(isMilkdownUnsafe(`> $$\n> E = mc^2\n> $$\n| 名称 | 值 |\n|---|---|\n| a | b |\n`)).toBe(false);
    expect(isMilkdownUnsafe(`$$\n${irregular}$$\n`)).toBe(false);
  });

  // 第七十九轮审计 A 组之二:无竖线的单列表格(分隔行带冒号)—— `:--` / `-:` / `:-:` 不是 Setext 下划线
  it('flags irregular single-column tables without pipes; text over plain dashes stays a Setext heading', () => {
    expect(isMilkdownUnsafe('# Users\n\nName\n:--\nAlice | admin\n')).toBe(true);
    for (const doc of ['Name\n-:\nA | b\n', 'Name\n:-:\nA | b\n', 'Name\n---:\nA | b\n', '> Name\n> :--\n> A | b\n']) {
      expect(isMilkdownUnsafe(doc), JSON.stringify(doc)).toBe(true);
    }
    expect(isMilkdownUnsafe('Name\n:--\nAlice\n')).toBe(false);
    for (const underline of ['---', '-', ' -- ', '   ---']) {
      expect(isMilkdownUnsafe(`Name\n${underline}\nA | b\n`), JSON.stringify(underline)).toBe(false);
    }
  });

  // 快判(每键都跑)线性;只有它给出候选才需要整篇解析(长文档的解析由 editor.store 延后到停止输入后,见 deferred-confirm.spec.ts)
  it('the quick pre-check stays linear and leaves only table candidates undecided', () => {
    const para = 'Paragraph with *emphasis*, `code` and [a link](https://example.com) plus | pipe.\n\n';
    const outline = '- Topic\n    - sub point\n\n'.repeat(40_000); // ≈ 1MB
    const ms = cpuMs(() => {
      expect(quickMilkdownUnsafe(`${para.repeat(12_000)}| a | b |\n|---|---|\n| \`x|y\` | 2 |\n`)).toBeNull();
      expect(quickMilkdownUnsafe(`${outline}| a | b |\n|---|---|\n| 1 | 2 |\n`)).toBe(false);
      expect(quickMilkdownUnsafe(`---\nid: x\n---\n${outline}| a | b |\n|---|---|\n| 1 |\n`)).toBe(true);
      expect(quickMilkdownUnsafe(`${outline}[[Page]]\n| a | b |\n|---|---|\n| 1 |\n`)).toBe(true);
    });
    expect(ms).toBeLessThan(500);
  });

  it('table judgment agrees with a full GFM + math parse on random line soups', () => {
    // 逐行拼的随机文档:各种缩进 / 容器前缀 × 表格行 / 围栏 / `$$` 公式块 / HTML / 列表 / 缩进代码 / 空行;FUZZ_N / FUZZ_SEED 本地加大。
    // 对照 = remark-parse + Milkdown 解析器的同一套语法插件(remark-gfm + remark-math;一致性见 milkdown-parser-syntax.spec.tsx)
    const gfm = unified().use(remarkParse).use(remarkGfm).use(remarkMath);
    const gfmOnly = unified().use(remarkParse).use(remarkGfm);
    interface Md {
      type: string;
      children?: Md[];
    }
    const irregularIn = (node: Md): boolean =>
      // 只有表头(没有数据行)同样锁
      (node.type === 'table' &&
        (node.children!.length < 2 || node.children!.some((row) => row.children!.length !== node.children![0]!.children!.length))) ||
      (node.children ?? []).some(irregularIn);
    let seed = Number(process.env.FUZZ_SEED ?? 77);
    const r = (): number => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(r() * list.length)]!;
    const PREFIX = ['', '', '', ' ', '  ', '   ', '    ', '\t', '> ', '>', '- ', '* ', '1. ', '2. ', '1) ', '- > ', '> - ', '- - ', '1. 1. ', '> > ', '>  > ', '  > ', '   - ', '-\t', '  - ', '     '];
    const LINE = ['| a | b |', '|---|---|', '| 1 | 2 |', '| 1 | 2 | 3 |', '| 1 |', 'a | b', '--|--', '`x|y` | z', '```', '```js', '~~~', '````', '``` `x`', '<!--', '-->', '<!-- c -->', '<div>', '</div>', '<pre>', '</pre>', '<?x', '?>', '<!D', '>', '', '', '', 'text', '# h', '***', '<span>', '<![CDATA[', ']]>', '* ', '-', '2. x', '    code', '<SCRIPT>', '</script>', '\\| a |', '<!-->', '<!--->', '<pre/>', '<pre', '<style/>', '<?>', '<![CDATA[]]>', '<!A>', '</pre >', '> >', '>     code', '> - x', '    > npm run build', '    >', '0. >x', '>-|', '>||x', '2) Name | Role', 'Alice | admin | extra', 'Name', ':--', '-:', ':-:', '---', '===', '- Topic', '    - sub point', '\t- sub point', '$$', '$$', '$$ x', '$$x$$', '$$$', '  $$', 'E = mc^2', '质能方程:', '_ _ _', '* * *', '[^1]: a | b', '[^1]: a'];
    const rounds = Number(process.env.FUZZ_N ?? 3000);
    let irregular = 0;
    let mathMatters = 0; // 公式块改变了结论的轮数(生成器确实覆盖到 `$$` 对块结构的影响)
    for (let round = 0; round < rounds; round += 1) {
      const lines: string[] = [];
      for (let k = 3 + Math.floor(r() * 22); k > 0; k -= 1) lines.push(r() < 0.7 ? pick(PREFIX) + pick(LINE) : pick(LINE));
      if (r() < 0.7) lines.push('', `${pick(['', '- ', '> ', '1. '])}| a | b |`, `${pick(['', '  ', '> ', '   '])}|---|---|`, `${pick(['', '  ', '> ', '   '])}${pick(['| 1 | 2 |', '| 1 | 2 | 3 |'])}`);
      let doc = `${lines.join(r() < 0.1 ? '\r\n' : '\n')}\n`;
      // 整篇放进引用块 / 列表项(偶尔漏掉前缀 = 惰性续行 / 容器结束)
      const wrap = r();
      if (wrap < 0.2) doc = doc.split('\n').map((l) => (r() < 0.95 ? pick(['> ', '>', '> > ', ' > ']) + l : l)).join('\n');
      else if (wrap < 0.3) doc = doc.split('\n').map((l, i) => (i === 0 ? pick(['- ', '1. ', '*   ', '-\t']) : r() < 0.95 ? pick(['  ', '    ', '   ', '\t']) : '') + l).join('\n');
      if (doc.startsWith('---')) continue; // frontmatter 另有判定
      const expected = irregularIn(gfm.parse(doc) as Md);
      if (expected) irregular += 1;
      if (expected !== irregularIn(gfmOnly.parse(doc) as Md)) mathMatters += 1;
      // 快判是超集(有不规整表格就必须给出候选),结论与整篇解析一致
      if (expected) expect(quickMilkdownUnsafe(doc), `round ${round}: ${JSON.stringify(doc)}`).not.toBe(false);
      expect(isMilkdownUnsafe(doc), `round ${round}: ${JSON.stringify(doc)}`).toBe(expected);
    }
    // 生成器覆盖面(比例)只在轮数够多时有统计意义:FUZZ_N 小(如 150)时不规整表格只有几个,按比例判会随种子误报(第一百三十六轮)
    if (rounds >= 1000) {
      expect(irregular).toBeGreaterThan(rounds * 0.02);
      expect(mathMatters).toBeGreaterThan(rounds * 0.002);
    }
  }, 60_000);

  it('does not flag empty or broken wiki-link delimiters', () => {
    expect(isMilkdownUnsafe('[[]]')).toBe(false);
    expect(isMilkdownUnsafe('See [[note] tail')).toBe(false);
  });

  it('does not flag non-fence frontmatter-like lines', () => {
    expect(isMilkdownUnsafe('---\nid: demo\n--- trailing\n# Title\n')).toBe(false);
  });

  it('does not flag plain prose', () => {
    expect(isMilkdownUnsafe('# Title\nplain related_adr prose\n')).toBe(false);
  });
});

describe('toPreviewMarkdown', () => {
  it('shows frontmatter as a yaml code block', () => {
    expect(toPreviewMarkdown('---\nid: demo\ntags: [a]\n---\n# Title\n')).toBe(
      '```yaml\nid: demo\ntags: [a]\n```\n\n# Title\n',
    );
  });

  it('handles BOM, CRLF and EOF-terminated frontmatter', () => {
    expect(toPreviewMarkdown('\uFEFF---\nid: demo\n---\n# Title\n')).toBe(
      '```yaml\nid: demo\n```\n\n# Title\n',
    );
    expect(toPreviewMarkdown('---\r\nid: demo\r\n---\r\n# Title\r\n')).toBe(
      '```yaml\nid: demo\n```\n\n# Title\r\n',
    );
    expect(toPreviewMarkdown('---\nid: demo\n---')).toBe(
      '```yaml\nid: demo\n```\n\n',
    );
  });

  it('uses a fence longer than any backtick run inside the frontmatter', () => {
    expect(toPreviewMarkdown('---\nnote: "```"\n---\nbody\n')).toBe(
      '````yaml\nnote: "```"\n````\n\nbody\n',
    );
  });

  it('leaves content without frontmatter untouched', () => {
    const plain = '# Title\n\nSee [[note]].\n\n---\n\ntext\n';
    expect(toPreviewMarkdown(plain)).toBe(plain);
    expect(toPreviewMarkdown('---\nid: demo\n--- trailing\n')).toBe(
      '---\nid: demo\n--- trailing\n',
    );
  });
});
