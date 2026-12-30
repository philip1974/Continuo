// 插件目录扫描 + 文件读取(M-Plugin v4.1,主进程端)。
// 纯函数风格,便于单测;真正的 IPC 注册在 plugins.ipc.ts。

import { spawn } from 'node:child_process';
import { PERMISSION_RECORD_LIMITS } from '../../shared/permission-record-limits';
import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants, promises as fs, type Dirent, type Stats } from 'node:fs';
import { mkdtemp, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type {
  IpcPathScope,
  IpcPermissionDecision,
  IpcPermissionMutation,
  IpcPermissionRecord,
  IpcPermissionsMap,
  IpcPluginDirEntry,
  IpcPluginDirListing,
  IpcPluginDirSkip,
  IpcPluginSyntaxError,
  IpcSkippedPluginDir,
  InstallFromGitResult,
} from '../../shared/plugins-channels';
import { PLUGIN_DIR_NAME_MAX_LEN, PLUGIN_SKIP_CODES } from '../../shared/plugins-channels';
import { ERROR_CODES } from '../../shared/error-codes';
import { codedError, errorCodeOf, errorMessage } from '../../shared/error-message';
import { isSafePluginId } from '../../shared/plugin-id';
import { ownValue } from '../../shared/own-value';
import { isValidGitBranch } from '../../shared/git-branch';
import { createSerialQueue } from '../../shared/run-serial-per-key';
import {
  isIpcPathScope,
  isIpcPermissionDecision,
  recordDecisions,
  recordPathScopes,
} from '../../shared/permission-record';
import { killWithGrace } from '../lib/kill-with-grace';
import {
  mergeSpawnEnv,
  stripGitRepoRedirectEnv,
  stripInternalSecretEnv,
  withGitHardeningEnv,
} from '../lib/child-spawn-hardening';
import { resolveGitCommand } from '../lib/git-command';
import { atomicWriteJsonCapped } from '../lib/atomic-write';
import { createByteCappedBuffer } from '../lib/byte-capped-buffer';
import { openForReadNonBlocking, readFileCappedFd, readTextCappedOrThrow } from '../lib/read-fh-capped';
import { isSameOrInsidePath } from '../lib/path-inside';
import { runSerialPerKey } from '../../shared/run-serial-per-key';
import {
  DEFAULT_PLUGIN_MAIN,
  MANIFEST_MAIN_MAX,
  MANIFEST_MAX_BYTES,
  admitManifestVersion,
  parseManifest,
} from '../../shared/plugin-manifest';
import { MAX_PLUGIN_DATA_BYTES } from '../../shared/plugin-data-limits';
import { arraysEqual } from '../../shared/array-equal';
import { mapInOrderBounded } from '../lib/map-in-order-bounded';
import { preserveCorruptSnapshot } from '../lib/corrupt-snapshot';
import { isPlainRecord } from '../../shared/as-record';
import { startsWithAsciiIgnoreCase } from '../../shared/lower-if-needed';
import { realDirentType } from '../lib/dirent-real-type';
import { parseJsonText } from '../../shared/parse-json-text';
import { sliceCodeUnits } from '../../shared/slice-code-units';
// 用户把插件元数据换成符号链接(同步到别处)时写穿到链接目标,链接保留(VSCode:符号链接不走原子 rename,按路径写)
const FOLLOW_SYMLINK = { followSymlink: true } as const;

function isAbsolutePathLike(value: string): boolean {
  return (
    path.isAbsolute(value) ||
    isWindowsDriveAbsolute(value) ||
    value.startsWith('\\\\') ||
    value.startsWith('//')
  );
}

function isWindowsDriveAbsolute(value: string): boolean {
  if (value.length < 3) return false;
  const first = value.charCodeAt(0);
  const third = value.charCodeAt(2);
  return (
    ((first >= 65 && first <= 90) || (first >= 97 && first <= 122)) &&
    value.charCodeAt(1) === 58 &&
    (third === 47 || third === 92)
  );
}

function hasParentPathSegment(value: string): boolean {
  let segmentStart = 0;
  for (let i = 0; i <= value.length; i += 1) {
    const code = i < value.length ? value.charCodeAt(i) : 47;
    if (code !== 47 && code !== 92) continue;
    if (
      i - segmentStart === 2 &&
      value.charCodeAt(segmentStart) === 46 &&
      value.charCodeAt(segmentStart + 1) === 46
    ) {
      return true;
    }
    segmentStart = i + 1;
  }
  return false;
}

export function resolvePluginMainPath(
  pluginDir: string,
  mainName: string,
): string | null {
  if (!mainName || mainName.includes('\0')) return null;
  if (isAbsolutePathLike(mainName)) return null;
  if (hasParentPathSegment(mainName)) return null;

  const root = path.resolve(pluginDir);
  const resolved = path.resolve(root, mainName);
  // 须严格在插件目录内(等于目录本身不算)。
  if (resolved === root || !isSameOrInsidePath(root, resolved)) return null;
  return resolved;
}

// 插件 id 安全性见 electron/shared/plugin-id 的 isSafePluginId(形态 + 长度上限)。历史:旧正则 `^[a-z0-9._-]+$`
// 允许纯点段,`id='..'` 会让 `path.join(baseDir, id)` 解析到 baseDir 的父目录;overwrite 安装(marketplace
//「更新」)随即 rename 覆盖父目录 → 路径穿越(审计 P1)。与 fs `renameEntry` 拒 `.`/`..` 同款防御。

// 边界(E102):manifest.main 入口名长度上限,对齐 renderer ManifestSchema 的 main.max(512,E74)。
// getPluginMainName 是 list/install/watch 三入口共用的 main 选择器,此前无长度上限 → 畸形 manifest
// 可用近 1MiB 的 main 字段经 resolvePluginMainPath 的 split/resolve 放大主进程字符串处理 + 拼进
// install 错误消息。超长视为非法 → 退默认 main.js(同时把下游 BAD_MAIN 错误消息钳到 ≤512)。
const MAIN_NAME_MAX = MANIFEST_MAIN_MAX;

/**
 * 可维护性 M20:从(已 JSON.parse 的)manifest 取入口名 —— 非空且 ≤512 的 string 则用,否则默认
 * main.js。扫描(listPluginDirs)/ 安装(installFromGit)/ watch(createPluginsWatcher)
 * 三处共用,避免入口选择规则漂移。解析失败的策略由各调用方自留(fallback / 跳过 / 抛)。
 */
function getPluginMainName(manifest: unknown): string {
  if (manifest && typeof manifest === 'object') {
    const main = (manifest as Record<string, unknown>).main;
    if (typeof main === 'string' && main.length > 0 && main.length <= MAIN_NAME_MAX) {
      return main;
    }
  }
  return DEFAULT_PLUGIN_MAIN;
}

const UUID_LEN = 36;

/** s[from..] 是否恰好是 randomUUID() 的形态:8-4-4-4-12 位小写 hex(字符扫描,不走 RegExp)。 */
function isLowerUuidAt(s: string, from: number): boolean {
  if (s.length - from !== UUID_LEN) return false;
  for (let i = 0; i < UUID_LEN; i += 1) {
    const code = s.charCodeAt(from + i);
    if (i === 8 || i === 13 || i === 18 || i === 23) {
      if (code !== 45) return false;
    } else if (!((code >= 48 && code <= 57) || (code >= 97 && code <= 102))) {
      return false;
    }
  }
  return true;
}

/**
 * 解析 installFromGit 留下的残留目录名,等价于锚定匹配 `^\.(<id>)\.(installing|old)-<uuid>$`:
 * 末尾固定是 randomUUID(36 位),其前紧挨 `.installing-` 或 `.old-`,再往前(去掉开头的 `.`)整段是插件 id。
 * uuid 定长 → 标记位置唯一,id 自身含 `.old-` / `.installing-` 也不会切错。
 *
 * 曾用 `lastIndexOf('.old-')` 且先判 backup:manifest.id = `a.old-z` 的 staging 目录
 * `.a.old-z.installing-<uuid>` 被解析成「插件 a 的备份」,崩溃恢复时 rename 成 plugins/a ——
 * 未装完的另一个插件的代码冒名成 a。先判 installing;id 须是合法插件 id(不合法 → 不认,原样留着)。
 */
function parseInterruptedInstallName(name: string): { kind: 'installing' | 'backup'; id: string } | null {
  if (name.charCodeAt(0) !== 46) return null;
  const uuidAt = name.length - UUID_LEN;
  if (uuidAt < 0 || !isLowerUuidAt(name, uuidAt)) return null;
  for (const [marker, kind] of [
    ['.installing-', 'installing'],
    ['.old-', 'backup'],
  ] as const) {
    const markerAt = uuidAt - marker.length;
    if (markerAt > 1 && name.startsWith(marker, markerAt)) {
      const id = name.slice(1, markerAt);
      return isSafePluginId(id) ? { kind, id } : null;
    }
  }
  return null;
}

/**
 * 启动期恢复被**进程崩溃**中断的插件更新(数据安全,复查 P1)。
 *
 * installFromGit 的 overwrite swap 顺序是 `rename(target→backup)` 再 `rename(staging→target)`;
 * in-process try/catch 只回滚可 catch 的 error,但进程在两次 rename **之间**崩溃会留下:
 * `<id>` 目标缺失 + `.<id>.old-<uuid>` backup(以 `.` 开头,被 listPluginDirs 跳过)→ 插件静默
 * 消失,违反「失败时旧版本原样保留,不会丢插件」的注释契约。
 *
 * 在列举/加载插件前扫一遍 baseDir:
 *   - 孤儿 `.<id>.old-<uuid>` 且 `<id>` 缺失 → rename 回 `<id>`(还原旧版本);
 *   - `<id>` 已存在(更新其实已完成,只是没来得及删 backup)→ 删除残留 backup;
 *   - 残留 `.<id>.installing-<uuid>` staging → 删除。
 * 幂等:无残留时纯 no-op,可安全在每次启动调用。
 */
export async function recoverInterruptedInstalls(baseDir: string): Promise<void> {
  // 边界(E82):有界枚举(缺目录 → [] → 循环 no-op,等价旧版早返)。
  const entries = await readPluginDirEntriesCapped(baseDir);
  for (const name of entries) {
    const residue = parseInterruptedInstallName(name);
    if (residue === null) continue;
    // 残留 staging(cp 完但还没 swap 就崩)→ 清理
    if (residue.kind === 'installing') {
      await rm(path.join(baseDir, name), { recursive: true, force: true }).catch(
        () => {},
      );
      continue;
    }
    const backupPath = path.join(baseDir, name);
    const targetPath = path.join(baseDir, residue.id);
    let targetExists = false;
    try {
      await fs.access(targetPath);
      targetExists = true;
    } catch {
      /* 目标缺失 = 崩在两次 rename 之间 */
    }
    if (targetExists) {
      // 更新已完成,backup 是没删干净的残留 → 清理
      await rm(backupPath, { recursive: true, force: true }).catch(() => {});
    } else {
      // 崩溃中断 → 还原旧版本。失败(Windows 目录占用 EBUSY / EPERM、EACCES)时插件从列表消失、旧版本留在隐藏的
      // backup 目录 —— 须留痕,否则无从排障。
      await fs.rename(backupPath, targetPath).catch((err: unknown) => {
        console.warn(`[plugins] 还原中断更新失败(${errorCodeOf(err)}): ${backupPath} → ${targetPath}`);
      });
    }
  }
}

// 边界(E24,E18 同族):插件目录扫描读 manifest/main 的文件大小上限。畸形/恶意插件包可放
// 超大 manifest/main,应用启动或插件列表刷新时主进程整文件读入并经 IPC 传给 renderer →
// 内存峰值/卡死/崩溃。读前 stat.size,超限跳过(manifest/main 缺失即跳过整插件),
// 不把超大源码跨 IPC 传输。上限远超任何现实插件(bundled main 数 MB 已罕见)。
const MAIN_MAX_BYTES = 8 * 1024 * 1024; // 8 MiB(bundled 源码)

export async function readFileCapped(
  filePath: string,
  maxBytes: number,
): Promise<string | null> {
  // 边界(E158,E24 同族 TOCTOU 修正):此前先 `fs.stat(path)` 判 size、再 `fs.readFile(path)` 整文件
  // —— 两次独立按路径解析,检查与读取之间文件可被替换(路径指向新 inode)或增长,绕过大小上限。改用
  // 共享 readFileCappedFd(单 fd open→fstat 同 inode→有界读)。本 helper 对任何错误(含缺失/不可读)
  // 与超限都返 null(跳过该文件;缺 manifest/main=跳过整插件)。
  try {
    const { text, tooLarge } = await readFileCappedFd(filePath, maxBytes);
    if (tooLarge) {
      console.warn(`[plugins] 跳过超大文件(> ${maxBytes}): ${filePath}`);
      return null;
    }
    return text;
  } catch {
    return null; // 缺失/不可读(open 错误)→ 跳过
  }
}

// 边界(E82,E30/E24 同族):有界枚举插件目录。listPluginDirs / recoverInterruptedInstalls /
// createPluginsWatcher 此前各自 fs.readdir(baseDir) 全量物化 —— 被污染/畸形的 userData/plugins 放入
// 海量条目时,启动恢复 + 插件扫描整目录读入长时间阻塞,watcher 每轮重复扫,放大主进程 CPU/I/O。
// 改用 opendir 惰性迭代,累计到上限即停(超大目录不整目录读入),三处共用单一来源。
// baseDir 缺失/不可读 → []。上限远超任何现实插件数。
const MAX_PLUGIN_DIR_ENTRIES = 1024;

async function readPluginDirEntriesCapped(baseDir: string): Promise<string[]> {
  return (await readPluginDirentsCapped(baseDir)).map((dirent) => dirent.name);
}

function warnPluginDirTruncated(baseDir: string): void {
  console.warn(`[plugins] 目录条目截断到 ${MAX_PLUGIN_DIR_ENTRIES}(超大/被污染?): ${baseDir}`);
}

/**
 * 同 readPluginDirEntriesCapped,保留 Dirent(watcher 用其类型免去每目录 stat)。
 * 截断时调用 onTruncated(默认告警;watcher 每轮轮询,自行去重告警)。
 */
async function readPluginDirentsCapped(
  baseDir: string,
  onTruncated: (baseDir: string) => void = warnPluginDirTruncated,
): Promise<import('node:fs').Dirent[]> {
  let dir: import('node:fs').Dir;
  try {
    dir = await fs.opendir(baseDir);
  } catch {
    return []; // baseDir 不存在/不可读 = 无插件
  }
  const dirents = new Array<import('node:fs').Dirent>(MAX_PLUGIN_DIR_ENTRIES);
  let nameCount = 0;
  try {
    for await (const dirent of dir) {
      dirents[nameCount] = dirent;
      nameCount += 1;
      if (nameCount >= MAX_PLUGIN_DIR_ENTRIES) {
        onTruncated(baseDir);
        break; // for-await break 自动 close dir
      }
    }
  } catch {
    // 迭代中途错误 → 返回已收集(best-effort)
  }
  dirents.length = nameCount;
  return dirents;
}

// 边界(E68,E18/E26/E66/E67 stat-before-read 族):插件持久化元数据 _enabled.json /
// _permissions.json / _plugin-path-scopes.json 此前裸 fs.readFile + JSON.parse,数量/字段/路径上限都在
// 解析后才生效;path-scopes 损坏还把完整 text 写 .corrupt。畸形或手工放大的元数据可在启动/list/
// 权限写入前撑爆 main 内存或长阻塞,.corrupt 二次放大 I/O。读前先 stat.size 硬拦。与 readFileCapped
// (返 null)不同:此 helper **透传错误**(stat ENOENT→保留调用方「缺文件=空表」语义;EACCES/
// too-large→抛 → 调用方既有「非 ENOENT=当前态未知,绝不降级空表触发 RMW 抹其它 plugin」契约)。
const METADATA_MAX_BYTES = 1024 * 1024; // 1 MiB:元数据是小 JSON(id 列表/决策表/scope 表)

async function readMetadataCapped(filePath: string): Promise<string> {
  // 边界(E159,E158 兄弟 TOCTOU 修正):改用共享 readFileCappedFd(单 fd open→fstat 同 inode→有界读)。
  // **错误契约保持**:open 的 ENOENT/EACCES 直接透传(ENOENT=调用方「缺文件=空表」;非 ENOENT=当前态
  // 未知绝不降级空表触发 RMW);too-large 抛无 code 的普通 Error → 调用方走「非 ENOENT→throw」路径。
  return readTextCappedOrThrow(filePath, METADATA_MAX_BYTES, 'plugin metadata file');
}

/** 插件元数据表的读取结果:缺文件 / 损坏(JSON 解析失败或形态不合法,已留 .corrupt 快照)/ 正常。 */
type PluginMetadataRead<T> =
  | { readonly kind: 'missing' }
  | { readonly kind: 'corrupt'; readonly reason: 'json' | 'shape' }
  | { readonly kind: 'ok'; readonly value: T };

/**
 * 三张插件元数据表(_enabled.json / _permissions.json / _plugin-path-scopes.json)共用的读取底层:
 * 有界读(E68)→ 仅 ENOENT 当「缺文件」(其余 IO 错误 / too-large 透传:当前态未知,调用方绝不降级空表
 * 触发 RMW 抹其它 plugin)→ JSON.parse → canonicalize(返 null = 形态不合法)。损坏两种情形都先留一次
 * .corrupt 快照再返回 corrupt —— 损坏后怎么办(当空读 / 拒写)由各表调用方决定。
 */
async function readPluginMetadataJson<T>(
  file: string,
  canonicalize: (json: unknown, markDropped: () => void) => T | null,
): Promise<PluginMetadataRead<T>> {
  let text: string;
  try {
    text = await readMetadataCapped(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' };
    throw err;
  }
  let json: unknown;
  try {
    json = parseJsonText(text);
  } catch {
    await preserveCorruptSnapshot(file, text);
    return { kind: 'corrupt', reason: 'json' };
  }
  let dropped = false;
  const value = canonicalize(json, () => {
    dropped = true;
  });
  if (value === null) {
    await preserveCorruptSnapshot(file, text);
    return { kind: 'corrupt', reason: 'shape' };
  }
  // 丢掉了不合契约的条目(如降级后读到新版本写的权限项):下一次整表 RMW 会把它从盘上抹掉 → 同整份损坏先留证
  if (dropped) await preserveCorruptSnapshot(file, text);
  return { kind: 'ok', value };
}


// 三张元数据表的 plugin key 数上限:读端截断与写端拒写用同一共享常量(此前三表各一个值 4096 / 10_000 /
// 4096,且 _enabled / path-scopes 写端不限 → 写成功、读回被截)。
const MAX_PLUGIN_METADATA_KEYS = PERMISSION_RECORD_LIMITS.PLUGIN_KEYS_MAX;

/**
 * 写端 key 数上限(fail-closed):超上限抛 PAYLOAD_TOO_LARGE、不写盘,不静默截断丢掉其它 plugin 的条目。
 * 读回的表本就 ≤ 上限,故只有「新增 key」会触发;已有 key 的更新 / 删除不受影响。
 */
function assertPluginKeyCountWithinLimit(count: number, file: string): void {
  if (count > MAX_PLUGIN_METADATA_KEYS) {
    throw codedError(
      ERROR_CODES.PAYLOAD_TOO_LARGE,
      `plugin metadata ${path.basename(file)} has too many plugin keys (> ${MAX_PLUGIN_METADATA_KEYS})`,
    );
  }
}

/**
 * 扫描 baseDir/<id>/manifest.json 模式;返回所有合法目录的 manifestText(不含 main 源码)。
 * main 入口(默认 main.js 或 manifest.main 指向)只判定可用(open + fstat:是普通文件且 ≤8MiB,不读全文),
 * 源码在激活时经 readPluginMainByDir 按目录名拉取 —— perf:此前为所有候选(含未启用)读完整 main 并经
 * IPC 传给每个窗口,而 PluginManager 只对 enabled 插件使用。插件目录里的 styles.css 不读取:renderer
 * 从未注入过它(样式由插件在 onload 里自行处理)。
 *
 * 子目录读 fail / 缺 manifest 跳过该目录(不抛)。目录名 ≠ manifest.id、main 入口不可用的目录默认也跳过;
 * `includeSkipped`(LIST_DIRS 用,BDD: plugin-dev-experience)时改为带结构化原因(skip)返回 —— renderer 登记为
 * 「无效插件」行并通知,不再只在主进程 stdout 告警、在界面上静默消失。
 */
export async function listPluginDirs(baseDir: string): Promise<IpcPluginDirListing[]>;
export async function listPluginDirs(
  baseDir: string,
  opts: { readonly includeSkipped: true },
): Promise<IpcPluginDirEntry[]>;
export async function listPluginDirs(
  baseDir: string,
  opts?: { readonly includeSkipped?: boolean },
): Promise<IpcPluginDirEntry[]> {
  // 边界(E82):有界枚举(缺目录 → [] → 返回空列表,等价旧版)。
  const entries = await readPluginDirEntriesCapped(baseDir);
  // perf:per-dir 读取(stat + manifest + main 可用性)有界并发(PLUGIN_DIR_IO_CONCURRENCY),
  // 结果按 entries 原顺序收集(激活顺序契约不变)。
  const results = await mapInOrderBounded(entries, PLUGIN_DIR_IO_CONCURRENCY, (name) =>
    readOnePluginDirMeta(baseDir, name),
  );

  const includeSkipped = opts?.includeSkipped === true;
  const out = new Array<IpcPluginDirEntry>(results.length);
  let outCount = 0;
  for (const r of results) {
    if (r === null) continue;
    if (!includeSkipped && 'skip' in r) continue;
    out[outCount] = r;
    outCount += 1;
  }
  out.length = outCount;
  return out;
}

/** 插件目录 I/O 的并发上限(列举 / watcher 轮询共用)。 */
const PLUGIN_DIR_IO_CONCURRENCY = 8;


/** 读单个插件目录的 manifest 文本(过滤 . / _ 前缀与非目录;缺失 / 超限 → null)。 */
async function readPluginManifestText(
  baseDir: string,
  name: string,
): Promise<{ dir: string; manifestText: string } | null> {
  if (name.startsWith('.') || name.startsWith('_')) return null;
  const dir = path.join(baseDir, name);
  let stat: import('node:fs').Stats;
  try {
    stat = await fs.stat(dir);
  } catch {
    return null;
  }
  if (!stat.isDirectory()) return null;
  const manifestPath = path.join(dir, 'manifest.json');
  if (!(await staysInsidePluginDir(dir, manifestPath))) return null;
  // 边界(E24):manifest 超 1MiB(或缺失/不可读)→ 跳过整插件,不整文件读入 + IPC 传输。
  const manifestText = await readFileCapped(manifestPath, MANIFEST_MAX_BYTES);
  if (manifestText === null) return null;
  return { dir, manifestText };
}

/**
 * 安全:filePath(插件目录下的 manifest / main)的真实路径是否仍在插件目录的真实路径内。
 * 插件目录内容来自插件仓库,旧版本安装的目录可能带符号链接(`main.js -> ~/.ssh/id_rsa`、`dist -> /`):
 * 宿主读它等于替插件读目录外文件。按 realpath 判包含而非禁链接:插件目录本身是链接(本地开发)、
 * 目录内互指的链接照旧可用。缺失 / 不可解析 → false。
 */
async function staysInsidePluginDir(dir: string, filePath: string): Promise<boolean> {
  try {
    const [realDir, realFile] = await Promise.all([fs.realpath(dir), fs.realpath(filePath)]);
    return isSameOrInsidePath(realDir, realFile);
  } catch {
    return false;
  }
}

type PluginMainResolution =
  | { readonly ok: true; readonly mainPath: string; readonly stat: Stats }
  | { readonly ok: false; readonly reason: 'bad-name' | 'unreachable' | 'not-file' | 'too-large' };

/**
 * 插件 main 入口是否可用的唯一判定(列举 / 激活 / watcher / 安装共用,防口径分叉):入口名合法
 *(resolvePluginMainPath)、真实路径仍在插件目录内(staysInsidePluginDir;缺失也算 unreachable)、
 * 跟随链接后是普通文件且 ≤ MAIN_MAX_BYTES。stat 用于判定,不 open(FIFO 不会卡 open)。
 */
async function resolveContainedPluginMain(dir: string, mainName: string): Promise<PluginMainResolution> {
  const mainPath = resolvePluginMainPath(dir, mainName);
  if (!mainPath) return { ok: false, reason: 'bad-name' };
  if (!(await staysInsidePluginDir(dir, mainPath))) return { ok: false, reason: 'unreachable' };
  let stat: Stats;
  try {
    stat = await fs.stat(mainPath);
  } catch {
    return { ok: false, reason: 'unreachable' };
  }
  if (!stat.isFile()) return { ok: false, reason: 'not-file' };
  if (stat.size > MAIN_MAX_BYTES) return { ok: false, reason: 'too-large' };
  return { ok: true, mainPath, stat };
}

/** manifest 文本里的 id(字符串);解析失败 / 缺失 → null(manifest 错误由 renderer 端 parseManifest 报)。 */
function manifestIdFromText(manifestText: string): string | null {
  try {
    const id = (parseJsonText(manifestText) as { id?: unknown } | null)?.id;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

/** manifest 文本里的入口名;解析失败按默认 main.js(manifest 错误由 renderer 端 parseManifest 报)。 */
function mainNameFromManifestText(manifestText: string): string {
  try {
    return getPluginMainName(parseJsonText(manifestText)); // M20:共用 getPluginMainName
  } catch {
    return DEFAULT_PLUGIN_MAIN;
  }
}

/** 按 manifest.main 读 main 文本;不可用(见 resolveContainedPluginMain)/ 读失败 → null。 */
async function readPluginMainText(
  dir: string,
  manifestText: string,
): Promise<{ readonly text: string; readonly mainPath: string } | null> {
  const main = await resolveContainedPluginMain(dir, mainNameFromManifestText(manifestText));
  if (!main.ok) return null;
  // 边界(E24):仍走有界读 —— 判定与读取之间文件可能被换大。
  const text = await readFileCapped(main.mainPath, MAIN_MAX_BYTES);
  return text === null ? null : { text, mainPath: main.mainPath };
}

/** 内联进入口源码的 source map 文件大小上限(打包产物的 map 通常是源码的数倍)。 */
export const PLUGIN_SOURCE_MAP_MAX_BYTES = 16 * 1024 * 1024;
const SOURCE_MAPPING_URL_MARK = 'sourceMappingURL=';

/**
 * 入口末尾的 `//# sourceMappingURL=<相对路径>` 换成内联 data URL(BDD: plugin-dev-experience)。入口以 Blob URL 加载、
 * sourceURL 是 continuo-plugin://(不可访问的地址),相对 map 地址 DevTools 解析不到 → source map 失效。安全:只读插件
 * 目录内(realpath 包含校验)的普通文件、≤ PLUGIN_SOURCE_MAP_MAX_BYTES;data: / 带 scheme / 绝对路径 / 越界 / 超限 /
 * 读失败一律原样返回(不读目录外文件,不放大 IPC)。只认最后一行的注释(打包器写在文件末尾)。
 */
export async function inlinePluginSourceMap(dir: string, mainPath: string, text: string): Promise<string> {
  const end = text.trimEnd().length;
  const lineStart = text.lastIndexOf('\n', end - 1) + 1;
  const line = text.slice(lineStart, end).trim();
  const markAt = line.indexOf(SOURCE_MAPPING_URL_MARK);
  if (markAt < 0) return text;
  const prefix = line.slice(0, markAt).replace(/\s+/g, '');
  if (prefix !== '//#' && prefix !== '//@') return text;
  const rawUrl = line.slice(markAt + SOURCE_MAPPING_URL_MARK.length);
  if (rawUrl.length === 0 || rawUrl.length > MANIFEST_MAIN_MAX || /\s/.test(rawUrl)) return text;
  // data:(已内联)/ 任何 scheme / 绝对路径 / 盘符:不改写(只处理插件目录内的相对文件)。
  if (/^[a-z][a-z0-9+.-]*:/i.test(rawUrl) || rawUrl.startsWith('/') || rawUrl.startsWith('\\')) return text;
  let relative: string;
  try {
    relative = decodeURIComponent(rawUrl.split(/[?#]/)[0]!);
  } catch {
    return text;
  }
  if (relative.length === 0 || relative.includes('\0') || path.isAbsolute(relative)) return text;
  const mapPath = path.resolve(path.dirname(mainPath), relative);
  if (!(await staysInsidePluginDir(dir, mapPath))) return text;
  let stat: Stats;
  try {
    stat = await fs.stat(mapPath);
  } catch {
    return text;
  }
  if (!stat.isFile() || stat.size > PLUGIN_SOURCE_MAP_MAX_BYTES) return text;
  const mapText = await readFileCapped(mapPath, PLUGIN_SOURCE_MAP_MAX_BYTES);
  if (mapText === null || !mapText.trimStart().startsWith('{')) return text;
  const dataUrl = `data:application/json;charset=utf-8;base64,${Buffer.from(mapText, 'utf8').toString('base64')}`;
  return `${text.slice(0, lineStart)}//# ${SOURCE_MAPPING_URL_MARK}${dataUrl}\n`;
}

// 插件因 main 入口不可用被跳过的告警:按 dir+reason 只记一次(列举 / watcher 周期会反复判定,不刷屏)。上限防
// 插件目录反复增删时无界增长。
const skippedMainWarned = new Set<string>();
const SKIPPED_MAIN_WARN_MAX = 1024;

function warnSkippedMain(dir: string, reason: string): void {
  const key = `${reason}\0${dir}`;
  if (skippedMainWarned.has(key) || skippedMainWarned.size >= SKIPPED_MAIN_WARN_MAX) return;
  skippedMainWarned.add(key);
  console.warn(`[plugins] 跳过插件(${reason}): ${dir}`);
}

/**
 * main 入口是否可用(可用 → 返回其 mtime,供 renderer 判断 main 是否改过;不可用 → 跳过原因):resolveContainedPluginMain
 * 判定 + 可打开(读权限),不读全文。不可用的插件不可激活:原因随列举带回 renderer(无效插件行),并记一次告警,
 * 便于排障:例如 manifest 写了 `dist/main.js` 却尚未构建、main 是指向插件目录外的链接。
 */
async function availablePluginMainMtime(
  dir: string,
  manifestText: string,
): Promise<{ readonly mtime: number } | { readonly skip: IpcPluginDirSkip }> {
  const mainName = mainNameFromManifestText(manifestText);
  const unavailable = (reason: string) => ({
    skip: { code: PLUGIN_SKIP_CODES.MAIN_UNAVAILABLE, params: { main: mainName.slice(0, MANIFEST_MAIN_MAX), reason } },
  });
  const main = await resolveContainedPluginMain(dir, mainName);
  if (!main.ok) {
    warnSkippedMain(dir, `main 入口不可用:${main.reason === 'too-large' ? `too-large(> ${MAIN_MAX_BYTES})` : main.reason}`);
    return unavailable(main.reason);
  }
  try {
    // O_NONBLOCK:判定后被换成 FIFO 时,阻塞 open 会永久占住 libuv 线程池线程。
    const fh = await openForReadNonBlocking(main.mainPath);
    await fh.close().catch(() => {});
    return { mtime: main.stat.mtimeMs };
  } catch (err) {
    warnSkippedMain(dir, `main 入口不可用:open-failed(${errorCodeOf(err)})`);
    return unavailable('open-failed');
  }
}

/** manifest 版本令牌:manifestText 的 sha256(小写 hex)。列举项携带,激活读 main 时校验 manifest 未变。 */
export function pluginManifestHash(manifestText: string): string {
  return createHash('sha256').update(manifestText).digest('hex');
}

async function readOnePluginDirMeta(
  baseDir: string,
  name: string,
): Promise<IpcPluginDirListing | IpcSkippedPluginDir | null> {
  const m = await readPluginManifestText(baseDir, name);
  if (m === null) return null;
  // 「插件目录 = plugins/<manifest.id>/」是 main 与 renderer 的唯一契约:main 的卸载 / 授权写入 / saveData / scope 持久化
  // 都按 manifest.id 定位目录,renderer 却按 manifest.id 认插件、按目录名读 main。目录名 ≠ id(手动 git clone 成
  // `hello-plugin/`)时插件照常激活,而授权报 NOT_INSTALLED、无法卸载、saveData 总失败,市场更新再建出第二份。
  // 列举时不可激活、带原因返回并告警(manifest 解析失败不在此判,交 renderer 报 manifest 错误)。
  const declaredId = manifestIdFromText(m.manifestText);
  if (declaredId !== null && declaredId !== name) {
    warnSkippedMain(m.dir, `目录名与 manifest.id 不一致:dir-name-mismatch(manifest id "${declaredId.slice(0, 128)}")`);
    return {
      id: name,
      manifestText: m.manifestText,
      skip: {
        code: PLUGIN_SKIP_CODES.DIR_NAME_MISMATCH,
        params: { dir: name, declaredId: declaredId.slice(0, PLUGIN_DIR_NAME_MAX_LEN) },
      },
    };
  }
  const main = await availablePluginMainMtime(m.dir, m.manifestText);
  if ('skip' in main) return { id: name, manifestText: m.manifestText, skip: main.skip };
  return {
    id: name,
    manifestText: m.manifestText,
    manifestHash: pluginManifestHash(m.manifestText),
    mainMtime: main.mtime,
  };
}

/**
 * 激活时按**目录名**读该插件 main 源码(列举结果的 id 即目录名)。按目录而非 manifest.id:重复 id 的
 * 目录选择已在 renderer 完成,这里不再选一次,避免与列举口径漂移。目录名必须是 baseDir 下的单级名
 *(无分隔符 / NUL、非 . / ..,且与列举同样排除 . / _ 前缀),否则 → null;目录 / manifest / main 不可用 → null。
 *
 * 快照一致性(P1):renderer 按列举时的 manifest(id / 权限 / 入口)激活,列举与激活之间插件可能被更新。
 * manifestHash 为列举项的令牌;读 main 前、后各复核当前 manifest 与令牌一致,不一致 → 抛
 * PLUGIN_MANIFEST_CHANGED(该插件激活失败;watcher 随后检测到 manifest 变化广播热重载)。
 */
export async function readPluginMainByDir(
  baseDir: string,
  name: string,
  manifestHash: string,
  opts?: { readonly inlineSourceMap?: boolean },
): Promise<string | null> {
  if (
    name.length === 0 ||
    name.length > PLUGIN_DIR_NAME_MAX_LEN ||
    name === '.' ||
    name === '..' ||
    name.includes('/') ||
    name.includes('\\') ||
    name.includes('\0') ||
    path.basename(name) !== name
  ) {
    return null;
  }
  const m = await readPluginManifestText(baseDir, name);
  if (m === null) return null;
  assertManifestUnchanged(m.manifestText, manifestHash, name);
  const main = await readPluginMainText(m.dir, m.manifestText);
  if (main === null) return null;
  const mainText = opts?.inlineSourceMap === true ? await inlinePluginSourceMap(m.dir, main.mainPath, main.text) : main.text;
  // 读 main 期间 manifest 可能被替换(原子更新整目录):复核,确保返回的 main 与令牌对应的 manifest 同期。
  const after = await readPluginManifestText(baseDir, name);
  if (after === null) return null;
  assertManifestUnchanged(after.manifestText, manifestHash, name);
  return mainText;
}

/** 语法检查子进程的时限;stderr 逐行流式解析,每行只留前 SYNTAX_LINE_HEAD_MAX 个字符、最多 SYNTAX_LINES_MAX 行。 */
const SYNTAX_CHECK_TIMEOUT_MS = 10_000;
const SYNTAX_LINE_HEAD_MAX = 1024;
const SYNTAX_LINES_MAX = 256;
const SYNTAX_MESSAGE_MAX = 512;

/** stderr 的一行:开头一段(找 `[stdin]:<行>` / `SyntaxError:`)+ 是否是 `^` 指示行及首个 `^` 的位置(整行流式统计)。 */
interface SyntaxStderrLine {
  head: string;
  /** 行未超过 SYNTAX_LINE_HEAD_MAX(head 即整行)。 */
  complete: boolean;
  /** 行内只有空白与 `^` 且至少一个 `^`(caret 指示行)。 */
  caretOnly: boolean;
  /** 首个 `^` 的下标(0 起;无 → -1)。 */
  firstCaret: number;
  length: number;
}

/**
 * `node --check` stderr 的流式解析器:不保留整行原文。长行(压缩成一行的打包产物)的出错行与 `^` 指示行可达数百 KiB,
 * 旧实现截在 64 KiB 后 `^` 行 / SyntaxError 行丢失,报成第 1 列或拿不到位置;这里逐字符统计,内存有界。
 */
export class SyntaxCheckStderr {
  private readonly lines: SyntaxStderrLine[] = [];
  private cur: SyntaxStderrLine | null = null;

  push(chunk: string): void {
    for (let i = 0; i < chunk.length; i += 1) {
      const ch = chunk[i]!;
      if (ch === '\n') {
        this.endLine();
        continue;
      }
      if (this.cur === null) {
        if (this.lines.length >= SYNTAX_LINES_MAX) return; // 行数上限:其余丢弃
        this.cur = { head: '', complete: true, caretOnly: true, firstCaret: -1, length: 0 };
      }
      const line = this.cur;
      if (line.length < SYNTAX_LINE_HEAD_MAX) line.head += ch;
      else line.complete = false;
      if (ch === '^') {
        if (line.firstCaret < 0) line.firstCaret = line.length;
      } else if (ch !== ' ' && ch !== '\t' && ch !== '\r') {
        line.caretOnly = false;
      }
      line.length += 1;
    }
  }

  private endLine(): void {
    if (this.lines.length >= SYNTAX_LINES_MAX) return;
    const line = this.cur ?? { head: '', complete: true, caretOnly: true, firstCaret: -1, length: 0 };
    if (line.head.endsWith('\r')) line.head = line.head.slice(0, -1);
    this.lines.push(line);
    this.cur = null;
  }

  /**
   * `[stdin]:<行>` / 出错行原文 / `^^^` 指示列 / 空行 / `SyntaxError: <消息>`。解析不出行号 → null。
   * 长行时两处会缺:Node 的 `^` 行最多约 1020 列(更靠后的位置只有空格、没有 `^`);子进程 stderr 是管道,超过 64 KiB 的输出
   * 在退出时丢失(SyntaxError 行跟在整行原文之后)。缺 `^` → 不给列号;缺 SyntaxError 行 → 消息为空(renderer 用 import 的报错)。
   */
  result(): IpcPluginSyntaxError | null {
    if (this.cur !== null) this.endLine();
    const lines = this.lines;
    const at = lines.findIndex((l) => l.complete && /^\[stdin\]:\d+$/.test(l.head));
    if (at < 0) return null;
    const messageLine = lines.find((l, i) => i > at && l.head.startsWith('SyntaxError: '));
    // 有 SyntaxError 行,或缺它但出错行原文是长行(后面的输出随管道截断丢失)才认作语法错误;别的输出 → null。
    if (messageLine === undefined && lines[at + 1]?.complete !== false) return null;
    const line = Number(lines[at]!.head.slice('[stdin]:'.length));
    if (!Number.isSafeInteger(line) || line < 1) return null;
    const caret = lines[at + 2];
    // 找不到 `^` 指示行(输出被截断 / 格式变了)→ 只给行号,不编造第 1 列。
    const column = caret !== undefined && caret.caretOnly && caret.firstCaret >= 0 ? caret.firstCaret + 1 : undefined;
    return {
      line,
      ...(column !== undefined ? { column } : {}),
      message: messageLine ? sliceCodeUnits(messageLine.head.slice('SyntaxError: '.length), SYNTAX_MESSAGE_MAX) : '',
    };
  }
}

/**
 * 按 ESM 语法检查源码,**不执行**(BDD: plugin-dev-experience):以 Node 模式起一个 Electron 子进程跑
 * `--input-type=module --check`(V8 只编译不求值,与 renderer 加载入口同一引擎),源码经 stdin 传入。
 * renderer 的 import() 对语法错误只给「Unexpected token '='」不带位置,这里补行列号。环境变量只给
 * ELECTRON_RUN_AS_NODE(不继承 NODE_OPTIONS 等,免注入 --require)。无语法错误 / 检查失败 / 超时 → null。
 */
export function checkModuleSyntax(
  source: string,
  opts: { readonly execPath?: string; readonly timeoutMs?: number } = {},
): Promise<IpcPluginSyntaxError | null> {
  return new Promise((resolve) => {
    const env: Record<string, string> = { ELECTRON_RUN_AS_NODE: '1' };
    if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot; // Windows 进程启动需要
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(opts.execPath ?? process.execPath, ['--input-type=module', '--check'], {
        env,
        stdio: ['pipe', 'ignore', 'pipe'],
        windowsHide: true,
      });
    } catch {
      resolve(null);
      return;
    }
    const stderr = new SyntaxCheckStderr();
    let settled = false;
    const finish = (value: IpcPluginSyntaxError | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      killWithGrace(child);
      finish(null);
    }, opts.timeoutMs ?? SYNTAX_CHECK_TIMEOUT_MS);
    timer.unref?.();
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => stderr.push(chunk));
    child.on('error', () => finish(null));
    child.on('close', (code) => finish(code === 0 ? null : stderr.result()));
    child.stdin?.on('error', () => {});
    child.stdin?.end(source);
  });
}

/** 整段 `node --check` stderr → 语法错误位置(同 SyntaxCheckStderr)。 */
export function parseSyntaxCheckOutput(stderr: string): IpcPluginSyntaxError | null {
  const parser = new SyntaxCheckStderr();
  parser.push(stderr);
  return parser.result();
}

/** 同时进行的语法检查子进程上限(超出 → 不诊断,返回 null;只在入口 import 报 SyntaxError 时才调用)。 */
const SYNTAX_CHECK_CONCURRENCY = 2;
let syntaxChecksInFlight = 0;

/** CHECK_MAIN_SYNTAX:按目录名 + manifest 令牌读入口(同 readPluginMainByDir 的全部校验)后做语法检查。 */
export async function checkPluginMainSyntax(
  baseDir: string,
  name: string,
  manifestHash: string,
): Promise<IpcPluginSyntaxError | null> {
  if (syntaxChecksInFlight >= SYNTAX_CHECK_CONCURRENCY) return null;
  syntaxChecksInFlight += 1;
  try {
    const text = await readPluginMainByDir(baseDir, name, manifestHash);
    return text === null ? null : await checkModuleSyntax(text);
  } finally {
    syntaxChecksInFlight -= 1;
  }
}

function assertManifestUnchanged(manifestText: string, manifestHash: string, name: string): void {
  if (pluginManifestHash(manifestText) !== manifestHash) {
    throw codedError(
      ERROR_CODES.PLUGIN_MANIFEST_CHANGED,
      `插件 manifest 在列举后已变更,拒绝激活: ${name}`,
    );
  }
}

const ENABLED_FILE = '_enabled.json';
// 边界(E85,E74 字段上限族 / 数据完整性):_enabled.json 读盘此前只校验 array-of-string,不校验
// id 格式/长度/数量。手工/旧版本残留的 1MiB JSON(E68 文件大小已封顶,但内可塞数十万短串或非法/
// 超长 id)能通过 array-of-string 校验 → readEnabledIds → new Set → PluginManager.init 放大 CPU/内存,
// 且 setEnabledId 的 RMW 把这些非法/超量 id 原样写回,绕过写 IPC schema 上限。读盘按写端同一契约
// canonicalize:仅保留 isSafePluginId(含长度上限 PLUGIN_ID_MAX_LEN)的 id、去重、数量≤MAX_PLUGIN_METADATA_KEYS。

/** _enabled.json 形态:string[];任一非字符串(上限内)→ null(整文件非法)。 */
function canonicalizeEnabledIds(json: unknown, markDropped: () => void = () => {}): string[] | null {
  if (!Array.isArray(json)) return null;
  // 边界(E206,E197-E199 有界迭代族-数组变体):类型校验并入 capped 循环,不先 json.every() 全量
  // 遍历 —— 畸形 _enabled.json 的海量短串否则在数量上限生效前被完整扫描(削弱数量上限防放大)。
  // 遇非字符串即判整文件非法(保持 every 的"任一非字符串→整文件非法",且早停不续扫)。
  // 边界(E85):按写端契约 canonicalize —— 合法 id(isSafePluginId + 长度上限)+ 去重 + 数量封顶。
  const seen = new Set<string>();
  const out = new Array<string>(Math.min(json.length, MAX_PLUGIN_METADATA_KEYS));
  let outCount = 0;
  let i = 0;
  for (const x of json) {
    i += 1;
    if (typeof x !== 'string') return null;
    if (!isSafePluginId(x)) {
      markDropped(); // 丢掉的条目下一次整表写入会从盘上抹掉 → 读端留 .corrupt(重复 id 只是去重,不算)
      continue;
    }
    if (seen.has(x)) continue;
    seen.add(x);
    out[outCount] = x;
    outCount += 1;
    if (outCount >= MAX_PLUGIN_METADATA_KEYS) {
      if (i < json.length) markDropped();
      break;
    }
  }
  out.length = outCount;
  return out;
}

export async function readEnabledIds(baseDir: string): Promise<string[]> {
  // 数据安全:区分「缺文件」与「损坏/IO 错误」(与 readPermissions/readAllPathScopes 同型)。
  // 仅 ENOENT 是首次启动 → []。EACCES/EIO 等读错误是「当前态未知」,不能当空列表 —— 否则
  // setEnabledId 基于 [] 做 RMW 写回,抹掉其它已启用插件。抛出 → setEnabledId 中止写;READ_ENABLED 侧
  // 经 host.readEnabledIds 抛出(见 plugins-host),init 降级为不激活任何插件。
  // 损坏 / 形态不合法 → [](既有契约);.corrupt 快照已由读取底层留存 —— setEnabledId 随后以空集合 RMW 会覆盖原文件。
  const r = await readPluginMetadataJson(path.join(baseDir, ENABLED_FILE), canonicalizeEnabledIds);
  return r.kind === 'ok' ? r.value : [];
}

export async function writeEnabledIds(
  baseDir: string,
  ids: readonly string[],
): Promise<void> {
  const file = path.join(baseDir, ENABLED_FILE);
  assertPluginKeyCountWithinLimit(ids.length, file);
  await fs.mkdir(baseDir, { recursive: true });
  // 数据安全:与 writePermissions / writePluginPathScopes 同族 —— 裸 writeFile 截断窗口
  // 会留半截 JSON,readEnabledIds 损坏即降级 [] → 重启后所有插件被禁用。atomicWriteJson
  // 已导入,原子写成本为零,三个持久化写入口统一(原「列表小不投资 atomic」理由已不成立)。
  await atomicWriteJsonCapped(file, ids, METADATA_MAX_BYTES, FOLLOW_SYMLINK);
}

// _enabled.json 的 read-modify-write 主进程全局串行链。
// 数据安全(复查 P1):此前 RMW 在 renderer 的 PluginManager 内做,串行锁是
// per-PluginManager 实例;每个窗口各有自己的 PluginManager(main-app.ts),两个窗口
// 同时 enable/disable 不同插件时各读旧集合、整表写回,后写者覆盖先写者 → 某插件启用
// 状态重启后丢失(跨窗口 lost update)。把 RMW 收口到 main 端单条 Promise 链(镜像
// permissionsWriteQueue / pathScopesWriteQueue),renderer 改传 delta(id, enabled)。
const enabledWriteQueue = createSerialQueue();

/**
 * 启用/禁用单个插件 id(主进程全局串行 delta 写)。
 * enabled=true → 加入集合;false → 移除。读改写在同一链内原子完成,跨窗口无 lost update。
 */
export function setEnabledId(
  baseDir: string,
  id: string,
  enabled: boolean,
): Promise<void> {
  return enabledWriteQueue.run(async () => {
    const current = await readEnabledIds(baseDir);
    const ids = new Set(current);
    const hasId = ids.has(id);
    if (enabled) {
      if (hasId) return;
      ids.add(id);
    } else {
      if (!hasId) return;
      ids.delete(id);
    }
    await writeEnabledIds(baseDir, [...ids]);
  });
}

// ── v4.2 权限决策持久化 ─────────────────────────────────

const PERMISSIONS_FILE = '_permissions.json';
// 边界(E87,E85/E86 数据完整性族 / E5 时间戳):_permissions.json 读盘按写端 + 业务枚举 canonicalize。
// permission 必须是 PERMISSION_KEYS 成员(否则 PERM_LABEL_KEYS[perm]=undefined 渲染崩),decidedAt 必须
// finite(1e400 经 JSON.parse=Infinity 但 typeof 仍 number,同 E5)。每插件 decisions 数 + plugin key 数
// 封顶(上限来自共享的 PERMISSION_RECORD_LIMITS,读写两端同一口径)。
const MAX_DECISIONS_PER_PLUGIN = PERMISSION_RECORD_LIMITS.DECISIONS_PER_PLUGIN_MAX;

// 单条 decision / scope 的形态判定取 shared 单一来源(与 renderer 读端、IPC schema 同一规则)。
const isDecision = isIpcPermissionDecision;

/**
 * 边界(E207,E206/E197-E199 有界迭代族):"上限内全有效、凑满即停"的有界校验。按序校验数组元素:
 *  - 凑满 max(收集到 max 个)→ 立即 break,**不再校验其余**(有界,挡畸形超长数组在 cap 前被 .every 全扫);
 *  - 上限内任一非法 → 返 null(保留旧 `.every(isValid)` 的"任一非法→整组丢弃"契约,见对象形态 decisions
 *    非法→pluginId 跳过的测试)。
 * 仅"非法项落在 max 之后"的病态边界从"整组丢弃"变为"保留前 max 个"(可接受;真实数据远小于 cap)。
 */
function cappedAllValid<T>(
  arr: readonly unknown[],
  isValid: (x: unknown) => x is T,
  max: number,
): T[] | null {
  let out: T[] | null = null;
  let outCount = 0;
  for (const x of arr) {
    if (outCount >= max) break;
    if (!isValid(x)) return null;
    out ??= new Array<T>(Math.min(arr.length, max));
    out[outCount] = x;
    outCount += 1;
  }
  if (out === null) return [];
  out.length = outCount;
  return out;
}

/**
 * 边界(E208,E207 filter 语义对偶):"收集合法项、跳过非法、凑满即停"的有界 filter+cap。与 cappedAllValid
 * 的区别:非法项**跳过**(不丢整组),收集到 max 个合法项即 break。替代 `arr.filter(isValid).slice(0, max)`
 * —— 后者先 filter 全量扫描 + 物化全部合法项再 slice,畸形超长数组在 cap 前被完整遍历。
 */
function collectValidCapped<T>(
  arr: readonly unknown[],
  isValid: (x: unknown) => x is T,
  max: number,
): T[] {
  return collectMappedValidCapped(arr, isValid, (x) => x, max);
}

function collectMappedValidCapped<T, U>(
  arr: readonly unknown[],
  isValid: (x: unknown) => x is T,
  mapValid: (x: T) => U,
  max: number,
): U[] {
  let out: U[] | null = null;
  let outCount = 0;
  for (const x of arr) {
    if (outCount >= max) break;
    if (isValid(x)) {
      out ??= new Array<U>(Math.min(arr.length, max));
      out[outCount] = mapValid(x);
      outCount += 1;
    }
  }
  if (out === null) return [];
  out.length = outCount;
  return out;
}

function pathScopesEqual(
  a: readonly IpcPathScope[] | undefined,
  b: readonly IpcPathScope[],
): boolean {
  return (
    a !== undefined &&
    arraysEqual(a, b, (left, right) => left.path === right.path && left.mode === right.mode)
  );
}

function permissionDecisionsEqual(
  a: readonly IpcPermissionDecision[],
  b: readonly IpcPermissionDecision[],
): boolean {
  return arraysEqual(
    a,
    b,
    (left, right) =>
      left.permission === right.permission &&
      left.granted === right.granted &&
      left.decidedAt === right.decidedAt,
  );
}

/** _permissions.json 形态:顶层 plain object(否则 null);按写端 + 业务枚举 canonicalize 每条 plugin 记录。 */
function canonicalizePermissions(json: unknown, markDropped: () => void = () => {}): IpcPermissionsMap | null {
  if (!isPlainRecord(json)) return null;
  const out: Record<string, IpcPermissionRecord> = {};
  let keyCount = 0;
  // 边界(E199,E197/E198 同族有界迭代):for...in 单次惰性遍历,不先 Object.entries 把被污染数据文件
  // 的所有 plugin key 全量物化(再 break=上限失效)。E68 raw-size cap 是 backstop,但其内仍可塞大量短 key。
  for (const pid in json) {
    if (!Object.prototype.hasOwnProperty.call(json, pid)) continue;
    const value = json[pid];
    // 边界(E87):读盘按写端契约 canonicalize —— 非法/超长 plugin key 跳过、key 数封顶。
    if (!isSafePluginId(pid)) {
      markDropped();
      continue;
    }
    if (keyCount >= MAX_PLUGIN_METADATA_KEYS) {
      markDropped();
      break;
    }
    let rec: IpcPermissionRecord | null = null;
    // 边界(E207,E206 同族):用 cappedAllValid 有界校验,替代 `value.every(isDecision)`(在 slice 前
    // 全量扫描数组)+ isPermissionRecordObject 的 `.every`。凑满上限即停,上限内任一非法 → 整条丢弃。
    if (Array.isArray(value)) {
      // 旧数组形态:capped 校验 decisions(上限内任一非法 → null → 整条 plugin 记录丢弃)
      rec = cappedAllValid(value, isDecision, MAX_DECISIONS_PER_PLUGIN);
      // 超上限被截掉的决策下一次整表写入会从盘上抹掉 → 留 .corrupt(同 path-scopes 的截断)
      if (rec !== null && rec.length < value.length) markDropped();
    } else if (value !== null && typeof value === 'object') {
      // 新 { decisions, pathScopes? } 形态:decisions 必为数组且上限内全合法;pathScopes 同理(若存在)
      const o = value as Record<string, unknown>;
      // 记录重建成 { decisions, pathScopes },本版本不认识的字段(更新版本写入)会被丢掉 → 留 .corrupt
      for (const k in o) {
        if (k !== 'decisions' && k !== 'pathScopes' && Object.prototype.hasOwnProperty.call(o, k)) {
          markDropped();
          break;
        }
      }
      if (Array.isArray(o.decisions)) {
        const decisions = cappedAllValid(o.decisions, isDecision, MAX_DECISIONS_PER_PLUGIN);
        if (decisions !== null && decisions.length < o.decisions.length) markDropped();
        if (decisions !== null) {
          if (o.pathScopes === undefined) {
            rec = { decisions };
          } else if (Array.isArray(o.pathScopes)) {
            const pathScopes = cappedAllValid(
              o.pathScopes,
              isIpcPathScope,
              MAX_PERSISTED_SCOPES_PER_PLUGIN,
            );
            if (pathScopes !== null && pathScopes.length < o.pathScopes.length) markDropped();
            if (pathScopes !== null) rec = { decisions, pathScopes };
          }
        }
      }
    }
    if (rec !== null) {
      out[pid] = rec;
      keyCount += 1;
    } else {
      markDropped();
    }
  }
  return out;
}

export async function readPermissions(
  baseDir: string,
): Promise<IpcPermissionsMap> {
  // 数据安全:区分「缺文件」与「损坏/IO 错误」(与 readAllPathScopes #12 同型)。只有
  // ENOENT 是首次启动 → {}。EACCES/EIO 等读错误是「当前态未知」,不能当空表 —— 否则
  // 写入方基于 {} 做整表 RMW,抹掉其它 plugin 已落盘的授权决策。抛出 →
  // mutatePluginPermissions / uninstall 在删/写前中止,renderer 经 safeHandle 降级。
  // JSON 损坏 / 形态不合法 → {}(既有契约,见 plugins-service.spec「JSON 损坏 → {}」);.corrupt 快照已由
  // 读取底层留存 —— 写入方随后以空表 RMW 会覆盖原文件。
  const r = await readPluginMetadataJson(
    path.join(baseDir, PERMISSIONS_FILE),
    canonicalizePermissions,
  );
  return r.kind === 'ok' ? r.value : {};
}

export async function writePermissions(
  baseDir: string,
  data: IpcPermissionsMap,
): Promise<void> {
  const file = path.join(baseDir, PERMISSIONS_FILE);
  assertPluginKeyCountWithinLimit(Object.keys(data).length, file);
  await fs.mkdir(baseDir, { recursive: true });
  // 数据安全(复查 P1):裸 writeFile('w') 先截断再写,ENOSPC/进程被杀/写中断会把
  // 整张授权表留成空/半截 JSON → 重启 readPermissions 按既有契约把损坏 JSON 降级为 {},
  // 所有 plugin 授权决策丢失。改 temp+fsync+rename 原子写:rename 前原文件始终完好,
  // 写失败也不动原文件(与 writeEnabledIds / writePluginPathScopes 同族修复)。
  await atomicWriteJsonCapped(file, data, METADATA_MAX_BYTES, FOLLOW_SYMLINK);
}

// 同文件 read-modify-write 串行化,防多窗口/并发授权互相覆盖(镜像
// pathScopesWriteQueue / pluginMutationLocks 思路)。
const permissionsWriteQueue = createSerialQueue();

/**
 * 删除某 plugin 在 `_permissions.json` 里的条目(卸载用,避免重装继承旧授权)。与 mutatePluginPermissions 走同一条
 * 串行链做 read-modify-write:只动该 id,保留其它 id 已落盘内容;条目不存在 → 不触盘。非法 id 忽略。
 */
export function removePluginPermissions(baseDir: string, id: string): Promise<void> {
  return permissionsWriteQueue.run(async () => {
    if (!isSafePluginId(id)) return;
    const all = { ...(await readPermissions(baseDir)) };
    if (!Object.hasOwn(all, id)) return;
    delete all[id];
    await writePermissions(baseDir, all);
  });
}

/**
 * 终审 P1:按**权限项**增量变更单个 plugin 的授权记录。此前 renderer 基于本窗口缓存算出整条记录发来覆盖写,
 * 别的窗口已撤销的权限会被陈旧窗口的下一次保存写回。改为在同一串行写链内读当前落盘记录、只替换/清除
 * mutation 涉及的项,其它决策与 pathScopes 原样保留。返回合并后的记录(条目被删 → null),供 renderer 作缓存。
 *
 * 终审 P1(卸载后仍可授权):插件目录不存在(已卸载 / 未安装)→ 抛 NOT_INSTALLED、不写盘。否则别的窗口在
 * 卸载后点了旧授权弹窗的「授权」会把授权写回,同 id 重装继承。整段纳入同 id mutation 锁(与 uninstallPlugin
 * 互斥):卸载在「清 _permissions → 删目录」之间时,本写入要么在卸载前完成(随后被清),要么等卸载完成后被拒。
 */
export function mutatePluginPermissions(
  baseDir: string,
  id: string,
  mutation: IpcPermissionMutation,
): Promise<IpcPermissionRecord | null> {
  if (!isSafePluginId(id)) return Promise.resolve(null);
  return withInstalledPluginLock(baseDir, id, () =>
    permissionsWriteQueue.run(() => mutatePluginPermissionsQueued(baseDir, id, mutation)),
  );
}

async function mutatePluginPermissionsQueued(
  baseDir: string,
  id: string,
  mutation: IpcPermissionMutation,
): Promise<IpcPermissionRecord | null> {
  const all = { ...(await readPermissions(baseDir)) };
  // 只认自有属性:插件 id `constructor` 合法,普通对象上 all['constructor'] 会命中 Object 构造函数。
  const existing = ownValue(all, id);
  const decisions = recordDecisions(existing);
  const scopes = recordPathScopes(existing);

  let next: IpcPermissionDecision[];
  if (mutation.kind === 'set') {
    const replaced = new Set(mutation.perms);
    const decidedAt = Date.now();
    next = decisions.filter((d) => !replaced.has(d.permission));
    for (const permission of replaced) {
      next.push({ permission, granted: mutation.granted, decidedAt });
    }
    // 与写端同一上限(超出的旧项丢弃,保证读回一致)。
    if (next.length > MAX_DECISIONS_PER_PLUGIN) next = next.slice(-MAX_DECISIONS_PER_PLUGIN);
  } else {
    next = decisions.filter((d) => d.granted);
  }

  if (next.length === 0 && (scopes === undefined || scopes.length === 0)) {
    if (existing === undefined) return null; // 无变化,不为删空条目而触盘
    delete all[id];
    await writePermissions(baseDir, all);
    return null;
  }
  const record: IpcPermissionRecord =
    scopes === undefined ? next : { decisions: next, pathScopes: scopes };
  // scopes 取自 existing,不会变;只有决策变了、或旧记录是不带 pathScopes 的对象形态(归一成数组)才写。
  const unchanged =
    existing !== undefined &&
    (Array.isArray(existing) || scopes !== undefined) &&
    permissionDecisionsEqual(decisions, next);
  if (!unchanged) {
    all[id] = record;
    await writePermissions(baseDir, all);
  }
  return record;
}

// ── path-scope 持久化(plugin-fs 授权跨重启保留)──────────────
//
// 设计:与决策(_permissions.json,renderer 写)分文件,由主进程独占读写
// `_plugin-path-scopes.json`,规避跨进程并发覆盖。grant 时由 request-scope handler
// 写入;冷启动由 handler 读回水合进 PathScopeRegistry;uninstall 连同 id 一并清除
// (防同 id 重装继承旧 scope,与 _permissions.json 清理对称)。

const PATH_SCOPES_FILE = '_plugin-path-scopes.json';
// 边界(E86,E85/E74 数据完整性族):_plugin-path-scopes.json 读盘按写端契约 canonicalize。
// 手工/旧残留的 1MiB 元数据可塞大量非法 key / 超长 path / 超量 scope 通过既有「value 是数组 +
// isIpcPathScope」校验,进 readPluginPathScopes→hydrate→mergeScopes 前先构造整表,且
// writePluginPathScopes 的 RMW 会把其它非法/超量 plugin 条目原样写回(绕过写端契约)。
const MAX_PERSISTED_SCOPES_PER_PLUGIN = PERMISSION_RECORD_LIMITS.PATH_SCOPES_PER_PLUGIN_MAX; // 对齐 PathScopeRegistry MAX_SCOPES_PER_PLUGIN(E81)

/**
 * scopes 文件 JSON 解析失败或形态不合法(已存 .corrupt 快照)。与 IO 错误区分:损坏文件的读端恒降级 [],
 * 不会被同 id 重装继承,卸载清理遇到它可放行;IO 错误(EACCES/EMFILE 等)可能是暂时的,
 * 之后读回旧 scope → 卸载必须中止。
 */
class PathScopesCorruptError extends Error {}

/** _plugin-path-scopes.json 形态:顶层 plain object(否则 null);按写端契约 canonicalize。 */
function canonicalizePathScopes(
  json: unknown,
  markDropped: () => void = () => {},
): Record<string, IpcPathScope[]> | null {
  if (!isPlainRecord(json)) return null;
  const out: Record<string, IpcPathScope[]> = {};
  let keyCount = 0;
  // 边界(E199,E197/E198 同族有界迭代):for...in 单次惰性遍历,不先 Object.entries 全量物化(readPermissions 同步修)。
  for (const pid in json) {
    if (!Object.prototype.hasOwnProperty.call(json, pid)) continue;
    const value = json[pid];
    // 边界(E86):读盘按写端契约 canonicalize —— 非法/超长 key 跳过(防注入畸形 key + 元数据放大),
    // key 数封顶。isSafePluginId 与 writePluginPathScopes 写端门控一致。
    // 丢掉的条目下一次整表写入会从盘上抹掉 → 读端留 .corrupt(同 _permissions.json)
    if (!isSafePluginId(pid) || !Array.isArray(value)) {
      markDropped();
      continue;
    }
    if (keyCount >= MAX_PLUGIN_METADATA_KEYS) {
      markDropped();
      break;
    }
    // 边界(E86):scope 经 isIpcPathScope(含 path 长度上限)过滤,且每插件 scope 数封顶
    //(对齐 PathScopeRegistry 上限,防整表在 hydrate 前放大 + RMW 写回超量)。
    // 边界(E208,E206/E207 有界迭代族):collectValidCapped 凑满 MAX 即停,不先 filter 全量扫描+物化再 slice
    //(畸形 _plugin-path-scopes.json 单 plugin 塞大量 scope 否则冷启动水合时被完整遍历)。
    const scopes = collectValidCapped(value, isIpcPathScope, MAX_PERSISTED_SCOPES_PER_PLUGIN);
    if (scopes.length < value.length) markDropped();
    if (scopes.length > 0) {
      out[pid] = scopes;
      keyCount += 1;
    }
  }
  return out;
}

async function readAllPathScopes(
  baseDir: string,
): Promise<Record<string, IpcPathScope[]>> {
  const file = path.join(baseDir, PATH_SCOPES_FILE);
  // 数据安全:必须区分「缺文件」(正常空表)与「损坏/IO 错误」(当前态未知)。此前两者
  // 都 catch→{},而 writePluginPathScopes 基于此做整表 RMW → 文件临时损坏时任意 plugin
  // grant/uninstall 会以空表覆盖,抹掉其它 plugin 已持久化的 scope。IO 错误 / too-large 由读取底层透传;
  // JSON 损坏与形态不合法同一处理:.corrupt 快照已留,抛错让写入中止(磁盘保留)、水合读降级 [](见 readPluginPathScopes)。
  const r = await readPluginMetadataJson(file, canonicalizePathScopes);
  if (r.kind === 'missing') return {};
  if (r.kind === 'corrupt') {
    throw new PathScopesCorruptError(
      `path-scopes file ${r.reason === 'json' ? 'corrupt' : 'malformed'}: ${file}`,
    );
  }
  return r.value;
}

/** 读取单个 plugin 上次会话持久化的 path scope(canonical);无则空数组。 */
export async function readPluginPathScopes(
  baseDir: string,
  id: string,
): Promise<IpcPathScope[]> {
  try {
    const all = await readAllPathScopes(baseDir);
    return ownValue(all, id) ?? [];
  } catch {
    // 损坏/IO 错误 → 本次冷启动不水合该 scope(插件会重新请求授权),fail-safe 降级。
    return [];
  }
}

// 同文件 read-modify-write 串行化,防并发 grant 互相覆盖(镜像 pluginMutationLocks 思路)。
const pathScopesWriteQueue = createSerialQueue();

/**
 * 持久化单个 plugin 的全部已授 path scope(覆盖式)。空数组 → 删除该 id 条目。
 * 非法 id 直接忽略(防注入畸形 key)。写入串行化避免并发 grant 互踩。
 */
export function writePluginPathScopes(
  baseDir: string,
  id: string,
  scopes: readonly IpcPathScope[],
): Promise<void> {
  return pathScopesWriteQueue.run(async () => {
    if (!isSafePluginId(id)) return;
    const all = await readAllPathScopes(baseDir);
    // 边界(E249,E247 兄弟入口):service 层写端按 MAX_PERSISTED_SCOPES_PER_PLUGIN 有界收集,与
    // readAllPathScopes 同步。此前裸 .filter().map() 无数量上限 —— exported service 入口可被进程内/未来
    // 调用绕过 PERMISSION_RECORD_LIMITS.PATH_SCOPES_PER_PLUGIN_MAX(256),写超量 scope 落盘成功但 readAllPathScopes 只读回前 256 →
    // 写成功重启读回丢数据 + 全量物化卡顿。collectValidCapped 凑满 MAX 即停(E247)。
    const normalized = collectMappedValidCapped(
      scopes,
      isIpcPathScope,
      (s) => ({ path: s.path, mode: s.mode }),
      MAX_PERSISTED_SCOPES_PER_PLUGIN,
    );
    if (normalized.length === 0) {
      if (!Object.hasOwn(all, id)) return; // 无变化,不为删除空条目而触盘
      delete all[id];
    } else {
      if (pathScopesEqual(ownValue(all, id), normalized)) return;
      all[id] = normalized;
    }
    const file = path.join(baseDir, PATH_SCOPES_FILE);
    assertPluginKeyCountWithinLimit(Object.keys(all).length, file);
    await fs.mkdir(baseDir, { recursive: true });
    // 数据安全:同 writePermissions —— 裸 writeFile 截断窗口会留半截 JSON,
    // readAllPathScopes 损坏即抛 → 水合降级 [],已授 path scope 丢失。原子写。
    // 字节上限与读端同一常量(METADATA_MAX_BYTES):插件可申请超长但不存在的路径,数次授权即可撑过 1MiB;写出超限
    // 文件后每次读取都抛 → 所有插件 scope 水合降级为空、任何插件卸载都中止,且不自愈。
    await atomicWriteJsonCapped(file, all, METADATA_MAX_BYTES, FOLLOW_SYMLINK);
  });
}

// ── v4.5 git URL 安装 ──────────────────────────────────

// 同 id 主进程 mutation 串行化:install / update / uninstall 共用,防同插件目录的并发写互相踩
// (审计 #5)。race(R107):卸载此前不走此锁 → 一个窗口卸载、另一窗口安装/更新同 id 时,卸载的
// rm(targetDir) 可能删掉刚 rename 就位的新版本,或清掉新安装应保留的元数据 →「安装成功但插件消失/
// 状态不一致」。把卸载也纳入同一 per-id 锁,故从 withInstallLock 改名 withPluginMutationLock。
// race(R101):排空回收收口到共享 runSerialPerKey(原 inline 副本漏删 key → Map 随用过的 id 单调
// 增长内存泄漏)。
const pluginMutationLocks = new Map<string, Promise<unknown>>();
function withPluginMutationLock<T>(
  id: string,
  fn: () => Promise<T>,
): Promise<T> {
  return runSerialPerKey(pluginMutationLocks, id, fn);
}

/**
 * 卸载插件:rm -rf baseDir/<id>/,顺手清 _enabled.json 和 _permissions.json
 * 中可能残留的 id。
 *
 * - id 不合法 → 抛 INVALID_ID
 * - 目录不存在 → 抛 NOT_INSTALLED
 * - rm 失败 → 抛 RM_FAILED
 */
export async function uninstallPlugin(
  baseDir: string,
  id: string,
): Promise<void> {
  // 必须用 isSafePluginId(显式拒纯点段 `.`/`..`),不能用裸正则 `^[a-z0-9._-]+$`:
  // 后者放行 `..` → path.join(baseDir,'..') 解析到 baseDir 父目录 → rm -rf 父目录
  // (recursive+force)= 灾难性数据丢失/路径穿越。install 侧(manifest.id)已用 isSafePluginId,
  // uninstall 此前漏改(helper 未传播到兄弟入口)。
  if (!isSafePluginId(id)) {
    throw codedError(ERROR_CODES.INVALID_ID, `非法 plugin id: ${id}`);
  }
  // race(R107):卸载全段(access → 元数据清理 → rm)纳入同 id 主进程 mutation 锁,与 installFromGit
  // 的 swap(access → rename 就位)互斥串行。否则跨窗口「卸载 vs 安装/更新同 id」交错:卸载的
  // rm(targetDir) 可能删掉刚 rename 就位的新版本,或清掉新安装应保留的元数据 → 安装成功却插件消失/
  // 状态不一致。id 校验廉价、无副作用,放锁外。
  return withInstalledPluginLock(baseDir, id, async () => {
    const targetDir = path.join(baseDir, id);
    // 数据安全(P1):先清「会抛的」持久化元数据,**再**删目录(fail-fast)。旧顺序
    // 先删目录后清元数据,若清理抛错(如 writePluginPathScopes 在 scopes 文件损坏时抛 —— 见
    // #12)会留下「目录已删但卸载 reject」的半提交:PluginManager.uninstall 不 entries.delete,
    // 重试又因目录缺失走 NOT_INSTALLED → 卡死不可重试。改为元数据清理在前,任一失败在删目录
    // 前抛出 → 卸载可整体重试(清理幂等),不留半提交。

    // 清 _enabled.json 中的 id(防止 reload 复活已删插件)。数据安全(P1):必须走
    // setEnabledId 的全局串行链 —— 此前手写 readEnabledIds→filter→writeEnabledIds 绕过
    // enabledWriteQueue,与跨窗口 enable/disable 并发时用旧快照整表写回 → 丢别窗口刚启用
    // 的插件,或被并发 enable 写回旧 id(重装继承已启用)。delta 写在链内 RMW、仍在删目录前。
    await setEnabledId(baseDir, id, false);

    // 清 _permissions.json 中的 id(避免重装继承旧授权)。数据安全:与上方 enabled 同理必须走
    // removePluginPermissions 的全局串行链(链内 RMW 删除该 id 条目,不存在则不触盘)——
    // 此前手写 readPermissions→delete→writePermissions 整表写绕过 permissionsWriteQueue,与跨窗口
    // 并发 grant/deny 交错时用旧快照写回 → 抹掉别的插件刚落盘的授权(enabled 修了、这里漏了)。
    await removePluginPermissions(baseDir, id);

    // 清 _plugin-path-scopes.json 中的 id(避免重装继承旧 path scope,与上方对称)。
    // 仅「文件已损坏」放行:损坏文件本就不会被同 id 重装继承(readPluginPathScopes 损坏降级 []),
    // 避免一个损坏文件永久卡住所有卸载(.corrupt 快照已由 readAllPathScopes 留存)。其余失败
    //(原子写 ENOSPC、读盘 IO 错误)fail-closed:旧 scope 仍在盘上,若照删目录,同 id 重装会水合
    // 旧 scope → covers() 静默授权、不弹窗 → 新代码继承旧目录读写授权。故删目录前中止,可整体重试。
    try {
      await writePluginPathScopes(baseDir, id, []);
    } catch (err) {
      if (!(err instanceof PathScopesCorruptError)) {
        throw codedError(
          ERROR_CODES.PATH_SCOPE_CLEANUP_FAILED,
          `path scope 授权清理失败,未卸载: ${id}: ${errorMessage(err)}`,
        );
      }
      console.warn(`[uninstall] path-scope cleanup skipped (corrupt scopes file): ${id}`, err);
    }

    // 元数据已清,最后删目录。失败 → RM_FAILED,可整体重试(上面清理幂等)。
    try {
      await rm(targetDir, { recursive: true, force: true });
    } catch (err) {
      throw codedError(ERROR_CODES.RM_FAILED, `删除失败: ${errorMessage(err)}`);
    }
  });
}

/**
 * 授权弹窗「授权」后的 path scope 持久化入口(plugin-fs persistScopes 走这里,不直接 writePluginPathScopes)。
 *
 * 安全(卸载交错):uninstallPlugin 先清 _plugin-path-scopes.json 再 rm 目录,卸载返回后才撤内存 token。
 * 间隙里另一窗口挂着的授权弹窗被点「授权」→ token 仍 active → 直接写盘会把 scope 写回,同 id 重装从磁盘
 * 水合继承旧授权。与 mutatePluginPermissions 同法:纳入同 id mutation 锁(与卸载互斥),锁内确认插件目录仍在:
 * 要么在卸载前写入(随后被卸载清掉),要么等卸载完成后因目录缺失被拒(NOT_INSTALLED,调用方 best-effort 吞掉)。
 * 授权弹窗只针对已安装插件,目录缺失即拒不影响正常授权。
 */
export function persistPluginPathScopesIfInstalled(
  baseDir: string,
  id: string,
  scopes: readonly IpcPathScope[],
): Promise<void> {
  if (!isSafePluginId(id)) return Promise.resolve();
  return withInstalledPluginLock(baseDir, id, () => writePluginPathScopes(baseDir, id, scopes));
}

/**
 * 在同 id mutation 锁内(与安装 / 更新 / 卸载互斥)确认插件目录仍在,再执行 fn;目录缺失 → NOT_INSTALLED,fn 不执行。
 * 给「只应作用于已安装插件」的迟到写入用(path scope 持久化、plugin-data 的 saveData):要么落在卸载之前
 * (随后被卸载清掉),要么等卸载完成后因目录缺失被拒 —— 不会在卸载 rm 之后把东西写回去。调用方须先校验 id 形态。
 */
export function withInstalledPluginLock<T>(baseDir: string, id: string, fn: () => Promise<T>): Promise<T> {
  return withPluginMutationLock(id, async () => {
    try {
      await fs.access(path.join(baseDir, id));
    } catch {
      throw codedError(ERROR_CODES.NOT_INSTALLED, `插件未安装: ${id}`);
    }
    return fn();
  });
}

/** 插件数据文件名(plugin-data-store.service 写在安装目录里)。 */
const PLUGIN_DATA_FILE = 'data.json';

/**
 * dir 是否是 plugin-data 留下的残留目录:没有 manifest.json,且里面只有 data.json 及其附属文件(`.lock` 锁目录、
 * `.corrupt` 快照、原子写的 `.data.json.*.tmp`)。旧版本里卸载后迟到的 saveData 会 `mkdir -p` 把目录建回来,
 * 留下这种目录:不被列出(UI 无卸载入口),却让同 id 安装永远 EEXIST。安装时在锁内识别并清掉(自愈)。
 * 判定从严:含任何其它条目(用户手放的文件等)或无法确认 → false,照旧按「已存在」处理,不删。
 */
async function isPluginDataResidueDir(dir: string): Promise<boolean> {
  try {
    if (!(await fs.lstat(dir)).isDirectory()) return false;
    const names = await fs.readdir(dir);
    return names.every((name) => name.startsWith('data.json') || name.startsWith('.data.json.'));
  } catch {
    return false;
  }
}

// 仅允许 https(去掉 git://明文无认证、ssh://可被指向内网做 SSRF/探测)。
function startsWithHttpsScheme(url: string): boolean {
  return startsWithAsciiIgnoreCase(url, 'https://');
}
const GIT_CLONE_TIMEOUT_MS = 60_000;
// 安全:插件仓库 clone 的体积 / 文件数上限。此前只有 60s 超时:恶意仓库放高压缩比巨型 blob,60s 内即可写满磁盘
//(超时后才 kill 并删临时目录)。clone 期间每 PLUGIN_CLONE_POLL_MS 有界统计临时目录(含 .git)的逻辑字节数与
// 条目数,任一超限即终止 git、等其退出后删临时目录,报 PLUGIN_REPO_TOO_LARGE;clone 在两次轮询之间完成的,
// 检出后再复查一次。上限远超现实插件仓库(浅克隆,插件 bundle 通常 < 10MiB / 数百文件)。
export const PLUGIN_CLONE_MAX_BYTES = 200 * 1024 * 1024;
export const PLUGIN_CLONE_MAX_ENTRIES = 20_000;
const PLUGIN_CLONE_POLL_MS = 500;
// 边界(E62,E1/E61 累积缓冲族):runGit 的 git 子进程 stderr 此前 `stderr += String(d)` 无限累积,
// 失败时整段拼进 Error message。恶意/异常远端或协议错误可产生超大 stderr → main 内存膨胀 + 巨大
// 错误串传到 renderer/UI。stderr 累积上限 64KB(保留前 64KB,git 的 fatal 行通常在前部),超限停止
// 追加并标记截断;**不 kill 子进程**——git clone 进度本就走 stderr,大仓库进度可合法 >64KB,kill
// 会误伤合法克隆;只 bound 内存。失败 message 只带截断摘要 + 标记。
const MAX_GIT_STDERR_BYTES = 64 * 1024;
// 安全:用户全局 ~/.gitconfig 常有 `git lfs install` 写入的 filter.lfs.*(GIT_CONFIG_NOSYSTEM 不屏蔽全局)。
// 被攻破的插件仓库放 `.lfsconfig`(lfs.url=内网 / 127.0.0.1 地址)+ LFS 指针文件,clone 检出时 git-lfs 即向
// 任意地址发请求(GIT_ALLOW_PROTOCOL 管不到 git-lfs 自身 HTTP),且发生在用户启用 / 授权插件之前。
// 命令行作用域置空 lfs 驱动(空命令 = 不运行该过滤器)并取消 required,再加 GIT_LFS_SKIP_SMUDGE=1 兜底。
// 代价:依赖 Git LFS 的插件仓库检出得到的是指针文件 —— 插件 bundle 依赖 LFS 视为不支持。
const PLUGIN_CLONE_GIT_CONFIG: readonly (readonly [string, string])[] = [
  ['filter.lfs.process', ''],
  ['filter.lfs.smudge', ''],
  ['filter.lfs.required', 'false'],
];

export interface InstallFromGitOptions {
  /** true:原子覆盖已装版本(更新)。 */
  readonly overwrite?: boolean;
  /**
   * clone 指定分支(marketplace entry.branch)。版本检查读的是该分支的 manifest,clone 须同源,
   * 否则装到默认分支代码(可能降级)却报成功。缺省 = 远端默认分支(行为不变)。
   */
  readonly branch?: string;
  /**
   * 期望的 manifest.id(marketplace entry.id)。不一致 → PLUGIN_ID_MISMATCH 不落地:防 index 条目
   * 指向另一身份的仓库(装成别的 id / 覆盖别的插件 / 更新检查错配)。校验放 main 侧防 renderer 绕过。
   */
  readonly expectedId?: string;
  /**
   * 当前应用版本(生产由 IPC 传 app.getVersion())。给出时按 renderer 列举同一准入(admitManifestVersion)
   * 校验 minLMVersion,不兼容 → PLUGIN_INCOMPATIBLE,在覆盖目标之前中止(旧版原样保留)。
   */
  readonly appVersion?: string;
}

/**
 * 从 git URL clone 到临时目录,验 manifest.json,把整个目录复制到
 * baseDir/<manifest.id>/。已存在 → 抛 EEXIST 让调用方提示用户。
 */
export async function installFromGit(
  gitUrl: string,
  baseDir: string,
  opts: InstallFromGitOptions = {},
): Promise<InstallFromGitResult> {
  if (!startsWithHttpsScheme(gitUrl)) {
    throw codedError(ERROR_CODES.BAD_URL, `不支持的 git URL: ${gitUrl}`);
  }
  // branch 进 git argv:形态校验(拒前导 '-' 选项注入 / 空白 / 点段),并用 `--branch=<b>` 单参数
  // 形式,值不会被解析成独立选项。
  if (opts.branch !== undefined && !isValidGitBranch(opts.branch)) {
    throw codedError(ERROR_CODES.BAD_INPUT, `非法 branch: ${opts.branch.slice(0, 256)}`);
  }
  const tmpRoot = await mkdtemp(path.join(tmpdir(), 'lm-plugin-install-'));
  try {
    const cloneDir = path.join(tmpRoot, 'clone');
    const cloneArgs = ['clone', '--depth', '1'];
    if (opts.branch !== undefined) cloneArgs.push(`--branch=${opts.branch}`);
    cloneArgs.push(gitUrl, cloneDir);
    await runGit(cloneArgs, cloneDir);
    // clone 在两次轮询之间就完成时,轮询没机会看到最终体积:检出后复查。
    if (await cloneTreeExceedsLimits(cloneDir)) throw cloneTooLargeError();

    // 安全:克隆树里不允许任何符号链接,且在读 manifest 之前检查(manifest.json 本身也可以是链接)。
    await assertNoSymlinksInClone(cloneDir);

    // 边界(E27,E24 兄弟):安装路径读 clone 的 manifest.json 也走 readFileCapped(同
    // MANIFEST_MAX_BYTES),与 listPluginDirs 启动扫描一致。clone 来自外部 git 仓库,manifest
    // 内容不可控;裸 fs.readFile 整块读入超大 manifest → 内存峰值。超限/缺失/不可读 → 返 null →
    // 抛 BAD_MANIFEST,在任何 cp/rename 复制替换插件目录之前 fail-fast 中止。
    const text = await readFileCapped(
      path.join(cloneDir, 'manifest.json'),
      MANIFEST_MAX_BYTES,
    );
    if (text === null) {
      throw codedError(ERROR_CODES.BAD_MANIFEST, 'clone 目录缺 manifest.json、不可读或超过大小上限');
    }
    // 边界(E100):安装路径复用 parseManifest(ManifestSchema)—— 与启动扫描 listPluginDirs/
    // parseManifest 同契约(字段长度/semver/permissions 枚举数量/main 长度全校验)。此前仅检查
    // id/name/version 是 string + id 安全,远程仓库可装 version 非 semver、name 近 1MiB、permissions
    // 畸形的插件:安装 UI 显示成功,但下次扫描 parseManifest 按 schema 拒载 / 超长字段带进 marketplace/
    // 插件列表放大 →「安装成功但重启刷新不可用」。失败统一 BAD_MANIFEST。
    const result = parseManifest(text);
    if (!result.ok) {
      throw codedError(ERROR_CODES.BAD_MANIFEST, `manifest 校验失败: ${result.message}`);
    }
    const manifest = result.data;
    // 版本兼容与 renderer 列举同一准入(admitManifestVersion):minLMVersion 高于应用版本时若照装,覆盖后
    // reload 准入失败、旧版已没了,重启扫描又跳过它 → 插件页看不到也卸载不了。故在任何 cp/rename 之前拒。
    if (opts.appVersion !== undefined) {
      const admission = admitManifestVersion(manifest, opts.appVersion);
      if (!admission.ok) {
        throw codedError(ERROR_CODES.PLUGIN_INCOMPATIBLE, `插件要求更高的应用版本: ${admission.message}`);
      }
    }
    // 边界:id 拼进安装路径(install→rename 覆盖父目录是穿越向量,与 uninstall 对称),此处显式叠加
    // isSafePluginId(形态规则见 electron/shared/plugin-id + 长度上限),不依赖 manifest schema 的校验。
    if (!isSafePluginId(manifest.id)) {
      throw codedError(ERROR_CODES.BAD_MANIFEST, 'manifest id 含非法字符或路径穿越');
    }
    if (opts.expectedId !== undefined && manifest.id !== opts.expectedId) {
      throw codedError(
        ERROR_CODES.PLUGIN_ID_MISMATCH,
        `manifest id ${manifest.id} 与期望 ${opts.expectedId} 不一致`,
      );
    }

    // 清掉 .git 节省空间(在 staging 之前于 tmp clone 内删)。须在校验 main 之前:main 指向 `.git/…` 时校验看得到、
    // 落地后却没了(报安装成功,下次扫描「入口不可用」;overwrite 还换掉了旧的可用版本)。
    try {
      await rm(path.join(cloneDir, '.git'), { recursive: true, force: true });
    } catch {
      /* 不影响安装 */
    }

    // 与列举同口径(resolveContainedPluginMain):列举会跳过的 main(非法名 / 越界 / 非普通文件 / 超 8MiB)
    // 当场拒装,否则报「安装成功」而插件下次扫描静默消失。
    const mainName = getPluginMainName(manifest); // M20:共用 getPluginMainName
    const main = await resolveContainedPluginMain(cloneDir, mainName);
    if (!main.ok) {
      const why = {
        'bad-name': '入口名非法',
        unreachable: '不存在或越界',
        'not-file': '不是普通文件',
        'too-large': `超过 ${MAIN_MAX_BYTES / (1024 * 1024)}MiB`,
      }[main.reason];
      throw codedError(ERROR_CODES.BAD_MAIN, `main 入口不可用(${why}): ${mainName}`);
    }

    // 验证已通过 → 收窄成 string 常量,带进下面的闭包。
    const pluginId = manifest.id;
    const pluginName = manifest.name;
    const pluginVersion = manifest.version;
    const targetDir = path.join(baseDir, pluginId);
    await fs.mkdir(baseDir, { recursive: true });

    // 同 id 串行 + 原子 swap(审计 #5 / #2):先 cp 到 baseDir 内的 staging(同盘
    // 才能 rename 原子落位),再 rename 就位。overwrite 时把旧目录先挪到 backup,
    // 任一步失败都回滚 —— 杜绝"cp 中途失败留半个目录 → 永久 EEXIST"与并发互踩,
    // 也让插件「更新」无需先卸载(失败时旧版本原样保留,不会丢插件)。
    // 必须 await:否则外层 try 的 finally 会在 swap 的 cp 之前先 rm 掉 tmpRoot/clone。
    return await withPluginMutationLock(pluginId, async () => {
      let targetExists = false;
      try {
        await fs.access(targetDir);
        targetExists = true;
      } catch (err) {
        // 数据安全(复查 P1,「只认 ENOENT」族):仅 ENOENT 是「确实不存在」。
        // EACCES/EIO/ELOOP = 目标状态未知 —— 不能当不存在,否则:overwrite:false 的已存在守卫
        // 被绕过;或 overwrite 时 targetExists=false → backup=null → rename(staging,target)
        // 直接覆盖一个可达的已安装目录/链接(无备份、不可回滚)= 丢已装插件。非 ENOENT 在
        // cp/rename 前 fail-closed 抛出中止。
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        /* ENOENT = not exists, OK */
      }
      // 自愈:只剩 plugin-data 残留的目录(见 isPluginDataResidueDir)不算已安装 —— 清掉后按全新安装继续
      //(残留的 data.json 是卸载之后才写进来的,不继承)。在锁内判定 + 删除,与 saveData / 卸载互斥。
      if (targetExists && (await isPluginDataResidueDir(targetDir))) {
        await rm(targetDir, { recursive: true, force: true });
        targetExists = false;
      }
      // 更新(覆盖一个指名的已装插件:overwrite + expectedId)而它已不在 —— clone 在途时被卸载(本窗口切到插件页 / 另一窗口)。
      // 用户最后的操作是卸载:拒绝,不按全新安装装回并启用(此前照装:卸载成功几秒后插件带着新版本回来,原本禁用的也被启用)。
      if (!targetExists && opts.overwrite === true && opts.expectedId !== undefined) {
        throw codedError(ERROR_CODES.NOT_INSTALLED, `插件 ${pluginId} 已卸载,未更新`);
      }
      if (targetExists && opts.overwrite !== true) {
        // details:仓库 manifest 的身份与版本 —— renderer 据此按插件名提示,已在列表时提供「覆盖并更新」。
        throw Object.assign(codedError(ERROR_CODES.EEXIST, `插件 ${pluginId} 已安装,卸载后再装`), {
          details: { id: pluginId, name: pluginName, version: pluginVersion },
        });
      }

      const suffix = randomUUID();
      const staging = path.join(baseDir, `.${pluginId}.installing-${suffix}`);
      const backup = targetExists
        ? path.join(baseDir, `.${pluginId}.old-${suffix}`)
        : null;

      try {
        // 性能:clone 与 staging 同卷时直接 rename 整树(O(1));fs.cp 是逐文件串行复制(实测 3000 文件
        // ~850ms,且全程持有该 id 的 mutation 锁、占 libuv 线程池)。rename 失败(跨卷 EXDEV、Windows
        // 下被占用等)回退原 cp 路径;rename 原子,失败时 cloneDir 原样保留。
        // verbatimSymlinks:与 rename 一致地原样保留仓库内相对链接(默认会改写成指向 tmpRoot 的绝对路径,
        // finally 删掉 tmpRoot 后链接失效)。Windows 下 cp 建链接不传类型,目录链接可能被判成 file 类型
        //(Node fsp.symlink 按目标 stat 判定),与 rename 不完全一致;Windows 上 git 默认 core.symlinks=false(检出为普通文件),罕见。
        await fs.rename(cloneDir, staging).catch(async () => {
          await cp(cloneDir, staging, { recursive: true, verbatimSymlinks: true });
        });
      } catch (err) {
        // 复制中途失败(磁盘满等):清掉半截 staging 目录,不留到下次启动的恢复流程。
        await rm(staging, { recursive: true, force: true }).catch(() => {});
        throw err;
      }

      // 数据安全:插件数据 data.json 就存在安装目录里,整目录 swap 会把它丢掉。更新(已有旧目录)时在锁内把旧
      // data.json 带进 staging(覆盖仓库自带的同名文件);无法安全读取 → 中止更新,旧目录原样保留。
      if (backup) {
        try {
          await carryOverPluginData(targetDir, staging);
        } catch (err) {
          await rm(staging, { recursive: true, force: true }).catch(() => {});
          throw err;
        }
      }

      try {
        if (backup) await fs.rename(targetDir, backup);
        await fs.rename(staging, targetDir);
      } catch (err) {
        // 回滚:清 staging;若已挪走旧目录则还原。
        await rm(staging, { recursive: true, force: true }).catch(() => {});
        if (backup) await fs.rename(backup, targetDir).catch(() => {});
        throw err;
      }
      if (backup) {
        await rm(backup, { recursive: true, force: true }).catch(() => {});
      } else {
        // 对齐 VSCode「安装即启用」:全新安装写入启用状态(下次启动 / 本窗口热激活时照常走权限授权)。更新(覆盖)保留
        // 用户原有启停。写失败不回滚安装(插件已在盘上,可在插件页手动启用)。走 setEnabledId 全局串行链(同卸载)。
        await setEnabledId(baseDir, pluginId, true).catch((err: unknown) => {
          console.warn(`[plugins] 安装 ${pluginId} 后写启用状态失败`, err);
        });
      }

      return { id: pluginId, name: pluginName, version: pluginVersion };
    });
  } finally {
    await rm(tmpRoot, { recursive: true, force: true });
  }
}

/**
 * 把旧安装目录的 data.json(插件经 saveData 存的用户数据)带进新版本的 staging 目录。
 * - 旧目录没有 data.json → 什么都不做(仓库自带的 data.json 照旧保留,与全新安装一致)。
 * - 有 → 覆盖 staging 里仓库自带的同名文件:更新不应让仓库内容取代用户数据。
 * - 只认普通文件:noFollow(符号链接 ELOOP / 硬链接 EMLINK / 非普通文件 EFTYPE 一律拒)、大小沿用 plugin-data
 *   的上限、须是合法 UTF-8(按文本读写,非法字节无法原样带过去)。不满足或读写失败 → 抛
 *   PLUGIN_DATA_PRESERVE_FAILED,由调用方中止更新 —— 宁可不更新,也不丢数据 / 不把链接目标的内容复制进来。
 * 调用方须持有该 id 的 mutation 锁(saveData 也走这把锁,读到的就是最后一次落盘的内容)。
 */
async function carryOverPluginData(oldDir: string, stagingDir: string): Promise<void> {
  // 读盘时留下的损坏原文(data.json.corrupt / .corrupt.latest / 超大隔离的 .corrupt.<ts>)往往是用户数据的唯一副本:
  // 一并带入,否则随旧目录删掉(超大的 data.json 被隔离走后再更新,原文就永久没了)
  try {
    for (const name of await fs.readdir(oldDir)) {
      if (!name.startsWith(`${PLUGIN_DATA_FILE}.corrupt`)) continue;
      const from = path.join(oldDir, name);
      if (!(await fs.lstat(from)).isFile()) continue;
      const to = path.join(stagingDir, name);
      await rm(to, { recursive: true, force: true });
      await fs.copyFile(from, to, fsConstants.COPYFILE_EXCL);
    }
  } catch (err) {
    throw codedError(
      ERROR_CODES.PLUGIN_DATA_PRESERVE_FAILED,
      `无法把插件数据的损坏快照带入新版本,已中止更新: ${errorMessage(err)}`,
    );
  }
  const src = path.join(oldDir, PLUGIN_DATA_FILE);
  const dst = path.join(stagingDir, PLUGIN_DATA_FILE);
  let text: string;
  try {
    const read = await readFileCappedFd(src, MAX_PLUGIN_DATA_BYTES, { noFollow: true, requireUtf8: true });
    if (read.text === null) {
      throw new Error(read.tooLarge ? `larger than ${MAX_PLUGIN_DATA_BYTES} bytes` : 'not valid UTF-8');
    }
    text = read.text;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    // EFTYPE:data.json 不是普通文件(目录等)—— 同读端 loadData 视为无数据,只可能来自插件仓库,无用户数据可带 → 不中止
    // 更新(否则仓库自带 data.json 目录的插件永远更新不了)。符号链接 / 硬链接仍中止(刻意:不跟随、不冒险)。
    if (code === 'ENOENT' || code === 'EFTYPE') return;
    throw codedError(
      ERROR_CODES.PLUGIN_DATA_PRESERVE_FAILED,
      `无法安全读取插件数据 ${PLUGIN_DATA_FILE},已中止更新(旧版本与数据原样保留): ${errorMessage(err)}`,
    );
  }
  try {
    // 仓库自带的同名条目(文件或目录;克隆树已拒符号链接)先删,再排他创建。
    await rm(dst, { recursive: true, force: true });
    await fs.writeFile(dst, text, { flag: 'wx', mode: 0o600 });
  } catch (err) {
    throw codedError(
      ERROR_CODES.PLUGIN_DATA_PRESERVE_FAILED,
      `无法把插件数据带入新版本,已中止更新: ${errorMessage(err)}`,
    );
  }
}

/**
 * 安全:克隆树(顶层 .git 除外,落位前即删)含任何符号链接 → 抛 PLUGIN_SYMLINK_REJECTED。
 * 宿主以自身权限读安装目录里的文件(data.json / manifest.json / main),仓库提交
 * `data.json -> ../<别的插件>/data.json`、`main.js -> ~/.ssh/id_rsa` 即可借宿主之手读到目录外内容。
 * 不区分树内 / 树外目标:已知插件仓库都不含链接,一律拒绝最简单。
 */
async function assertNoSymlinksInClone(cloneDir: string): Promise<void> {
  const pending = [cloneDir];
  while (pending.length > 0) {
    const dir = pending.pop()!;
    for (const dirent of await fs.readdir(dir, { withFileTypes: true })) {
      if (dir === cloneDir && dirent.name === '.git') continue;
      const full = path.join(dir, dirent.name);
      // dirent 类型不可采信(d_type 未知;win32 上任何 reparse point 都报链接,OneDrive / Dedup 普通文件也是)→ lstat
      // 判真实类型(共享 realDirentType;真 symlink / junction 在 lstat 下仍是链接 → 拒)。lstat 失败 → 再 lstat 抛出原错误。
      let st: { readonly isSymlink: boolean; readonly isDirectory: boolean } | null = await realDirentType(dirent, full);
      if (st === null) {
        const s: Stats = await fs.lstat(full);
        st = { isSymlink: s.isSymbolicLink(), isDirectory: s.isDirectory() };
      }
      if (st.isSymlink) {
        throw codedError(
          ERROR_CODES.PLUGIN_SYMLINK_REJECTED,
          `插件仓库含符号链接,拒绝安装: ${path.relative(cloneDir, full).slice(0, 256)}`,
        );
      }
      if (st.isDirectory) pending.push(full);
    }
  }
}

function cloneTooLargeError(): Error {
  return codedError(
    ERROR_CODES.PLUGIN_REPO_TOO_LARGE,
    `插件仓库超过大小上限(${PLUGIN_CLONE_MAX_BYTES / (1024 * 1024)}MiB / ${PLUGIN_CLONE_MAX_ENTRIES} 个条目),已中止安装`,
  );
}

/**
 * 有界统计 clone 目录(含 .git)的逻辑字节数与条目数,任一超过上限即停止并返回 true。clone 写入中的瞬时态
 *(目录 / 文件刚被 git 改名或删除)读不到就跳过。单次统计最多访问 PLUGIN_CLONE_MAX_ENTRIES 个条目。
 */
async function cloneTreeExceedsLimits(dir: string): Promise<boolean> {
  let bytes = 0;
  let entries = 0;
  const pending = [dir];
  while (pending.length > 0) {
    const cur = pending.pop()!;
    let dirents: Dirent[];
    try {
      dirents = await fs.readdir(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const dirent of dirents) {
      if (++entries > PLUGIN_CLONE_MAX_ENTRIES) return true;
      const full = path.join(cur, dirent.name);
      if (dirent.isDirectory()) {
        pending.push(full);
        continue;
      }
      let st: Stats;
      try {
        st = await fs.lstat(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        pending.push(full);
        continue;
      }
      bytes += st.size;
      if (bytes > PLUGIN_CLONE_MAX_BYTES) return true;
    }
  }
  return false;
}

/** budgetDir:clone 目标目录;clone 期间轮询其体积 / 条目数,超限即终止 git(见 PLUGIN_CLONE_MAX_BYTES)。 */
async function runGit(args: readonly string[], budgetDir: string): Promise<void> {
  // 禁交互式凭据:防指向需认证的私有 repo 时 git 弹凭据提示永久挂起。GIT_CONFIG_NOSYSTEM 隔离系统级
  // git 配置;用户全局 ~/.gitconfig 的 credential.helper 仍生效(有意保留:私有插件仓库依赖钥匙串凭据,
  // 且 helper 按目标主机取凭据,clone 跨主机重定向时 git 不携带凭据,不构成泄露)。
  // 与插件子进程同一加固(见 lib/child-spawn-hardening):注入 core.fsmonitor=false(clone 不受影响);
  // Windows 上 git 只在 PATH 的绝对目录中解析 —— CLI 启动时主进程 cwd 即用户所在目录(可能是不可信
  // 仓库),裸名 spawn 会先执行其中的 git.exe。解析不到 → GIT_SPAWN_FAILED(fail-closed)。macOS 未装命令行开发者
  // 工具时不执行会弹安装框的 /usr/bin/git(lib/git-command),同样 GIT_SPAWN_FAILED。
  // 纵深:入口已限定 https URL,再以 GIT_ALLOW_PROTOCOL=https:ssh 限定传输协议(重定向 / 子模块等不得换用
  // file / ext 等协议;优先于仓库与全局 protocol.*.allow 配置)。放行 ssh 的理由:git 先按 url.*.insteadOf
  // 改写 URL 再查白名单,用户全局 ~/.gitconfig 常见 `url."ssh://git@github.com/".insteadOf=https://github.com/`
  //(GIT_CONFIG_NOSYSTEM 不屏蔽全局配置),只放 https 会 `transport 'ssh' not allowed` 致插件装不上。ssh 改写
  // 只可能来自用户自己的全局配置;clone 目标是新建临时目录,不存在仓库级 config 攻击面;http 重定向不能换成 ssh。
  // 剥离宿主内部机密(CONTINUO_MCP_TOKEN)与会重定向仓库的 GIT_*(GIT_WORK_TREE / GIT_INDEX_FILE /
  // GIT_OBJECT_DIRECTORY 等;Continuo 从设了它们的 shell 启动时,clone 会把文件检出到别处、覆盖别的仓库 index,
  // 且绕过临时目录的体积轮询 —— 与 readGitBlob 同规则)。
  const env = withGitHardeningEnv(
    mergeSpawnEnv(stripGitRepoRedirectEnv(stripInternalSecretEnv(process.env)), {
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: '',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_ALLOW_PROTOCOL: 'https:ssh',
      GIT_LFS_SKIP_SMUDGE: '1',
    }),
    process.platform,
    PLUGIN_CLONE_GIT_CONFIG,
  );
  let gitCmd: string;
  try {
    gitCmd = await resolveGitCommand(env);
  } catch (err) {
    throw codedError(ERROR_CODES.GIT_SPAWN_FAILED, `git spawn 失败: ${errorMessage(err)}`);
  }
  return new Promise((resolve, reject) => {
    const spawnGit = () => spawn(gitCmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env });
    let child: ReturnType<typeof spawnGit>;
    try {
      child = spawnGit();
    } catch (err) {
      reject(codedError(ERROR_CODES.GIT_SPAWN_FAILED, `git spawn 失败: ${errorMessage(err)}`));
      return;
    }
    // 边界(E62 + E131):按真实 UTF-8 字节累积/截断,decode 延后整体进行(见 byte-capped-buffer)。
    const stderrCap = createByteCappedBuffer(MAX_GIT_STDERR_BYTES);
    let settled = false;
    // 超出体积 / 条目上限、已发出终止:等 git 真正退出再结算(调用方随即删临时目录,不与仍在写的 git 赛跑)。
    let overBudget = false;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(pollTimer);
      fn();
    };
    // timeout:防慢速/挂起的远端无限占用(DoS)。SIGTERM → 1s 后 SIGKILL。
    const timer = setTimeout(() => {
      killWithGrace(child);
      finish(() =>
        reject(
          overBudget
            ? cloneTooLargeError()
            : // 独立错误码:renderer 按 code 本地化出 ssh host key / 口令提示(GUI 无终端应答 ssh 交互,只会超时)
              codedError(ERROR_CODES.GIT_TIMEOUT, `git ${args[0]} 超时`),
        ),
      );
    }, GIT_CLONE_TIMEOUT_MS);
    // 上一次统计结束后才排下一次(不重叠)。
    const poll = async (): Promise<void> => {
      const exceeded = await cloneTreeExceedsLimits(budgetDir).catch(() => false);
      if (settled || overBudget) return;
      if (exceeded) {
        overBudget = true;
        killWithGrace(child);
        return;
      }
      pollTimer = setTimeout(() => void poll(), PLUGIN_CLONE_POLL_MS);
    };
    pollTimer = setTimeout(() => void poll(), PLUGIN_CLONE_POLL_MS);
    // 边界(E62 + E131):按真实字节累积上限,超限停止追加(保留前 64KB 字节)+ 标记截断,不 kill
    //(进度合法 >64KB)。
    child.stderr.on('data', (d: Buffer) => stderrCap.push(d));
    child.on('error', (err) =>
      finish(() =>
        reject(
          codedError(ERROR_CODES.GIT_SPAWN_FAILED, `git spawn 失败: ${err.message}`),
        ),
      ),
    );
    child.on('exit', (code) => {
      if (overBudget) finish(() => reject(cloneTooLargeError()));
      else if (code === 0) finish(resolve);
      else
        finish(() =>
          reject(
            codedError(ERROR_CODES.GIT_FAILED, `git ${args[0]} exit ${code}: ${stderrCap.text().trim()}${stderrCap.truncated ? ' …(stderr truncated)' : ''}`,),
          ),
        );
    });
  });
}

// ── v4.3.1 mtime watch ─────────────────────────────────

export interface PluginsWatcher {
  /** 单次扫描:mtime 变化触发 onChange,首次只填表不 fire. */
  tick(): Promise<void>;
  /**
   * 启动周期 tick;返 dispose 停 timer。immediate(默认 true)= 立即首扫;false = 首扫等第一个周期
   *(冷启动不与启动 IO 争 libuv 线程池),期间由 ensureBaseline 按需建立基线。
   */
  start(intervalMs: number, opts?: { immediate?: boolean }): { dispose(): void };
  /**
   * 确保基线(首扫)已建立:已建立 → 立即返回;首扫在途 → 等它结束;尚未开始 → 立即触发一次并等待。
   * 扫描失败也返回(best-effort,不阻塞调用方)。LIST_DIRS 列举前调用:列举之后的修改必被后续 tick 发现。
   */
  ensureBaseline(): Promise<void>;
}

/**
 * watcher 记录(在场 + 缺失 tombstone)总数上限。缺失记录不限时保留(重建再晚也要触发热重载),只在总数
 * 超过上限时淘汰最早缺失的记录。在场记录 ≤ 单轮目录枚举上限,故缺失记录至少还有同等容量。
 */
const WATCHER_RECORD_CAP = 2 * MAX_PLUGIN_DIR_ENTRIES;

/**
 * 跨平台 plugin 文件改动监听:不用 fs.watch(macOS 不支持 recursive 默认,
 * Linux/Windows 行为不一致),改为 stat mtime 轮询。
 * tick() exposed for unit test;生产 start(2000) 每 2 秒扫一次。
 */
export function createPluginsWatcher(
  baseDir: string,
  onChange: (id: string) => void,
  opts: { missingRecordCap?: number } = {},
): PluginsWatcher {
  const recordCap = opts.missingRecordCap ?? WATCHER_RECORD_CAP;
  // pluginId → { dirs: 全部候选目录名(陈旧键 / tombstone 记账), sig: 全部候选目录的合并签名 }。
  // watcher 只决定是否广播,不选目录:重复 manifest.id 时选哪个目录由 renderer PluginManager.selectPluginDirs 统一决定
  //(它还看 manifest schema 与 minLMVersion,main 判断不了),所以任一候选目录变化都要广播。签名按目录名排序拼接
  // (目录名 + main mtime + manifest 内容哈希),多轮无变化时稳定 —— 此前以 id 为键、多个目录轮流写同一键 → 每轮都
  // 判定变化,形成永久热重载风暴。manifest 内容变化也算变化:激活时令牌不一致的插件会激活失败,须由此广播重新加载。
  // 记录分两张表:active = 上一轮有候选目录的 id(≤ 单轮枚举上限);missing = 本轮没有候选目录(目录 / manifest / main
  // 暂不可见)的 id 的 tombstone,插入序 = 开始缺失的先后。tombstone 不限时保留(rm -rf 后部署/构建/网络卷恢复再久,
  // 重建后 main 已变仍要触发热重载),仅在记录总数超 recordCap 时淘汰最早缺失的。missingByDir 为 tombstone
  // 的目录索引:每轮只按「本轮出现的目录」查 tombstone,遍历成本与当前目录数相关,不随历史缺失记录数增长。
  type WatchRecord = { dirs: readonly string[]; sig: string };
  const active = new Map<string, WatchRecord>();
  const missing = new Map<string, WatchRecord>();
  const missingByDir = new Map<string, Set<string>>();
  // tombstone 按其**全部**候选目录建索引(任一候选目录本轮出现都要参与陈旧判定)。
  const addMissing = (pluginId: string, rec: WatchRecord): void => {
    missing.set(pluginId, rec);
    for (const dir of rec.dirs) {
      let ids = missingByDir.get(dir);
      if (ids === undefined) {
        ids = new Set();
        missingByDir.set(dir, ids);
      }
      ids.add(pluginId);
    }
  };
  const deleteMissing = (pluginId: string): void => {
    const rec = missing.get(pluginId);
    if (rec === undefined) return;
    missing.delete(pluginId);
    for (const dir of rec.dirs) {
      const ids = missingByDir.get(dir);
      ids?.delete(pluginId);
      if (ids?.size === 0) missingByDir.delete(dir);
    }
  };
  // 记录陈旧 = 它的每个候选目录本轮都可解析且声明了别的 id(不再有任何目录代表它)。目录暂时消失 / manifest
  // 缺失或损坏时不算陈旧(转 / 留 tombstone)。
  const isStale = (pluginId: string, rec: WatchRecord): boolean =>
    rec.dirs.every((dir) => {
      const info = manifestCache.get(dir)?.info;
      return info !== undefined && info !== null && info.pluginId !== pluginId;
    });
  let firstRun = true;
  let cancelled = false;
  // race(R5):tick 异步扫描(readdir+stat+readFile)慢于 interval 时,setInterval 会并发触发多个
  // tick,并发读写共享的记录表/firstRun —— 并发的 first-run 扫描都按 firstRun=true 吞掉实际变更,
  // 或交错写记录表致重复 onChange/reload。单飞守卫:同一时刻只跑一个扫描;期间新 tick 标记
  // pending,当前扫描结束后补跑一次。记录表/firstRun 只在串行的 runScan 内更新。
  let running = false;
  let pending = false;
  // 首轮扫描(基线)完成信号,供 ensureBaseline 等待。只等首轮、不等整个在途循环:单次扫描耗时超过周期时
  // 每个周期 tick 都会置 pending,循环可一直补跑不结束,等整个循环会让 LIST_DIRS 永远挂住。循环在基线建立
  // 之前结束(扫描抛错)时也结算(best-effort,不挂住调用方;下次 ensureBaseline 重新发起)。
  let firstScanDone: Promise<void> | null = null;
  let settleFirstScan: (() => void) | null = null;
  const markFirstScanSettled = () => {
    settleFirstScan?.();
    settleFirstScan = null;
    firstScanDone = null;
  };
  let truncationWarned = false;

  // perf:manifest 解析结果缓存(目录名 → manifest 的 stat 签名 + 解析结果)。此前每 2s 对每个插件
  // 完整读 + JSON.parse manifest,即使无任何变化。签名含 ino/size/mtime/ctime:原子替换(rename → 新 ino)、
  // 原地改写(ctime 必变,即便 mtime 被还原)、删除(stat 失败 → 跳过并清缓存)、新增(无缓存)都会重读。
  // 先 stat 再读:读到的内容不会比签名旧,期间若又被改,下轮签名不同会再读。
  // info=null 表示 manifest 不是合法 JSON 或超过大小上限(与旧版同:跳过该目录)。条目只保留本轮枚举到的目录名。
  // invalidJson:manifest 读到了但不是合法 JSON(列举会把它报成无效插件,见 invalidDirs)。
  const manifestCache = new Map<
    string,
    {
      sig: string;
      info: { mainName: string; pluginId: string; manifestHash: string } | null;
      invalidJson?: true;
    }
  >();
  // 上一轮的无效插件目录(BDD: plugin-dev-experience):manifest 不是合法 JSON、或 main 入口不可用的目录 —— 列举把它们
  // 报给 renderer 显示为无效插件行。目录名 → { 签名, 广播用 id }(JSON 无效 → 目录名;main 不可用 → manifest.id)。
  // 出现 / 签名变化 / 消失都广播一次,renderer 据此刷新无效行、已登记的插件转 failed / 修好后重新加载。
  let invalidDirs = new Map<string, { sig: string; fireId: string }>();

  type Probe =
    | { readonly name: string; readonly pluginId: string; readonly mtime: number; readonly manifestHash: string }
    | { readonly name: string; readonly invalid: { readonly sig: string; readonly fireId: string } };

  /** 单目录探测:返回 { name, pluginId, mtime }(main 文件 mtime)或无效目录记录,不可监控 → null。可并发执行。 */
  const probeEntry = async (dirent: import('node:fs').Dirent): Promise<Probe | null> => {
    const name = dirent.name;
    if (name.startsWith('.') || name.startsWith('_')) return null;
    const dir = path.join(baseDir, name);

    // perf:枚举的 Dirent 已带类型 → 目录直接通过、普通文件直接跳过,不再每轮每目录额外 stat;
    // 仅 symlink / 类型未知(部分文件系统 d_type=UNKNOWN)等回退 stat,判定口径同旧版(跟随 symlink)。
    if (!dirent.isDirectory()) {
      if (dirent.isFile()) return null;
      let dirStat: import('node:fs').Stats;
      try {
        dirStat = await fs.stat(dir);
      } catch {
        return null;
      }
      if (!dirStat.isDirectory()) return null;
    }

    const manifestPath = path.join(dir, 'manifest.json');
    let manifestStat: import('node:fs').Stats;
    try {
      manifestStat = await fs.stat(manifestPath);
    } catch {
      manifestCache.delete(name);
      return null; // 缺 manifest → 跳过(同旧版 readFileCapped 返 null)
    }
    const sig = `${manifestStat.ino}:${manifestStat.size}:${manifestStat.mtimeMs}:${manifestStat.ctimeMs}`;
    let cached = manifestCache.get(name);
    if (cached === undefined || cached.sig !== sig) {
      // 边界(E27,E24/listPluginDirs 同源):watcher 扫描读 manifest 也走有界读(同 MANIFEST_MAX_BYTES),
      // 避免超大 manifest 整块读入。读失败(缺失 / EACCES 等)→ 跳过该目录且不缓存,下轮重试。
      // perf:超限 → 按本轮签名缓存为 info=null(跳过),签名不变不再每 2s open+fstat + 告警,改动后照常重读。
      // 安全:与列举(readPluginManifestText)同口径 —— manifest 的真实路径须仍在插件目录内。旧安装的目录可能带
      // 符号链接(manifest.json -> 目录外文件),不校验就会对目录外文件算 hash、取 id。越界按本轮签名缓存为跳过。
      if (!(await staysInsidePluginDir(dir, manifestPath))) {
        manifestCache.set(name, { sig, info: null });
        return null;
      }
      let text: string | null;
      try {
        const read = await readFileCappedFd(manifestPath, MANIFEST_MAX_BYTES);
        if (read.tooLarge) {
          console.warn(`[plugins] 跳过超大文件(> ${MANIFEST_MAX_BYTES}): ${manifestPath}`);
          manifestCache.set(name, { sig, info: null });
          return null;
        }
        text = read.text;
      } catch {
        text = null;
      }
      if (text === null) {
        manifestCache.delete(name);
        return null;
      }
      let info: { mainName: string; pluginId: string; manifestHash: string } | null;
      try {
        const m = parseJsonText(text) as { main?: unknown; id?: unknown };
        let pluginId = name;
        // 边界(E101,E97/E100 id 前门一致性):manifest.id 复用 isSafePluginId + 长度上限。此前仅
        // typeof+非空 → 畸形本地插件可用超长/非法 id 当 mtimes key + 经 PLUGINS_CHANGED 广播到
        // renderer,PluginManager reload 找不到合法 entry 或把超长 id 带进日志/状态(Map/IPC 放大 +
        // 热重载错位)。非法 id 回退目录名(pluginId = 目录名,与 listPluginDirs 用目录名一致)。
        // (manifest 为 JSON null 时 m.id 抛 TypeError → 视为非法 manifest 跳过,同旧版。)
        if (
          typeof m.id === 'string' &&
          isSafePluginId(m.id)
        ) {
          pluginId = m.id;
        }
        // M20:共用 getPluginMainName;哈希仅在签名变化重读时计算一次
        info = { mainName: getPluginMainName(m), pluginId, manifestHash: pluginManifestHash(text) };
      } catch {
        info = null;
      }
      cached = info === null ? { sig, info, invalidJson: true } : { sig, info };
      manifestCache.set(name, cached);
    }
    if (cached.info === null) {
      return cached.invalidJson ? { name, invalid: { sig: `json\0${cached.sig}`, fireId: name } } : null;
    }

    // 与列举同一判定(resolveContainedPluginMain:包含校验 + 普通文件且 ≤ MAIN_MAX_BYTES),否则重复 id 时列举
    // 跳过的无效目录(含 main 链到目录外)会被算作候选、进签名与记账。包含校验每轮都做(每插件 2 次 realpath):
    // main / 中间目录换成外链不改 manifest 签名,按签名缓存会漏判。不为每插件每轮 open;「可打开(读权限)」
    // 无法从 stat 廉价等价判断,取舍:不校验(插件目录归用户所有,main 有 stat 无读权限极罕见)。
    const main = await resolveContainedPluginMain(dir, cached.info.mainName);
    if (!main.ok) {
      return {
        name,
        invalid: { sig: `main\0${cached.info.manifestHash}\0${main.reason}`, fireId: cached.info.pluginId },
      };
    }
    return {
      name,
      pluginId: cached.info.pluginId,
      mtime: main.stat.mtimeMs,
      manifestHash: cached.info.manifestHash,
    };
  };

  const runScan = async (): Promise<void> => {
    // 边界(E82):有界枚举(缺目录 → [] → 循环 no-op,等价旧版早返)。截断告警只在进入截断状态时打一次
    //(每 2s 轮询,持续截断时不刷屏)。
    let truncated = false;
    const entries = await readPluginDirentsCapped(baseDir, (dir) => {
      truncated = true;
      if (!truncationWarned) warnPluginDirTruncated(dir);
    });
    truncationWarned = truncated;
    // perf:per-dir stat(+ 必要时读 manifest)有界并发;记录比较 / onChange 仍按枚举顺序串行(同旧版)。
    const probes = await mapInOrderBounded(entries, PLUGIN_DIR_IO_CONCURRENCY, probeEntry);
    if (manifestCache.size > 0) {
      const live = new Set(entries.map((dirent) => dirent.name));
      for (const name of manifestCache.keys()) {
        if (!live.has(name)) manifestCache.delete(name);
      }
    }
    // 每个 id 归集全部候选目录(Map 插入序 = 各 id 首次出现的枚举序,onChange 顺序与旧版一致)。
    const groups = new Map<string, { name: string; mtime: number; manifestHash: string }[]>();
    const nextInvalid = new Map<string, { sig: string; fireId: string }>();
    for (const probe of probes) {
      if (probe === null) continue;
      if ('invalid' in probe) {
        nextInvalid.set(probe.name, probe.invalid);
        continue;
      }
      const group = groups.get(probe.pluginId);
      if (group) group.push(probe);
      else groups.set(probe.pluginId, [probe]);
    }
    const chosen = new Map<string, WatchRecord>();
    for (const [pluginId, group] of groups) {
      group.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
      const sig = group.map((g) => `${g.name}\0${g.mtime}\0${g.manifestHash}`).join('\n');
      chosen.set(pluginId, { dirs: group.map((g) => g.name), sig });
    }
    // 同一轮里同一 id 只广播一次(有效记录变化与无效目录变化可能同时指向同一插件)。
    const fired = new Set<string>();
    const fire = (pluginId: string): void => {
      if (firstRun || fired.has(pluginId)) return;
      fired.add(pluginId);
      try {
        onChange(pluginId);
      } catch {
        // 同旧版 per-entry catch:通知失败不影响后续条目
      }
    };
    // 清理陈旧键:记录所属目录现在(manifest 可解析)声明的是别的 id → 该记录不再代表任何目录。
    // 目录暂时消失 / manifest 缺失或损坏 / main 暂不可 stat 时转为 tombstone 保留:重建后 main 已变仍要触发
    // 热重载(rm -rf 后重新部署、编辑器 unlink+write 保存),与旧版同口径。
    // 转 tombstone 时也广播一次:schema 错 / 版本过高 / 目录名不一致的目录在这里是「有效记录」(manifest 可解析、main 在),
    // 删掉目录后 renderer 要据此刷新无效插件行(BDD: plugin-dev-experience);已登记插件收到后不报错、不停用。
    for (const [pluginId, prev] of active) {
      if (chosen.has(pluginId)) continue;
      active.delete(pluginId);
      if (isStale(pluginId, prev)) continue; // 目录改声明了别的 id:新 id 那边会广播
      addMissing(pluginId, prev);
      fire(pluginId);
    }
    // tombstone 的陈旧判定只可能发生在本轮枚举到(manifestCache 有条目)的目录上 → 按目录索引查,
    // 不遍历全部 tombstone。
    if (missingByDir.size > 0) {
      for (const [dirName, { info }] of manifestCache) {
        if (!info) continue;
        const ids = missingByDir.get(dirName);
        if (ids === undefined) continue;
        for (const pluginId of [...ids]) {
          const rec = missing.get(pluginId);
          if (rec && !chosen.has(pluginId) && isStale(pluginId, rec)) deleteMissing(pluginId);
        }
      }
    }
    for (const [pluginId, record] of chosen) {
      const prev = active.get(pluginId) ?? missing.get(pluginId);
      deleteMissing(pluginId);
      // race(R67):先记录新 mtime,再 onChange。此前顺序相反,而整段在 try{}catch{continue} 内 —
      // 若 onChange(广播 send)抛错,会被 per-entry catch 吞掉 continue → mtimes.set 不执行 →
      // mtimes 不推进 → 同一变更每个 tick 反复触发/反复失败(广播一直打不出去)。改为变更检测
      // 一旦确认即记录 mtime,通知(onChange)成败不影响 mtime 推进:坏窗口由 onChange 内部
      // per-window try/catch 兜底(R67-A),不再回灌脏状态。
      active.set(pluginId, record);
      // 候选目录增减、任一候选的 main / manifest 变化都改变签名。新出现的 id(运行中放入的新插件、目录改声明了新 id、
      // 无效目录修好)也广播:renderer 对未登记的 id 重新扫描并登记(BDD: plugin-dev-experience),无需重载窗口。
      if (prev === undefined || prev.sig !== record.sig) fire(pluginId);
    }
    for (const [name, rec] of nextInvalid) {
      if (invalidDirs.get(name)?.sig !== rec.sig) fire(rec.fireId);
    }
    for (const [name, rec] of invalidDirs) {
      if (!nextInvalid.has(name)) fire(rec.fireId);
    }
    invalidDirs = nextInvalid;
    // 按容量淘汰:记录总数超上限时淘汰最早缺失的 tombstone(Map 插入序 = 缺失先后;均摊 O(1))。
    while (active.size + missing.size > recordCap && missing.size > 0) {
      const oldest = missing.keys().next().value as string;
      deleteMissing(oldest);
    }
    firstRun = false;
    markFirstScanSettled();
  };

  // 单飞包装:重入则置 pending,当前扫描结束后串行补跑(不并发)。
  const tick = async (): Promise<void> => {
    if (cancelled) return;
    if (running) {
      pending = true;
      return;
    }
    running = true;
    if (firstRun && firstScanDone === null) {
      firstScanDone = new Promise<void>((resolve) => {
        settleFirstScan = resolve;
      });
    }
    try {
      do {
        pending = false;
        await runScan();
      } while (pending && !cancelled);
    } finally {
      running = false;
      markFirstScanSettled();
    }
  };

  return {
    tick,
    ensureBaseline: async () => {
      if (!firstRun || cancelled) return;
      // 未在扫描 → 发起(同步进入循环并建立 firstScanDone);在扫描 → 该循环必始于基线建立前(firstRun 单向)。
      if (!running) void tick().catch(() => {});
      await firstScanDone;
    },
    start: (intervalMs, { immediate = true } = {}) => {
      cancelled = false;
      if (immediate) void tick();
      const timer = setInterval(() => void tick(), intervalMs);
      return {
        dispose: () => {
          cancelled = true;
          clearInterval(timer);
        },
      };
    },
  };
}
