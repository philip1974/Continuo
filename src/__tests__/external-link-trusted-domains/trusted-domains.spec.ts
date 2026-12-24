// BDD: external-link-trusted-domains / 受信域名匹配规则(main 判定与设置页共用的纯函数,对齐 VSCode isURLDomainTrusted)
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({}));
import {
  DEFAULT_TRUSTED_DOMAINS,
  TRUSTED_DOMAINS_MAX,
  isHttpUrl,
  isUrlTrusted,
  normalizeTrustedDomains,
  trustChoicesFor,
} from '../../../electron/shared/trusted-domains';
import { HELP_LINKS } from '../../../electron/main/help-links';

describe('isUrlTrusted', () => {
  it('精确源:scheme 与主机都要相同;不做隐式子域匹配', () => {
    const list = ['https://example.com'];
    expect(isUrlTrusted('https://example.com', list)).toBe(true);
    expect(isUrlTrusted('https://example.com/a/b?q=1#x', list)).toBe(true);
    expect(isUrlTrusted('http://example.com', list)).toBe(false);
    expect(isUrlTrusted('https://www.example.com', list)).toBe(false);
    expect(isUrlTrusted('https://example.com.evil.test', list)).toBe(false);
  });

  it('*.example.com 匹配 example.com 本身及任意层子域;不写 scheme 时 http / https 都匹配', () => {
    const list = ['*.example.com'];
    for (const u of ['https://example.com', 'http://a.example.com', 'https://a.b.example.com/x']) {
      expect(isUrlTrusted(u, list), u).toBe(true);
    }
    expect(isUrlTrusted('https://badexample.com', list)).toBe(false);
    expect(isUrlTrusted('https://example.com.evil.test', list)).toBe(false);
    expect(isUrlTrusted('http://a.example.com', ['https://*.example.com'])).toBe(false);
  });

  it('通配子域 + 带大写的路径:按链接的实际主机定大小写口径(边界审计第 106 轮)', () => {
    expect(isUrlTrusted('https://gist.github.com/Foo/bar', ['*.github.com/Foo'])).toBe(true);
    expect(isUrlTrusted('https://gist.github.com/foo/bar', ['*.github.com/Foo'])).toBe(false);
    expect(isUrlTrusted('https://github.com/foo/bar', ['*.github.com/Foo'])).toBe(true);
  });

  it('路径前缀按段匹配;github.com 路径不区分大小写', () => {
    const list = ['https://github.com/philip1974/Continuo'];
    expect(isUrlTrusted('https://github.com/philip1974/Continuo/issues', list)).toBe(true);
    expect(isUrlTrusted('https://github.com/PHILIP1974/continuo', list)).toBe(true);
    expect(isUrlTrusted('https://github.com/philip1974/Continuo-evil', list)).toBe(false);
    expect(isUrlTrusted('https://github.com/philip1974/Continuo/../../evil/repo', list)).toBe(false);
    expect(isUrlTrusted('https://github.com/other/repo', list)).toBe(false);
    expect(isUrlTrusted('https://example.com/A', ['https://example.com/a'])).toBe(false);
  });

  // 模式里任意位置的 `*`(VSCode urlGlob testUrlMatchesGlob):此前只认主机开头的 `*.`,其余 `*` 当普通字符,模式存下了却从不匹配,
  // 每次都弹确认。主机里的 `*` 只在主机名内匹配、路径里的只在路径内匹配(不像 VSCode 整串匹配那样让 `*` 越过主机边界)
  it('路径 / 主机中间的 `*` 通配;不越过主机与路径的边界', () => {
    expect(isUrlTrusted('https://github.com/microsoft/vscode', ['https://github.com/microsoft/*'])).toBe(true);
    expect(isUrlTrusted('https://github.com/microsoft/vscode/issues', ['github.com/microsoft/*'])).toBe(true);
    expect(isUrlTrusted('https://github.com/other/vscode', ['https://github.com/microsoft/*'])).toBe(false);
    expect(isUrlTrusted('https://github.com/a/x/b', ['https://github.com/a/*/b'])).toBe(true);
    expect(isUrlTrusted('https://foo-dev.example.com/', ['https://*-dev.example.com'])).toBe(true);
    expect(isUrlTrusted('https://foo-dev.example.com.evil.net/', ['https://*-dev.example.com'])).toBe(false);
    expect(isUrlTrusted('https://evil.com/x-dev.example.com', ['https://*-dev.example.com'])).toBe(false);
    expect(isUrlTrusted('https://a.example.com/x', ['https://*.example.com/*'])).toBe(true);
    expect(isUrlTrusted('https://a.example.org/x', ['https://*.example.com/*'])).toBe(false);
  });

  // 模式的主机此前经 new URL 解析,用户信息 `x@` 被悄悄丢掉:`https://github.com@*.com` 成了信任所有 .com(扩权)。
  // 反斜杠同理被当成路径分隔符截掉主机后半段。这类模式不匹配任何链接(VSCode 按整个 authority 比较,同样不会匹配)
  it('模式里带用户信息 / 反斜杠的主机不匹配(不因解析丢掉一部分而扩权)', () => {
    expect(isUrlTrusted('https://evil.com/', ['https://github.com@*.com'])).toBe(false);
    expect(isUrlTrusted('https://evil.com/', ['https://user@*'])).toBe(false);
    expect(isUrlTrusted('https://evil.com/', ['user:pw@evil.com'])).toBe(false);
    expect(isUrlTrusted('https://evil.com/', ['https://evil.com\\github.com'])).toBe(false);
  });

  it('很多个 `*` 的模式匹配长链接不卡(不转正则回溯)', () => {
    const pattern = `https://example.com/${'a*'.repeat(120)}b`;
    const t = performance.now();
    expect(isUrlTrusted(`https://example.com/${'a'.repeat(1500)}`, [pattern])).toBe(false);
    expect(performance.now() - t).toBeLessThan(200);
  });

  it('端口:不写 = 默认端口;:* = 任意端口', () => {
    expect(isUrlTrusted('https://example.com:8443', ['https://example.com'])).toBe(false);
    expect(isUrlTrusted('https://example.com:443', ['https://example.com'])).toBe(true);
    expect(isUrlTrusted('https://example.com:8443', ['https://example.com:*'])).toBe(true);
    expect(isUrlTrusted('http://10.0.0.1:8080', ['http://10.0.0.1:8080'])).toBe(true);
  });

  it('localhost / 127.0.0.1 / [::1] 始终受信;带用户信息的链接一律不受信', () => {
    expect(isUrlTrusted('http://localhost:3000', [])).toBe(true);
    expect(isUrlTrusted('http://127.0.0.1:5173/x', [])).toBe(true);
    expect(isUrlTrusted('http://[::1]:8080', [])).toBe(true);
    expect(isUrlTrusted('https://github.com@evil.test/philip1974/Continuo', DEFAULT_TRUSTED_DOMAINS)).toBe(false);
    expect(isUrlTrusted('https://user@example.com', ['https://example.com'])).toBe(false);
  });

  it('主机名按 punycode 比较:同形字域名不会被当成受信的 ASCII 域名', () => {
    expect(isUrlTrusted('https://exаmple.com', ['https://example.com'])).toBe(false); // а = U+0430
    expect(isUrlTrusted('https://EXAMPLE.com', ['https://example.com'])).toBe(true);
  });

  it('* 信任所有;非 http(s) 永远不算受信(那些由 scheme 白名单单独把关)', () => {
    expect(isUrlTrusted('https://anything.test', ['*'])).toBe(true);
    expect(isUrlTrusted('mailto:a@b.c', ['*'])).toBe(false);
    expect(isHttpUrl('mailto:a@b.c')).toBe(false);
    expect(isHttpUrl('HTTPS://x.test')).toBe(true);
  });

  it('默认受信 = 本应用仓库主页(帮助菜单的链接都在其下)', () => {
    for (const link of Object.values(HELP_LINKS)) expect(isUrlTrusted(link, DEFAULT_TRUSTED_DOMAINS), link).toBe(true);
    expect(isUrlTrusted('https://github.com/someone/else', DEFAULT_TRUSTED_DOMAINS)).toBe(false);
  });
});

describe('trustChoicesFor(「配置受信任的域」的选项)', () => {
  it('域名:信任源 / 信任末两级域名及所有子域 / 信任所有', () => {
    expect(trustChoicesFor('https://docs.example.com/a?b')).toEqual([
      { pattern: 'https://docs.example.com', label: 'https://docs.example.com', kind: 'origin' },
      { pattern: '*.example.com', label: 'example.com', kind: 'subdomains' },
      { pattern: '*', label: '*', kind: 'all' },
    ]);
  });

  // VSCode configureOpenerTrustedDomainsHandler 按 authority(含端口)取末两级:`*.example.com:8443`。此前丢端口 → 模式只匹配默认端口,
  // 选了「信任 … 及其所有子域」链接仍打不开、下次还问。
  it('非默认端口:子域模式与标签带端口;选它后这条链接受信', () => {
    expect(trustChoicesFor('https://docs.example.com:8443/a')[1]).toEqual({
      pattern: '*.example.com:8443',
      label: 'example.com:8443',
      kind: 'subdomains',
    });
    for (const url of ['https://docs.example.com:8443/a', 'http://example.com:8080/', 'https://a.b.example.org:9443/x?y']) {
      const sub = trustChoicesFor(url).find((c) => c.kind === 'subdomains')!;
      expect(isUrlTrusted(url, [sub.pattern])).toBe(true);
    }
    // 默认端口照旧不带端口
    expect(trustChoicesFor('https://docs.example.com:443/a')[1]!.pattern).toBe('*.example.com');
  });

  it('完整域名写法(末尾带点):子域选项仍是末两级域名,选它后这条链接受信', () => {
    const url = 'https://docs.example.com./x';
    const sub = trustChoicesFor(url).find((c) => c.kind === 'subdomains')!;
    expect(sub).toEqual({ pattern: '*.example.com', label: 'example.com', kind: 'subdomains' });
    expect(isUrlTrusted(url, [sub.pattern])).toBe(true);
    expect(trustChoicesFor('https://docs.example.com.:8443/x')[1]!.pattern).toBe('*.example.com:8443');
    expect(isUrlTrusted('https://attacker.com./x', ['*.example.com'])).toBe(false);
    // 旧版生成并已保存的 `*.com.` 不因主机名归一而扩权成信任所有 .com
    expect(isUrlTrusted('https://evil.com/', ['*.com.'])).toBe(false);
    expect(isUrlTrusted('https://evil.com./', ['*.com.'])).toBe(false);
    // 精确主机模式(含旧版「信任此源」存下的带点写法)与去掉末尾点的链接主机同口径
    expect(isUrlTrusted('https://docs.example.com./x', ['https://docs.example.com.'])).toBe(true);
    expect(isUrlTrusted('https://docs.example.com/x', ['https://docs.example.com.'])).toBe(true);
    expect(trustChoicesFor('https://docs.example.com.:8443/x')[0]!.pattern).toBe('https://docs.example.com:8443');
    expect(trustChoicesFor('http://./')).toEqual([]);
    // 旧版存下的主机为空的模式不匹配任何链接,读入时丢弃
    expect(isUrlTrusted('http://http/x', ['http://'])).toBe(false);
    expect(isUrlTrusted('https://https/x', ['https:///'])).toBe(false);
    expect(isUrlTrusted('http://http/x', ['http:'])).toBe(false);
    expect(isUrlTrusted('http://http/x', ['http:/'])).toBe(false);
    expect(isUrlTrusted('http://http/x', ['http:/x'])).toBe(false);
    expect(isUrlTrusted('http://http/example.com', ['http:/example.com'])).toBe(false);
    // 其它 scheme 的空主机写法同样不把 scheme 当主机名
    for (const p of ['ftp://', 'ws://', 'file:///', 'ftp:///x']) {
      expect(normalizeTrustedDomains([p]), p).toEqual([]);
      expect(isUrlTrusted(`http://${p.slice(0, p.indexOf(':'))}/x`, [p]), p).toBe(false);
    }
    expect(isUrlTrusted('https://example.com/', ['https://example.com'])).toBe(true);
    // 主机写法不误丢
    expect(normalizeTrustedDomains(['example.com:', 'localhost:*'])).toEqual(['example.com:', 'localhost:*']);
    expect(normalizeTrustedDomains(['http://', 'https://', 'http:', 'https:/', 'https://ok.example', 'localhost:8080'])).toEqual([
      'https://ok.example',
      'localhost:8080',
    ]);
    expect(isUrlTrusted('http://localhost:8080/x', ['localhost:8080'])).toBe(true);
    expect(isUrlTrusted('https://docs.example.com./x', [trustChoicesFor('https://docs.example.com./x')[0]!.pattern])).toBe(true);
  });

  it('IPv4 带端口:信任源 / 该地址所有端口 / 信任所有', () => {
    expect(trustChoicesFor('http://10.0.0.1:8080/x').map((c) => c.pattern)).toEqual([
      'http://10.0.0.1:8080',
      'http://10.0.0.1:*',
      '*',
    ]);
  });
});

describe('normalizeTrustedDomains', () => {
  it('去空白 / 空串 / 重复 / 非字符串 / 超长,限量', () => {
    expect(normalizeTrustedDomains([' a.test ', '', 'a.test', 3, 'x'.repeat(300), 'b.test'])).toEqual(['a.test', 'b.test']);
    expect(normalizeTrustedDomains(Array.from({ length: 600 }, (_, i) => `d${i}.test`))).toHaveLength(TRUSTED_DOMAINS_MAX);
  });
});
