import { describe, expect, it, vi } from 'vitest';
import {
  isMilkdownUnsafe,
  toPreviewMarkdown,
} from '../../panels/Editor/milkdown-roundtrip-safety';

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

  it('ignores [[ inside top-level fenced code blocks', () => {
    expect(isMilkdownUnsafe('# Cargo\n\n```toml\n[[bin]]\nname = "x"\n```\n')).toBe(false);
    expect(isMilkdownUnsafe('~~~bash\nif [[ -f x ]]; then :; fi\n~~~\n')).toBe(false);
    expect(isMilkdownUnsafe('\uFEFF```toml\n[[bin]]\n```\n')).toBe(false);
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

  it('does not flag footnotes, inline links or definitions inside code', () => {
    expect(isMilkdownUnsafe('Text[^1].\n\n[^1]: A footnote.\n')).toBe(false);
    expect(isMilkdownUnsafe('See [docs](https://example.com): ok.\n')).toBe(false);
    expect(isMilkdownUnsafe('```ini\n[section]: x\n```\n')).toBe(false);
    expect(isMilkdownUnsafe('    [x]: y\n')).toBe(false);
  });

  it('definition scans stay linear', () => {
    const t0 = performance.now();
    expect(isMilkdownUnsafe('$5 '.repeat(200_000))).toBe(false);
    expect(isMilkdownUnsafe('`'.repeat(3000) + ' $5 '.repeat(50_000))).toBe(false);
    expect(isMilkdownUnsafe('[a]: '.repeat(1) + '\n' + '[x'.repeat(100_000))).toBe(true);
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it('pathological inputs stay linear', () => {
    let line = '[[';
    for (let n = 1; n <= 1500; n += 1) line += '`'.repeat(n) + 'x';
    const fences = '\n```a'.repeat(100_000) + '\n[[X]]\n';
    const t0 = performance.now();
    isMilkdownUnsafe(line + '\n');
    expect(isMilkdownUnsafe(fences)).toBe(true);
    expect(performance.now() - t0).toBeLessThan(500);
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

  it('table scans stay linear', () => {
    const t0 = performance.now();
    expect(isMilkdownUnsafe('| a | b |\n|---|---|\n' + '| 1 | 2 |\n'.repeat(100_000))).toBe(false);
    expect(isMilkdownUnsafe('|-|\n'.repeat(100_000))).toBe(false);
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  // 快判命中才解析,且只解析到候选表格结束处:在候选之后打字(长文档里最常见)不重复解析全文。
  it('confirming a table candidate only parses up to it, once per prefix', () => {
    const head = '| a | b |\n|---|---|\n| 1 | 2 |\n- item\n\n';
    const tail = 'Paragraph with *emphasis*, `code` and [a link](https://example.com).\n\n'.repeat(1500);
    expect(isMilkdownUnsafe(head + tail)).toBe(false); // 预热解析器
    const t0 = performance.now();
    for (let n = 0; n < 200; n += 1) expect(isMilkdownUnsafe(head + tail + 'x'.repeat(n))).toBe(false);
    expect(performance.now() - t0).toBeLessThan(500);
  });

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
