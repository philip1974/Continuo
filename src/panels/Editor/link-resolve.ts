// Markdown 链接解析(resolveLink)。
//
// 给定 link 的 href + 当前文件绝对路径,判定:
//   - external:已知安全 protocol(http/https/mailto),走系统默认 app
//   - file:相对 / 绝对路径(**无 scheme**),在 IDE 内 editor 打开(`?查询串` 丢弃);带 `#片段` 时 fragment = 片段(未解码),
//     打开后定位到对应标题 / 行(见 markdown-fragment);纯锚点 `#片段` = 当前文档 + 片段。
//     `/` 开头 = 相对工作区文件夹(VSCode resolveInternalDocumentLink,见 resolveLink 的 rootFolder);Windows 盘符 / UNC 照旧是绝对路径
//   - null:空片段 `#` / 未知或不安全 scheme(含 file:)/ 无 base 解相对 / `/` 开头但没有工作区文件夹
// 省略扩展名(`notes/note-001` → `.md`)的回退要看磁盘,见 tryAppendMarkdownFileExtension + markdown-link-follow。
//
// 见 issue #25。安全:javascript: / tel: / 自定义 scheme 一律 null,防恶意
// markdown 通过 [text](javascript:...) 在主进程触发任意 protocol handler。
//
// 安全 S6(安全审计):**file: scheme 不再当 external**(否则会经 OS openExternal
// 打开本地文件/UNC,markdown 来源可能不受信)。本地文件仍走无 scheme 的相对/绝对
// 路径 → kind:'file' 在 IDE 内打开。与 shell.service 白名单同步移除 file:。

import {
  MAX_EXTERNAL_URL_LEN,
  startsWithAllowedExternalScheme,
} from '../../../electron/shared/url-limits';
import { FS_PATH_MAX } from '../../../electron/shared/fs-limits';
import {
  backslashIsSeparator,
  isAbsolutePath,
  isAsciiAlphaCode,
  isPathSeparatorCode,
  isUncPath,
  isSameOrInsidePath,
  isWindowsDriveAbsolute,
  lastSeparatorIndex,
  pathEquals,
} from '@/lib/path-cross';

export type LinkTarget =
  | { kind: 'file'; absPath: string; fragment?: string }
  | { kind: 'external'; url: string };

// 边界(E179):href 长度上限。Markdown 链接 href 来自(可能恶意/损坏的)文件内容,非经 IPC schema。
// 无上限时点击超长链接会:file 分支跑 normalize(indexOf/slice/split O(n) + 数组分配);external 分支
// 把超长 URL 经 openExternal IPC structured-clone 后才被主进程 schema 拒 → renderer 卡顿/放大。
// 早返一个宽松硬上限(取两分支较大者 = 文件路径上限),外链分支再按 openExternal 上限细判。
const MAX_FILE_LINK_LEN = FS_PATH_MAX; // 文件链接路径上限
// 外链上限用共享 MAX_EXTERNAL_URL_LEN(E190 收口:与 windowOpenHandler / shell.openExternal 单一来源)。
const MAX_EXTERNAL_LINK_LEN = MAX_EXTERNAL_URL_LEN;

// Windows 绝对路径:盘符 `C:\`/`C:/` 或 UNC `\\server`。必须在 ANY_SCHEME 之前甄别,
// 否则 `C:\foo.md` 会被 ANY_SCHEME 当成 `C:` scheme 拒绝(跨平台审计 P1)。
function isAsciiSchemeCharCode(code: number): boolean {
  return (
    isAsciiAlphaCode(code) ||
    (code >= 48 && code <= 57) ||
    code === 43 ||
    code === 45 ||
    code === 46
  );
}

function hasAnyScheme(href: string): boolean {
  if (!isAsciiAlphaCode(href.charCodeAt(0))) return false;
  for (let i = 1; i < href.length; i += 1) {
    const code = href.charCodeAt(i);
    if (code === 58) return true;
    if (!isAsciiSchemeCharCode(code)) return false;
  }
  return false;
}


function readUncRoot(
  p: string,
): { root: string; restStart: number } | null {
  let i = 2;
  const serverStart = i;
  while (i < p.length && !isPathSeparatorCode(p.charCodeAt(i))) i += 1;
  if (i === serverStart || i >= p.length) return null;

  while (i < p.length && isPathSeparatorCode(p.charCodeAt(i))) i += 1;
  const shareStart = i;
  while (i < p.length && !isPathSeparatorCode(p.charCodeAt(i))) i += 1;
  if (i === shareStart) return null;

  const rootEnd = i;
  while (i < p.length && isPathSeparatorCode(p.charCodeAt(i))) i += 1;
  return { root: `${p.slice(0, rootEnd)}\\`, restStart: i };
}

/**
 * UNC 卷键:`\\server\share` 统一成小写 + 反斜杠,供同卷比较。非 UNC / 残缺 UNC(无 share)/
 * 设备命名空间(`\\?\`、`\\.\`,其后的 `UNC\host\share` 不构成不可越过的根)→ null。
 */
function uncShareKey(p: string): string | null {
  if (!isUncPath(p)) return null;
  const uncRoot = readUncRoot(p);
  if (uncRoot === null) return null;
  const server = p.charCodeAt(2);
  if ((server === 63 || server === 46) && isPathSeparatorCode(p.charCodeAt(3))) return null;
  return uncRoot.root.replaceAll('/', '\\').toLowerCase();
}

/** 取 currentFilePath 所在目录(`/` 或 `\\` 作分隔符);裸文件名返 null. */
function dirnameOf(p: string): string | null {
  const idx = lastSeparatorIndex(p);
  if (idx < 0) return null;
  return p.slice(0, idx);
}

/** 提示里显示的 scheme 上限(scheme 来自文件内容)。 */
const BLOCKED_SCHEME_MAX = 32;

/**
 * 链接因 scheme 不安全 / 未知而不打开时(resolveLink → null 的那一类)返回小写 scheme(不含冒号,超长截断),供「出于安全原因未打开」
 * 提示;其它情况(可打开、空链接、相对路径解析失败等)→ null。Windows 盘符 / UNC 绝对路径不是 scheme。
 */
export function blockedLinkScheme(href: string): string | null {
  if (!href || href.length > MAX_FILE_LINK_LEN || isAbsolutePath(href) || !hasAnyScheme(href)) return null;
  if (startsWithAllowedExternalScheme(href)) return null;
  const scheme = href.slice(0, href.indexOf(':')).toLowerCase();
  return scheme.length > BLOCKED_SCHEME_MAX ? `${scheme.slice(0, BLOCKED_SCHEME_MAX)}…` : scheme;
}

/** 白名单 scheme(http / https / mailto)但超过外链长度上限、因此不打开的链接(resolveLink → null 的另一类,给「链接过长」提示)。 */
export function isOverlongExternalLink(href: string): boolean {
  return href.length > MAX_EXTERNAL_LINK_LEN && !isAbsolutePath(href) && hasAnyScheme(href) && startsWithAllowedExternalScheme(href);
}

/**
 * 跨平台 normalize:去 `.` 段、弹 `..` 段。同时支持 `/` 与 `\` 分隔符,并保留路径根:
 *   - POSIX `/...`、Windows 盘符 `C:\`/`C:/`、UNC `\\server`。
 * join 时沿用根的分隔符(Windows 根 → `\`,POSIX/正斜杠盘符 → `/`),避免混合分隔符
 * 路径(跨平台审计 P2:`..\foo.md` 不折叠 / 混合分隔符)。
 */
function normalize(p: string, backslashSep: boolean): string {
  let root = '';
  let rest = p;
  if (isUncPath(p)) {
    // UNC:`\\server\share` 是**不可越过的根**(host+share 构成卷根,`..` 不得弹出)。
    // 跨平台审计 P2:旧实现 root 仅取 `\\`,把 server/share 当可弹 segs → 相对
    // 链接 `..\..\a.md` 从 `\\server\share\dir\cur.md` 错解析成 `\\server\a.md`,应停在
    // `\\server\share\a.md`(与 drive/POSIX 的 root 不可弹一致)。
    const uncRoot = readUncRoot(p);
    if (uncRoot !== null) {
      root = uncRoot.root; // 统一带反斜杠尾(同 drive root "C:\")
      rest = p.slice(uncRoot.restStart);
    } else {
      root = '\\\\'; // 残缺 UNC(仅 \\server,无 share)→ 退回旧语义
      rest = p.slice(2);
    }
  } else if (isWindowsDriveAbsolute(p)) {
    root = p.slice(0, 3); // "C:\" 或 "C:/"
    rest = p.slice(3);
  } else if (p.startsWith('/')) {
    root = '/';
    rest = p.slice(1);
  }
  const sep = root.includes('\\') ? '\\' : '/';
  const segs = new Array<string>(rest.length);
  let segCount = 0;
  let start = 0;
  for (;;) {
    const slash = rest.indexOf('/', start);
    const backslash = backslashSep ? rest.indexOf('\\', start) : -1;
    let end: number;
    if (slash < 0) end = backslash < 0 ? rest.length : backslash;
    else if (backslash < 0) end = slash;
    else end = Math.min(slash, backslash);
    if (end > start) {
      const seg = rest.slice(start, end);
      if (seg === '..') {
        if (segCount > 0) segCount -= 1;
      } else if (seg !== '.') {
        segs[segCount++] = seg;
      }
    }
    if (end >= rest.length) break;
    start = end + 1;
  }
  segs.length = segCount;
  return root + segs.join(sep);
}

/**
 * `/` 开头链接的基准文件夹(VSCode vscode-markdown-languageservice getWorkspaceFolder):包含文档的工作区文件夹里最长的那个;
 * 文档不在任何工作区文件夹内 → 第一个工作区文件夹;没有工作区文件夹 → null。
 */
export function workspaceFolderForDocument(docPath: string | null, folders: readonly string[]): string | null {
  let best: string | null = null;
  if (docPath !== null) {
    for (const f of folders) {
      if (!pathEquals(f, docPath) && isSameOrInsidePath(f, docPath) && (best === null || f.length > best.length)) best = f;
    }
  }
  return best ?? folders[0] ?? null;
}

/** 本身就是 Markdown 的扩展名(VSCode markdown-language-features util/file.ts markdownFileExtensions,第一个是回退时补的)。 */
const MARKDOWN_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  'md', 'mkd', 'mdwn', 'mdown', 'markdown', 'markdn', 'mdtxt', 'mdtext', 'workbook',
]);
/** 常被链接的非 Markdown 文件(VSCode vscode-markdown-languageservice config.ts knownLinkedToFileExtensions):不存在时不补 `.md`。 */
const KNOWN_LINKED_TO_FILE_EXTENSIONS: ReadonlySet<string> = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tiff']);

/**
 * 链接目标不存在时改试的 Markdown 文件(VSCode tryAppendMarkdownFileExtension):扩展名(小写,同 posix extname:文件名首字符的
 * `.` 不算)为空或不是常见被链接文件 → 补 `.md`(`v1.2` → `v1.2.md`、`a.txt` → `a.txt.md`);本身是 Markdown 扩展名 / 图片 → null(不回退)。
 */
export function tryAppendMarkdownFileExtension(absPath: string): string | null {
  const name = absPath.slice(lastSeparatorIndex(absPath) + 1);
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (MARKDOWN_FILE_EXTENSIONS.has(ext)) return null;
  if (ext !== '' && KNOWN_LINKED_TO_FILE_EXTENSIONS.has(ext)) return null;
  return `${absPath}.md`;
}

/**
 * rootFolder:`/` 开头链接的基准(VSCode resolveInternalDocumentLink:`/path` = 工作区文件夹 + path,见 workspaceFolderForDocument)。
 * 给 string → 拼在它下面;给 null(没有工作区文件夹)→ 解析不了(null,VSCode 同:不是链接);不给 → 按磁盘绝对路径(Markdown 预览里
 * 文档不在工作区内的图片,VSCode toResourceUri 同)。
 */
export function resolveLink(
  href: string,
  currentFilePath: string | null,
  rootFolder?: string | null,
): LinkTarget | null {
  if (!href) return null;

  // 边界(E179):href 硬长度上限,防超长链接进 normalize/split 或经 IPC 放大。超 MAX_FILE_LINK_LEN
  // (两分支较大者)直接拒,不进任何后续 O(n)/IPC 处理。
  if (href.length > MAX_FILE_LINK_LEN) return null;

  // 纯锚点:本文档内导航(BDD: src/__tests__/markdown-anchor-links/)
  if (href.startsWith('#')) {
    const fragment = href.slice(1);
    if (!fragment || !currentFilePath) return null;
    return { kind: 'file', absPath: currentFilePath, fragment };
  }

  // protocol 链接(先排除 Windows 盘符/UNC 绝对路径,它们不是 URL scheme)
  if (!isAbsolutePath(href) && hasAnyScheme(href)) {
    if (startsWithAllowedExternalScheme(href)) {
      // 边界(E179):外链上限对齐 openExternal,超限不进 IPC(否则超长 URL structured-clone 后才被主进程拒)。
      if (href.length > MAX_EXTERNAL_LINK_LEN) return null;
      return { kind: 'external', url: href };
    }
    // 不安全 / 未知 scheme:javascript / tel / 自定义 → 拒绝
    return null;
  }

  // `#片段` 与路径分开:路径打开文件,片段打开后定位
  const hashIdx = href.indexOf('#');
  const beforeHash = hashIdx >= 0 ? href.slice(0, hashIdx) : href;
  const fragment = hashIdx >= 0 ? href.slice(hashIdx + 1) : '';
  // `?查询串` 不属于路径(VSCode resolveInternalDocumentLink 按 URI 解析,丢弃 query;预览图片同按路径读):在解码之前切,
  // 编码的 `%3F` 解码后是文件名的一部分;`#` 之后的 `?` 属于片段
  const queryIdx = beforeHash.indexOf('?');
  const rawPathPart = queryIdx >= 0 ? beforeHash.slice(0, queryIdx) : beforeHash;
  if (!rawPathPart) {
    // 只有查询串 + 片段(`?q#标题`):同纯锚点,本文档内导航(VSCode resolveInternalDocumentLink:路径为空 → 当前文档)
    if (!fragment || !currentFilePath) return null;
    return { kind: 'file', absPath: currentFilePath, fragment };
  }
  // markdown 链接是 URL:带空格 / 非 ASCII 的文件名写成 percent-encoding,打开文件前要解码。按段宽松解码(vscode-uri
  // percentDecode):连续的 %XX 各自尝试,非法的(字面 `%`、不成 UTF-8)原样保留 —— `a%20b%.md` 是 `a b%.md`,不是整段不解码。
  const pathPart = rawPathPart.includes('%') ? rawPathPart.replace(/(?:%[0-9A-Fa-f]{2})+/g, decodeGraceful) : rawPathPart;

  let absPath: string;
  if (pathPart.startsWith('/') && rootFolder !== undefined) {
    if (rootFolder === null) return null;
    absPath = `${rootFolder}/${pathPart}`;
  } else if (isAbsolutePath(pathPart)) {
    absPath = pathPart;
  } else {
    if (!currentFilePath) return null;
    const dir = dirnameOf(currentFilePath);
    if (dir === null) return null;
    absPath = `${dir}/${pathPart}`;
  }

  // `\` 是否算分隔符同 backslashIsSeparator:macOS / Linux 上 `/w/x\y/cur.md` 的目录是 `x\y`,不是 `x/y`;当前文档 / 根是
  // Windows 形态时照旧当分隔符(`/\host\share` 这类链接仍折叠成根下路径，不产出 UNC)
  const backslashSep =
    backslashIsSeparator(absPath) ||
    (currentFilePath ? backslashIsSeparator(currentFilePath) : false) ||
    (rootFolder ? backslashIsSeparator(rootFolder) : false);
  const resolved = normalize(absPath, backslashSep);
  // 安全(仅 Windows,NTLM 凭据泄露):打开 UNC 路径会让主进程 lstat/open 向该主机发起
  // SMB/WebDAV(`\\host@SSL\share` 走 HTTPS 绕 445 封锁)并自动 NTLMv2 认证。markdown 来源不受信 →
  // 解析结果是 UNC 时,只放行与当前文档**同一 server+share** 的路径(UNC 工作区内链接照常可用,
  // 那台主机已在访问中);其余(本地文档里写的 UNC、跨主机/跨 share、设备命名空间)一律不打开。
  if (isUncPath(resolved)) {
    const key = uncShareKey(resolved);
    if (key === null || currentFilePath === null || key !== uncShareKey(currentFilePath)) {
      return null;
    }
  }
  return fragment ? { kind: 'file', absPath: resolved, fragment } : { kind: 'file', absPath: resolved };
}

/** vscode-uri decodeURIComponentGraceful:解不了 → 保留第一个 %XX,其余继续解。 */
function decodeGraceful(seq: string): string {
  try {
    return decodeURIComponent(seq);
  } catch {
    return seq.length > 3 ? seq.slice(0, 3) + decodeGraceful(seq.slice(3)) : seq;
  }
}
