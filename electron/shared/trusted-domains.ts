// 外链受信域名(对齐 VSCode 链接保护:src/vs/platform/url/common/trustedDomains.ts isURLDomainTrusted、
// src/vs/workbench/contrib/url/browser/trustedDomains.ts configureOpenerTrustedDomainsHandler)。main 的外链出口在打开
// http(s) 链接前用它判断是否要先确认;renderer 设置页用同一份规则显示 / 校验。纯函数,两侧共用。
// BDD: src/__tests__/external-link-trusted-domains/

/**
 * 默认受信(不可删除,VSCode product.json linkProtectionTrustedDomains 的对应物):只有本应用自己的仓库主页
 * (帮助菜单的文档 / 发行说明 / 报告问题都在其下)。VSCode 默认信任微软 / GitHub 的一组域名,那是它自己的产品域名;
 * Continuo 的产品域名就是这个仓库,其余由用户按需添加。localhost / 127.0.0.1 / [::1] 始终受信(同 VSCode)。
 */
export const DEFAULT_TRUSTED_DOMAINS: readonly string[] = Object.freeze(['https://github.com/philip1974/Continuo']);

/** 「信任所有域(禁用链接保护)」。 */
export const TRUST_ALL_DOMAINS = '*';

/** 用户受信域名条目上限与单条长度上限(持久化与 IPC 校验共用)。 */
export const TRUSTED_DOMAINS_MAX = 500;
export const TRUSTED_DOMAIN_MAX_LEN = 256;

const LOCALHOST_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function parseHttpUrl(url: string): URL | null {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
  } catch {
    return null;
  }
}

/** 是否为 http(s) 链接(只有这两种 scheme 走受信域名确认;mailto 等由 scheme 白名单单独把关,同 VSCode)。 */
export function isHttpUrl(url: string): boolean {
  return parseHttpUrl(url) !== null;
}

/** 规范化主机名(小写 + punycode),失败 → null。模式里的 `*.` 前缀由调用方先剥掉。 */
function canonicalHost(host: string): string | null {
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return null;
  }
}

/**
 * 路径统一成 URL 解析后的编码形式(VSCode encodeURLPathForMatching:模式与链接两边同一种编码):链接的 pathname 已是百分号编码,
 * 用户手写的模式 `/文档`、`/my docs` 按原文比较永远对不上。百分号转义统一大写十六进制。
 */
function encodedPath(path: string): string {
  let encoded = path;
  try {
    // 拼在固定主机之后解析,不当相对 URL:`//attacker/...` 当相对 URL 会被解释成主机,吞掉第一段
    encoded = new URL(`http://h${path.startsWith('/') ? path : `/${path}`}`).pathname;
  } catch {
    // 解析不了按原文
  }
  return encoded.replace(/%[0-9a-f]{2}/gi, (m) => m.toUpperCase());
}

/** github.com 的路径不区分大小写(VSCode normalizeURLForTrust 同)。 */
function comparablePath(host: string, path: string): string {
  return host === 'github.com' ? path.toLowerCase() : path;
}

/** 完整域名写法(`example.com.`)与 `example.com` 是同一主机:比较 / 取末两级前去掉末尾的点。 */
function hostWithoutTrailingDot(hostname: string): string {
  return hostname.endsWith('.') ? hostname.slice(0, -1) : hostname;
}

function matchesPattern(u: URL, pattern: string): boolean {
  if (hasEmptyAuthority(pattern.trim())) return false;
  const m = /^(?:([a-z][a-z0-9+.-]*):\/\/)?([^/?#]+)(\/[^?#]*)?$/i.exec(pattern.trim());
  if (!m) return false;
  const [, scheme, authority, rawPath] = m;
  // 主机经 new URL 规范化:用户信息 `x@` 会被丢掉、`\` 当路径分隔符截断主机(`https://github.com@*.com` → 信任所有 .com)。
  // 这类模式不匹配任何链接(VSCode 按整个 authority 比较,同样不匹配)
  if (/[@\\]/.test(authority!)) return false;
  // 没写 scheme 的模式同时匹配 http 与 https(VSCode testUrlMatchesGlob)
  if (scheme !== undefined && `${scheme.toLowerCase()}:` !== u.protocol) return false;
  let host = authority!;
  let port: string | null = null;
  const colon = host.lastIndexOf(':');
  if (colon > host.lastIndexOf(']')) {
    port = host.slice(colon + 1);
    host = host.slice(0, colon);
  }
  // 端口:模式写 `:*` = 任意端口;写了具体端口须相同;没写 = 默认端口
  if (port === '*') {
    // 任意端口
  } else if ((port ?? '') !== u.port) {
    const defaultPort = u.protocol === 'https:' ? '443' : '80';
    if (!(port === defaultPort && u.port === '')) return false;
  }
  const wildcard = host.startsWith('*.');
  // 通配模式不去末尾的点:旧版 trustChoicesFor 给出过 `*.com.`,归一成 `com` 会让它信任所有 .com 链接(扩权),原样比较时它不再匹配
  // 任何主机;精确主机模式(`https://docs.example.com.`)去点,与链接主机同口径 —— 否则选了「信任此源」也每次都确认
  const canonical = canonicalHost(wildcard ? host.slice(2) : host) ?? '';
  const base = wildcard ? canonical : hostWithoutTrailingDot(canonical);
  if (base === '') return false;
  const hostname = hostWithoutTrailingDot(u.hostname);
  // `*.example.com` 匹配 example.com 本身及其任意层子域名(VSCode:「Either match no subdomains or match and remove a subdomain」)
  // 其余位置的 `*` 通配(VSCode urlGlob):只在主机名内匹配(不越过主机去匹配路径)
  const hostOk = base.includes('*')
    ? globMatch(hostname, base) || (wildcard && globMatch(hostname, `*.${base}`))
    : wildcard
      ? hostname === base || hostname.endsWith(`.${base}`)
      : hostname === base;
  if (!hostOk) return false;
  const path = (rawPath ?? '').replace(/\/+$/, '');
  if (path === '') return true;
  // 路径前缀按段匹配(/a 匹配 /a 与 /a/b,不匹配 /ab);u.pathname 已由 URL 解析消去 `.` / `..` 段
  // 两边都按链接的实际主机决定是否忽略大小写(此前模式按去掉 `*.` 的 base:`*.github.com/Foo` 被转小写,而
  // gist.github.com 的链接路径不转,带大写的路径永远匹配不到)
  const want = comparablePath(hostname, encodedPath(path));
  const have = comparablePath(hostname, encodedPath(u.pathname.replace(/\/+$/, '')));
  // 路径里的 `*` 通配(VSCode urlGlob):只在路径内匹配;模式之后还可以有更深的段
  if (want.includes('*')) return globMatch(have, want) || globMatch(have, `${want}/*`);
  return have === want || have.startsWith(`${want}/`);
}

/**
 * 通配匹配(`*` = 任意字符串,其余按字面,整串):贪心双指针,回溯到上一个 `*`,最坏 O(文本长 × 模式长)。不转正则 —— 多个 `*`
 * 转成的 `.*.*…` 在长链接上会指数级回溯。
 */
function globMatch(text: string, glob: string): boolean {
  let t = 0;
  let g = 0;
  let star = -1;
  let mark = 0;
  while (t < text.length) {
    if (g < glob.length && glob[g] === '*') {
      star = g++;
      mark = t;
    } else if (g < glob.length && glob[g] === text[t]) {
      t++;
      g++;
    } else if (star >= 0) {
      g = star + 1;
      t = ++mark;
    } else return false;
  }
  while (g < glob.length && glob[g] === '*') g++;
  return g === glob.length;
}

/**
 * http(s) 链接是否受信(打开前无需确认)。含用户信息(`user@host`)的链接一律不受信:`https://github.com@evil.example`
 * 之类显示名与真实主机不一致(VSCode isURLSafeForTrust)。`*` = 信任所有。非 http(s) / 解析失败 → false。
 */
export function isUrlTrusted(url: string, patterns: readonly string[]): boolean {
  const u = parseHttpUrl(url);
  if (!u) return false;
  if (patterns.includes(TRUST_ALL_DOMAINS)) return true;
  if (u.username !== '' || u.password !== '') return false;
  if (LOCALHOST_HOSTS.has(u.hostname) || u.hostname.endsWith('.localhost')) return true;
  return patterns.some((p) => matchesPattern(u, p));
}

export interface TrustChoice {
  /** 要加入受信列表的模式。 */
  readonly pattern: string;
  /** 文案用:显示给用户的对象(源 / 域名)。 */
  readonly label: string;
  readonly kind: 'origin' | 'subdomains' | 'all-ports' | 'all';
}

/**
 * 「配置受信任的域」可选项(VSCode configureOpenerTrustedDomainsHandler):信任 <scheme://host[:port]>;
 * 域名 → 信任 <末两级域名[:port]> 及其所有子域(`*.example.com`,非默认端口带端口 `*.example.com:8443`);IPv4 带端口 → 该地址的所有端口;最后是信任所有域。
 */
export function trustChoicesFor(url: string): TrustChoice[] {
  const u = parseHttpUrl(url);
  if (!u) return [];
  const host = hostWithoutTrailingDot(u.hostname);
  // 主机只有点(`http://./`):去点后为空,`http://` 会被当成无 scheme、主机名为 http 的模式 → 不给任何选项
  if (host === '') return [];
  // 去掉一个点后仍以点结尾(`docs.example.com..`)、或主机名里有字面 `*`(URL 规范允许):照常生成的模式要么匹配不上这条链接自己
  //(点了信任没反应、留下死规则)、要么被当通配(`https://*.com` = 所有 .com;`*.com.` = 所有 `x.com..`)→ 只给「信任所有域」
  if (host.endsWith('.') || host.includes('*')) return [{ pattern: TRUST_ALL_DOMAINS, label: TRUST_ALL_DOMAINS, kind: 'all' }];
  const origin = `${u.protocol}//${u.port === '' ? host : `${host}:${u.port}`}`;
  const out: TrustChoice[] = [{ pattern: origin, label: origin, kind: 'origin' }];
  const isIPv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(u.hostname);
  if (isIPv4) {
    if (u.port !== '') out.push({ pattern: `${u.protocol}//${u.hostname}:*`, label: u.hostname, kind: 'all-ports' });
  } else if (!u.hostname.startsWith('[')) {
    // 按 authority(含非默认端口)取末两级,同 VSCode:`https://a.example.com:8443` → `*.example.com:8443`(无端口的模式只匹配默认端口)
    // 末尾的点(`docs.example.com.`)先去掉:否则取到 `com.`,给出「信任 *.com.」= 所有 `xxx.com.` 链接都不再确认
    const twoLabels = hostWithoutTrailingDot(u.hostname).split('.').slice(-2).join('.');
    const end = u.port === '' ? twoLabels : `${twoLabels}:${u.port}`;
    out.push({ pattern: `*.${end}`, label: end, kind: 'subdomains' });
  }
  out.push({ pattern: TRUST_ALL_DOMAINS, label: TRUST_ALL_DOMAINS, kind: 'all' });
  return out;
}

/** 校验 / 规整用户受信列表:去空白、去空串与重复、限长限量(超出的丢弃)。 */
/**
 * `http:` / `http://` / `https:///x` 这类主机为空的模式:不写 scheme 的解析会把 `http:` 当主机名(信任主机名为 http 的所有链接)。
 * 旧版对 `http://./` 选「信任此源」存下过这种值;匹配与归一都丢弃。
 */
function hasEmptyAuthority(pattern: string): boolean {
  // 主机为空:任意 scheme 的 `scheme://` 后没有主机(`ftp://`、`file:///x`),或 http / https 后面不是 `//`(`http:`、`http:/x`)。
  // VSCode 解析成主机为空,什么都不匹配;不写 scheme 的分支会把 `ftp:` / `http:` 当主机名。`example.com:`、`localhost:*`
  // 是主机写法(没有 `//`、不是 http / https),不在此列
  return /^(?:[a-z][a-z0-9+.-]*:\/\/(?![^/?#])|https?:(?!\/\/))/i.test(pattern);
}

/** 能存进列表的模式(已 trim):非空、不超长、有主机(normalizeTrustedDomains 丢弃其余)。 */
export function isStorableTrustedDomain(s: string): boolean {
  return s !== '' && s.length <= TRUSTED_DOMAIN_MAX_LEN && !hasEmptyAuthority(s);
}

export function normalizeTrustedDomains(list: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const s = item.trim();
    if (!isStorableTrustedDomain(s) || out.includes(s)) continue;
    out.push(s);
    if (out.length >= TRUSTED_DOMAINS_MAX) break;
  }
  return out;
}
