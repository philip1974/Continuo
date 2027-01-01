// BDD: terminal-url-links / 终端 URL 链接的范围(见同目录 README)
import { describe, expect, it } from 'vitest';
import { TERMINAL_URL_REGEX } from '../../panels/Terminal/terminal-url-regex';

const link = (line: string, nth = 0) => [...line.matchAll(new RegExp(TERMINAL_URL_REGEX.source, 'g'))][nth]?.[0] ?? null;

describe('终端 URL 链接范围', () => {
  it.each([
    ['详情见 https://example.com/docs/intro。', 'https://example.com/docs/intro'],
    ['参考（https://example.com/a）以及', 'https://example.com/a'],
    ['地址:https://example.com/a，然后', 'https://example.com/a'],
    ['访问 https://example.com。', 'https://example.com'],
    // 第 100 轮:协议大小写混写(VSCode 都收)
    ['see Https://example.com/a now', 'Https://example.com/a'],
    ['hTTp://example.com/b', 'hTTp://example.com/b'],
    // 三层及以上的成对括号(此前只识别出 `https://a/`)
    ['https://a/(((x)))', 'https://a/(((x)))'],
    ['https://a/[({[x]})] 之后', 'https://a/[({[x]})]'],
    ['「https://example.com/q?x=1」', 'https://example.com/q?x=1'],
    ['https://en.wikipedia.org/wiki/Python_(programming_language)', 'https://en.wikipedia.org/wiki/Python_(programming_language)'],
    ['(see https://example.com/a)', 'https://example.com/a'],
    ['https://example.com/a(b)c/d.', 'https://example.com/a(b)c/d'],
    ['open https://example.com/path, then', 'https://example.com/path'],
    ['https://example.com/中文路径', 'https://example.com/中文路径'],
    // 中间的 ! * 是 URL 字符(VSCode LinkComputer 同;此前截断,打开的是别的页面);结尾的 ; 不算
    // ' 截止(同 VSCode):引号括起的 URL 后紧跟非空白时不与后文连成一个链接
    ["x='https://a.com/a';y='https://a.com/b'", 'https://a.com/a'],
    ["['https://a.com/x','https://b.com/y']", 'https://a.com/x'],
    ["git clone 'https://github.com/a/b'&&cd b", 'https://github.com/a/b'],
    ['https://a.com/#!/x', 'https://a.com/#!/x'],
    ['https://a.com/x*y', 'https://a.com/x*y'],
    // 链接前一个字符是 * 时 * 截止(VSCode LinkComputer:linkBeginChCode === Asterisk → ForceTermination;Markdown 粗体 / 斜体)
    ['**https://a.com/x**', 'https://a.com/x'],
    ['*https://a.com/x*', 'https://a.com/x'],
    ['**https://a.com/x*y**', 'https://a.com/x'],
    // 只看本链接前一个字符:同一行前面星号包住的链接不影响后面链接里的 *
    ['**https://a.com/x**，详见https://b.com/y*z', 'https://b.com/y*z', 1],
    ['**https://a.com/x**和https://b.com/q*r', 'https://b.com/q*r', 1],
    ['*https://a.com/x，https://b.com/y*z', 'https://b.com/y*z', 1],
    // 链接里先有成对括号再出现 *:仍按链接前是 * 截止
    ['*https://a/x(b)y*', 'https://a/x(b)y'],
    ['**https://api.example.com/v1/items[0]**', 'https://api.example.com/v1/items[0]'],
    ['*https://a/{id}*', 'https://a/{id}'],
    ['*https://a/[1]x*y', 'https://a/[1]x'],
    ['(*https://a/b)https://c/d*e', 'https://c/d*e', 1],
    ["see 'https://a.com/b' here", 'https://a.com/b'],
    ['go to https://a.com/x;', 'https://a.com/x'],
    // 中间不配对的 [ 不截止(上轮把 [ 也从中间字符里去掉了,…/q=[x 只剩 …/q=)
    ['https://a.com/q=[x', 'https://a.com/q=[x'],
    ['https://a.com/x[1 y', 'https://a.com/x[1'],
    // 成对括号里再套一层(此前结尾的 ] 被截掉)
    ['https://a.com/[(x)]', 'https://a.com/[(x)]'],
    ['see (https://a.com/{a[1]}) ok', 'https://a.com/{a[1]}'],
    // 成对的 [] {} 属于 URL;结尾只排除 . , ; :(VSCode LinkComputer)。此前截掉末字符,打开的是另一个地址
    ['https://a.com/x[1]', 'https://a.com/x[1]'],
    ['https://a.com/{id}', 'https://a.com/{id}'],
    ['https://a.com/wiki/Yahoo!', 'https://a.com/wiki/Yahoo!'],
    ['http://[::1]', 'http://[::1]'],
    ['http://[::1]:8080/x', 'http://[::1]:8080/x'],
    ['https://a.com/~user', 'https://a.com/~user'],
    ['[https://a.com/x]', 'https://a.com/x'],
    ['{url: https://a.com/x}', 'https://a.com/x'],
  ] as [string, string, number?][])('%s → %s', (line, url, nth) => {
    expect(link(line, nth)).toBe(url);
  });

  it('带大量 * 的长 URL 不致二次方回扫', () => {
    const line = `https://a.com/${'x*'.repeat(20000)}`;
    const t0 = performance.now();
    expect(link(line)).toBe(line);
    expect(performance.now() - t0).toBeLessThan(200);
  });

  it('多层嵌套的不配对括号不致回溯爆炸', () => {
    const line = `https://a/${'(['.repeat(400)}x${')'.repeat(50)}`;
    const t0 = performance.now();
    link(line);
    expect(performance.now() - t0).toBeLessThan(300);
  });

  it('长串不配对括号不致回溯爆炸', () => {
    const t = performance.now();
    for (const open of ['(', '[', '{']) link(`https://a.com/${open.repeat(5000)}x`);
    expect(performance.now() - t).toBeLessThan(200);
  });
});
