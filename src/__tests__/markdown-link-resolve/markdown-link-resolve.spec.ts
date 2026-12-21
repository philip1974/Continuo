import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  resolveLink,
  tryAppendMarkdownFileExtension,
  workspaceFolderForDocument,
} from '../../panels/Editor/link-resolve';

describe('resolveLink — external scheme', () => {
  it('http:// → external', () => {
    expect(resolveLink('http://example.com', null)).toEqual({
      kind: 'external',
      url: 'http://example.com',
    });
  });
  it('https:// → external', () => {
    expect(resolveLink('https://example.com/path?q=1', null)).toEqual({
      kind: 'external',
      url: 'https://example.com/path?q=1',
    });
  });
  it('mailto: → external', () => {
    expect(resolveLink('mailto:foo@bar.com', null)).toEqual({
      kind: 'external',
      url: 'mailto:foo@bar.com',
    });
  });

  it('scheme 判断走字符扫描,不调用 RegExp.test', () => {
    const testSpy = vi.spyOn(RegExp.prototype, 'test');

    try {
      expect(resolveLink('HTTPS://example.com', null)).toEqual({
        kind: 'external',
        url: 'HTTPS://example.com',
      });
      expect(resolveLink('custom+scheme://x', '/x.md')).toBeNull();
      expect(resolveLink('1bad://x', '/x.md')).toEqual({
        kind: 'file',
        absPath: '/1bad:/x',
      });
      expect(testSpy).not.toHaveBeenCalled();
    } finally {
      testSpy.mockRestore();
    }
  });
});

describe('resolveLink — 不安全 / 未知 scheme → null', () => {
  it('安全 S6:file: scheme → null(不再当 external,避免经 OS openExternal 打开本地文件/UNC)', () => {
    expect(resolveLink('file:///etc/hosts', null)).toBeNull();
    expect(resolveLink('file://attacker/share', null)).toBeNull();
  });
  it('javascript: → null', () => {
    expect(resolveLink('javascript:alert(1)', '/x.md')).toBeNull();
  });
  it('tel: → null', () => {
    expect(resolveLink('tel:12345', '/x.md')).toBeNull();
  });
  it('自定义 scheme → null', () => {
    expect(resolveLink('myapp://x', '/x.md')).toBeNull();
  });
});

describe('resolveLink — 锚点', () => {
  it('纯锚点 #section → 当前文档 + 片段(文档内跳转,见 markdown-anchor-links);空片段 / 无当前文档 → null', () => {
    expect(resolveLink('#heading', '/x.md')).toEqual({ kind: 'file', absPath: '/x.md', fragment: 'heading' });
    expect(resolveLink('#', '/x.md')).toBeNull();
    expect(resolveLink('#heading', null)).toBeNull();
  });
  // markdown 里带空格 / 非 ASCII 的文件名按 URL 规则写成 percent-encoding;不解码就会去打开字面名为
  // `my%20notes.md` 的文件。
  it.each([
    ['my%20notes.md', '/work/docs/my notes.md'],
    ['%E4%B8%AD%E6%96%87.md', '/work/docs/中文.md'],
  ])('percent-encoded 路径 %s → 解码后的文件路径', (href, absPath) => {
    expect(resolveLink(href, '/work/docs/index.md')).toEqual({ kind: 'file', absPath });
  });
  it('percent-encoded 路径带片段:路径解码,片段原样带上(打开后再解码比较)', () => {
    expect(resolveLink('sub/a%20b.md#%E5%AE%89%E8%A3%85', '/work/docs/index.md')).toEqual({
      kind: 'file',
      absPath: '/work/docs/sub/a b.md',
      fragment: '%E5%AE%89%E8%A3%85',
    });
  });

  it('非法的 percent 序列(如 100%.md)→ 保留原样,不抛', () => {
    expect(resolveLink('100%.md', '/work/docs/index.md')).toEqual({
      kind: 'file',
      absPath: '/work/docs/100%.md',
    });
    // 合法与非法序列混在一起:合法的照常解码(vscode-uri percentDecode 按段宽松),非法的原样
    expect(resolveLink('a%20b%.md', '/work/docs/index.md')).toEqual({ kind: 'file', absPath: '/work/docs/a b%.md' });
    expect(resolveLink('%E4%B8%AD%zz.md', '/work/docs/index.md')).toEqual({ kind: 'file', absPath: '/work/docs/中%zz.md' });
    expect(resolveLink('%E4%B8%20.md', '/work/docs/index.md')).toEqual({ kind: 'file', absPath: '/work/docs/%E4%B8 .md' });
  });

  it('file.md#section → file + 片段(打开后定位,见 markdown-anchor-links);`file.md#` 空片段 → 只打开', () => {
    expect(resolveLink('./other.md#sec', '/work/x.md')).toEqual({
      kind: 'file',
      absPath: '/work/other.md',
      fragment: 'sec',
    });
    expect(resolveLink('./other.md#', '/work/x.md')).toEqual({ kind: 'file', absPath: '/work/other.md' });
  });
});

// VSCode resolveInternalDocumentLink 按 URI 解析(URI.parse('vscode-resource:' + 链接)):`?查询串` 不属于路径,丢弃;`#` 之后的 `?` 属于片段;
// 编码的 `%3F` 解码后是文件名的一部分。
describe('resolveLink — 查询串', () => {
  it('相对 / 工作区路径的 `?查询串` 丢弃:third.md?plain=1 → third.md;带片段时片段照常', () => {
    expect(resolveLink('./third.md?plain=1', '/w/docs/doc.md')).toEqual({ kind: 'file', absPath: '/w/docs/third.md' });
    expect(resolveLink('./q.png?v=1', '/w/docs/doc.md')).toEqual({ kind: 'file', absPath: '/w/docs/q.png' });
    expect(resolveLink('/notes/a.md?x=1#sec', '/w/docs/doc.md', '/w')).toEqual({
      kind: 'file',
      absPath: '/w/notes/a.md',
      fragment: 'sec',
    });
    expect(resolveLink('my%20notes.md?a', '/w/docs/doc.md')).toEqual({ kind: 'file', absPath: '/w/docs/my notes.md' });
  });

  it('`#` 之后的 `?` 属于片段;编码的 %3F 是文件名的一部分;外链不动', () => {
    expect(resolveLink('./a.md#sec?x', '/w/doc.md')).toEqual({ kind: 'file', absPath: '/w/a.md', fragment: 'sec?x' });
    expect(resolveLink('./what%3F.md', '/w/doc.md')).toEqual({ kind: 'file', absPath: '/w/what?.md' });
    expect(resolveLink('https://x.test/a?b=1#c', '/w/doc.md')).toEqual({ kind: 'external', url: 'https://x.test/a?b=1#c' });
  });

  // 第 297 轮 A1 复审:切掉查询串后路径为空。VSCode resolveInternalDocumentLink:路径为空 → 当前文档 + 片段
  it('只有查询串 + 片段(`?q#标题`)→ 当前文档的锚点(同 `#标题`);只有查询串 / 片段为空 / 无当前文档 → 不是链接', () => {
    expect(resolveLink('?q#sec', '/w/doc.md')).toEqual({ kind: 'file', absPath: '/w/doc.md', fragment: 'sec' });
    expect(resolveLink('?q#sec', '/w/doc.md')).toEqual(resolveLink('#sec', '/w/doc.md'));
    expect(resolveLink('?q', '/w/doc.md')).toBeNull();
    expect(resolveLink('?q#', '/w/doc.md')).toBeNull();
    expect(resolveLink('?q#sec', null)).toBeNull();
  });
});

describe('resolveLink — file 路径', () => {
  it('本地路径 normalize 不通过 split 物化所有路径段', () => {
    const splitSpy = vi.spyOn(String.prototype, 'split');

    try {
      expect(resolveLink('./d/./e/../f.md', '/work/cur.md')).toEqual({
        kind: 'file',
        absPath: '/work/d/f.md',
      });
      expect(splitSpy).not.toHaveBeenCalled();
    } finally {
      splitSpy.mockRestore();
    }
  });

  it('本地路径 normalize 预分配路径段数组,不通过 segs.push 扩容', () => {
    expect(resolveLink('./d/./e/../f.md', '/work/cur.md')).toEqual({
      kind: 'file',
      absPath: '/work/d/f.md',
    });
    const source = readFileSync(
      path.join(process.cwd(), 'src/panels/Editor/link-resolve.ts'),
      'utf-8',
    );
    expect(source).not.toContain('segs.push(');
  });

  it('不给 rootFolder(文档不在工作区内的预览图片):/ 开头按磁盘绝对路径', () => {
    expect(resolveLink('/abs/x.md', '/work/cur.md')).toEqual({
      kind: 'file',
      absPath: '/abs/x.md',
    });
  });
  it('相对(./x.md)→ 当前文件目录拼接', () => {
    expect(resolveLink('./x.md', '/work/dir/cur.md')).toEqual({
      kind: 'file',
      absPath: '/work/dir/x.md',
    });
  });
  it('相对(无前缀 x.md)→ 当前文件目录拼接', () => {
    expect(resolveLink('x.md', '/work/dir/cur.md')).toEqual({
      kind: 'file',
      absPath: '/work/dir/x.md',
    });
  });
  it('相对(../sib/y.md)→ 解析 ..', () => {
    expect(resolveLink('../sib/y.md', '/work/dir/cur.md')).toEqual({
      kind: 'file',
      absPath: '/work/sib/y.md',
    });
  });
  it('多层 ../../', () => {
    expect(resolveLink('../../top.md', '/a/b/c/cur.md')).toEqual({
      kind: 'file',
      absPath: '/a/top.md',
    });
  });
  it('./ 段被去掉', () => {
    expect(resolveLink('./d/./e/f.md', '/work/cur.md')).toEqual({
      kind: 'file',
      absPath: '/work/d/e/f.md',
    });
  });
});

describe('resolveLink — 不可解析', () => {
  it('空 href → null', () => {
    expect(resolveLink('', '/x.md')).toBeNull();
  });
  it('相对路径 + currentFilePath=null → null', () => {
    expect(resolveLink('./x.md', null)).toBeNull();
  });
  it('相对路径 + currentFilePath 无目录(裸文件名)→ null', () => {
    // 比如 untitled-xxx 这种没目录的 id,无法解析相对
    expect(resolveLink('./x.md', 'untitled-abc')).toBeNull();
  });
});

describe('resolveLink — Windows 路径', () => {
  it('反斜杠相对路径从 Windows 当前文件解析(归一为全反斜杠)', () => {
    expect(resolveLink('x.md', 'C:\\work\\cur.md')).toEqual({
      kind: 'file',
      absPath: 'C:\\work\\x.md',
    });
  });

  it('Windows 盘符绝对路径(反斜杠)→ file,不被当 C: scheme 拒绝', () => {
    expect(resolveLink('C:\\work\\notes.md', '/cur.md')).toEqual({
      kind: 'file',
      absPath: 'C:\\work\\notes.md',
    });
  });

  it('Windows 盘符绝对路径(正斜杠)→ file,保留正斜杠', () => {
    expect(resolveLink('C:/work/notes.md', null)).toEqual({
      kind: 'file',
      absPath: 'C:/work/notes.md',
    });
  });

  it('UNC 绝对路径 → file,不当相对路径拼接(同 share 文档内)', () => {
    expect(resolveLink('\\\\server\\share\\f.md', '\\\\server\\share\\cur.md')).toEqual({
      kind: 'file',
      absPath: '\\\\server\\share\\f.md',
    });
  });

  it('Windows 绝对路径轻量判断不调用 RegExp.test', () => {
    const testSpy = vi.spyOn(RegExp.prototype, 'test');

    try {
      expect(resolveLink('C:\\work\\notes.md', '/cur.md')).toEqual({
        kind: 'file',
        absPath: 'C:\\work\\notes.md',
      });
      expect(resolveLink('\\\\server\\share\\f.md', '\\\\server\\share\\cur.md')).toEqual({
        kind: 'file',
        absPath: '\\\\server\\share\\f.md',
      });
      const windowsPathRegexCalls = testSpy.mock.contexts.filter(
        (context) =>
          context instanceof RegExp &&
          (context.source === '^[a-zA-Z]:[\\\\/]' || context.source === '^\\\\\\\\'),
      );
      expect(windowsPathRegexCalls).toHaveLength(0);
    } finally {
      testSpy.mockRestore();
    }
  });

  // 跨平台(复查 P2):UNC `\\server\share` 是不可越过的卷根,相对链接 `..` 不得弹出
  // host/share;旧实现 root 仅取 `\\` → `..\..` 越过 share 错解析成 `\\server\a.md`。
  it('UNC 工作区相对链接 .. 不越过 share 根', () => {
    // 从 \\server\share\dir\cur.md 解析 ..\..\a.md:dir 被弹后停在 share 根
    expect(
      resolveLink('..\\..\\a.md', '\\\\server\\share\\dir\\cur.md'),
    ).toEqual({
      kind: 'file',
      absPath: '\\\\server\\share\\a.md',
    });
  });

  it('UNC 同层相对链接正确解析', () => {
    expect(
      resolveLink('sub\\b.md', '\\\\server\\share\\dir\\cur.md'),
    ).toEqual({
      kind: 'file',
      absPath: '\\\\server\\share\\dir\\sub\\b.md',
    });
  });

  it('UNC 根解析走字符扫描,不调用 RegExp.exec', () => {
    const execSpy = vi.spyOn(RegExp.prototype, 'exec');

    try {
      expect(
        resolveLink('..\\..\\a.md', '\\\\server\\share\\dir\\cur.md'),
      ).toEqual({
        kind: 'file',
        absPath: '\\\\server\\share\\a.md',
      });
      expect(execSpy).not.toHaveBeenCalled();
    } finally {
      execSpy.mockRestore();
    }
  });

  it('Windows 风格相对路径 ..\\ 正确折叠', () => {
    expect(resolveLink('..\\sib\\y.md', 'C:\\work\\dir\\cur.md')).toEqual({
      kind: 'file',
      absPath: 'C:\\work\\sib\\y.md',
    });
  });
});

// 边界(E179):href 来自(可能恶意/损坏)文件内容,非经 IPC schema。超长链接点击会 normalize/split
// O(n) 或经 openExternal IPC structured-clone 放大 → 编辑器卡顿。href 加长度上限,超限直接 null。
describe('resolveLink — href 长度上限 (E179)', () => {
  it('超长外链(> 2048)→ null(不进 openExternal IPC)', () => {
    const url = 'https://example.com/' + 'a'.repeat(2100);
    expect(url.length).toBeGreaterThan(2048);
    expect(resolveLink(url, null)).toBeNull();
  });

  it('外链恰好 ≤2048 → 仍 external(回归)', () => {
    const url = 'https://e.com/' + 'a'.repeat(2000);
    expect(url.length).toBeLessThanOrEqual(2048);
    expect(resolveLink(url, null)).toEqual({ kind: 'external', url });
  });

  it('超长文件链接(> 8192)→ null(不进 normalize)', () => {
    const p = '/abs/' + 'd/'.repeat(5000) + 'f.md'; // > 8192
    expect(p.length).toBeGreaterThan(8192);
    expect(resolveLink(p, null)).toBeNull();
  });

  it('文件链接 ≤8192 → 仍 file(回归)', () => {
    const p = '/abs/' + 'x'.repeat(1000) + '.md';
    expect(p.length).toBeLessThanOrEqual(8192);
    expect(resolveLink(p, null)).toMatchObject({ kind: 'file' });
  });
});

// 安全(仅 Windows):markdown 里直接书写的 UNC 链接(`\\attacker@SSL\share\a.md`)点开后经
// coApi.fs.readFile → 主进程 lstat/open,Windows 会向攻击者主机发起 SMB/WebDAV 并自动 NTLMv2
// 认证 → 凭据哈希泄露。规则:解析结果是 UNC 时,只有当前文档本身位于**同一 server+share** 才放行
// (UNC 工作区内的链接照常可用);否则返回 null 不打开。设备命名空间 `\\?\` / `\\.\` 一律拒。
describe('resolveLink — 安全:拒绝跨主机 UNC 链接(NTLM 凭据泄露)', () => {
  it('本地文档中的 UNC 链接 → null', () => {
    expect(resolveLink('\\\\attacker.example@SSL\\share\\a.md', 'C:\\work\\cur.md')).toBeNull();
    expect(resolveLink('\\\\attacker\\share\\a.md', '/home/u/cur.md')).toBeNull();
  });

  it('无当前文档时的 UNC 链接 → null', () => {
    expect(resolveLink('\\\\attacker\\share\\a.md', null)).toBeNull();
  });

  it('percent 编码的 UNC 链接 → null', () => {
    expect(resolveLink('%5C%5Cattacker%5Cshare%5Ca.md', 'C:\\work\\cur.md')).toBeNull();
  });

  it('只有 server 无 share 的残缺 UNC → null', () => {
    expect(resolveLink('\\\\attacker', 'C:\\work\\cur.md')).toBeNull();
    expect(resolveLink('\\\\attacker\\', '\\\\attacker\\share\\cur.md')).toBeNull();
  });

  it('UNC 文档中指向其他 server 或 share 的链接 → null', () => {
    const cur = '\\\\server\\share\\dir\\cur.md';
    expect(resolveLink('\\\\attacker\\share\\a.md', cur)).toBeNull();
    expect(resolveLink('\\\\server\\other\\a.md', cur)).toBeNull();
  });

  it('UNC 文档中同 server+share 的链接放行(大小写不敏感)', () => {
    const cur = '\\\\server\\share\\dir\\cur.md';
    expect(resolveLink('\\\\SERVER\\Share\\a.md', cur)).toEqual({
      kind: 'file',
      absPath: '\\\\SERVER\\Share\\a.md',
    });
    expect(resolveLink('./a.md', cur)).toEqual({
      kind: 'file',
      absPath: '\\\\server\\share\\dir\\a.md',
    });
  });

  it('设备命名空间 \\\\?\\ / \\\\.\\ 链接 → null(含从设备路径文档出发的相对链接越根)', () => {
    expect(resolveLink('\\\\?\\UNC\\attacker\\share\\a.md', 'C:\\work\\cur.md')).toBeNull();
    expect(resolveLink('\\\\.\\pipe\\x', 'C:\\work\\cur.md')).toBeNull();
    expect(
      resolveLink('..\\..\\..\\..\\attacker\\s\\a.md', '\\\\?\\UNC\\server\\share\\dir\\cur.md'),
    ).toBeNull();
    expect(
      resolveLink('\\\\?\\UNC\\attacker\\s\\a.md', '\\\\?\\UNC\\server\\share\\cur.md'),
    ).toBeNull();
  });

  it('`//host/share` 与 `/\\host` 不产出 UNC(折叠为根下路径)', () => {
    for (const href of ['//attacker/share/a.md', '/\\attacker\\share\\a.md']) {
      const r = resolveLink(href, 'C:\\work\\cur.md');
      expect(r?.kind).toBe('file');
      const p = r?.kind === 'file' ? r.absPath : '';
      expect(/^[\\/]{2}/.test(p)).toBe(false);
    }
  });

  it('file: scheme 指向远程主机 → null', () => {
    expect(resolveLink('file://attacker/share/a.md', 'C:\\work\\cur.md')).toBeNull();
    expect(resolveLink('file:\\\\attacker\\share\\a.md', 'C:\\work\\cur.md')).toBeNull();
  });
});

// VSCode resolveInternalDocumentLink:`/path` = 文档所属工作区文件夹 + path(getWorkspaceFolder:最长包含的文件夹,
// 文档不在工作区内 → 第一个文件夹,没有工作区 → 不是链接)。
describe('resolveLink — / 开头相对工作区文件夹', () => {
  it('/notes/a.md → 工作区文件夹 + notes/a.md;`..` 不越过文件夹前缀之外的规则同普通路径', () => {
    expect(resolveLink('/notes/a.md', '/vault/daily/today.md', '/vault')).toEqual({
      kind: 'file',
      absPath: '/vault/notes/a.md',
    });
    expect(resolveLink('/notes/a.md#标题', '/vault/x.md', '/vault/')).toEqual({
      kind: 'file',
      absPath: '/vault/notes/a.md',
      fragment: '标题',
    });
  });
  it('%20 解码与 <带空格>(尖括号由解析器剥掉后传入)照常', () => {
    expect(resolveLink('/my%20notes/a%20b.md', '/vault/x.md', '/vault')).toEqual({
      kind: 'file',
      absPath: '/vault/my notes/a b.md',
    });
    expect(resolveLink('/my notes/a b.md', '/vault/x.md', '/vault')).toEqual({
      kind: 'file',
      absPath: '/vault/my notes/a b.md',
    });
  });
  it('没有工作区文件夹(rootFolder = null)→ null', () => {
    expect(resolveLink('/notes/a.md', '/vault/x.md', null)).toBeNull();
  });
  it('Windows 工作区:拼成反斜杠路径;盘符 / UNC 链接不受 rootFolder 影响', () => {
    expect(resolveLink('/notes/a.md', 'C:\\vault\\x.md', 'C:\\vault')).toEqual({
      kind: 'file',
      absPath: 'C:\\vault\\notes\\a.md',
    });
    expect(resolveLink('D:\\other\\b.md', 'C:\\vault\\x.md', 'C:\\vault')).toEqual({
      kind: 'file',
      absPath: 'D:\\other\\b.md',
    });
    expect(resolveLink('\\\\srv\\share\\c.md', '\\\\srv\\share\\x.md', '\\\\srv\\share')).toEqual({
      kind: 'file',
      absPath: '\\\\srv\\share\\c.md',
    });
  });
  it('相对链接不受 rootFolder 影响', () => {
    expect(resolveLink('notes/a.md', '/vault/daily/x.md', '/vault')).toEqual({
      kind: 'file',
      absPath: '/vault/daily/notes/a.md',
    });
  });
});

describe('workspaceFolderForDocument(VSCode getWorkspaceFolder)', () => {
  it('多根:取包含文档的最长文件夹', () => {
    expect(workspaceFolderForDocument('/a/b/c/x.md', ['/a', '/a/b', '/z'])).toBe('/a/b');
    expect(workspaceFolderForDocument('/z/x.md', ['/a', '/a/b', '/z'])).toBe('/z');
  });
  it('文档在工作区外 / 无文档 → 第一个文件夹;路径边界(/ab 不在 /a 内)', () => {
    expect(workspaceFolderForDocument('/elsewhere/x.md', ['/a', '/z'])).toBe('/a');
    expect(workspaceFolderForDocument('/ab/x.md', ['/z', '/a'])).toBe('/z');
    expect(workspaceFolderForDocument(null, ['/a'])).toBe('/a');
  });
  it('没有工作区文件夹 → null', () => {
    expect(workspaceFolderForDocument('/a/x.md', [])).toBeNull();
  });
});

// VSCode tryAppendMarkdownFileExtension:扩展名为空或不是常见被链接文件(图片)→ 补 `.md`;本身是 Markdown 扩展名 → 不补。
describe('tryAppendMarkdownFileExtension', () => {
  it.each([
    ['/v/notes/note-001', '/v/notes/note-001.md'],
    ['/v/notes/v1.2', '/v/notes/v1.2.md'],
    ['/v/notes/a.txt', '/v/notes/a.txt.md'],
    ['/v/.hidden', '/v/.hidden.md'],
    ['C:\\v\\note', 'C:\\v\\note.md'],
  ])('%s → %s', (p, want) => {
    expect(tryAppendMarkdownFileExtension(p)).toBe(want);
  });
  it.each(['/v/a.md', '/v/a.MD', '/v/a.markdown', '/v/a.mdown', '/v/a.png', '/v/a.JPEG', '/v/a.tiff'])('%s → null', (p) => {
    expect(tryAppendMarkdownFileExtension(p)).toBeNull();
  });
});
