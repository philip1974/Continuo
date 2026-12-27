// 资源管理器 git 状态(对齐 VSCode git 扩展:`git status` → 文件装饰;GitIgnoreDecorationProvider → 忽略项置灰)。
// 不依赖插件:宿主自己在工作区根跑只读 git 命令。非仓库 / 未装 git → null;是仓库但本轮失败(超时 / index 读不了)→ failed
//(renderer 保留上一份装饰;status 失败时 HEAD 单独读,读到即更新分支项);status 输出超限 → 无装饰但 HEAD 单独读(均静默,不报错)。
//
// 安全:
// - execFile + 参数数组(不经 shell);cwd 由调用方传入本窗口已登记的工作区根(git.ipc 取 getWorkspaceRoot,renderer 不自报)。
// - GIT_OPTIONAL_LOCKS=0:status 不写回 index、不抢 index.lock(用户同时在终端跑 git 不会撞锁),也不触发写 index 的 hook。
// - 同 plugin-fs 的 git 兜底 env:剥离宿主机密与改读别处仓库的 GIT_*、强制 core.fsmonitor=false、禁止一切传输(惰性拉取)。
// - 不执行仓库自带配置里的外部程序(打开不可信文件夹即在其中跑 status):仓库作用域(local / worktree,含其 include)
//   定义的每个 filter 驱动都以命令行作用域置空 clean / smudge / process 并 required=false(git convert.c apply_filter:
//   命令为空即不过滤);`--ignore-submodules=dirty` 不进子模块跑 status(子模块自己的 config 里的 filter / fsmonitor
//   驱动名宿主枚举不到)。只读的 rev-parse / config / status 不触发 textconv / diff.external / sshCommand /
//   credential.helper / gpg.program / pager(无 diff、无传输、非 tty),GIT_OPTIONAL_LOCKS=0 不写 index 故不触发 hook。
//   取舍:被置空的 filter 让 stat 变化的受影响文件按原始内容比较,可能显示为已修改(VSCode 受限模式干脆不跑 git)。
// - Windows 上 git 只在 PATH 绝对目录中解析(不执行工作区里的 git.exe);macOS 未装命令行开发者工具时不执行 /usr/bin/git
//   占位程序(会弹安装框),按未装 git 处理(lib/git-command,VSCode findGitDarwin)。
// 资源:单条命令超时 + 输出上限(SIGKILL);全局并发上限;同一根至多一个在跑 + 一个排队(期间的请求合并到排队那次)。
// 子模块按仓库顶层 .gitmodules 识别(`git config --file … --get-regexp`),条目覆盖为 submodule / S(VSCode 同)。
// 快照另带当前 HEAD(`--branch` 的分支头;状态栏分支项)与 git 目录(仅 main 内部,git-dir-watch 用)。
// BDD: src/__tests__/explorer-git-decorations/、src/__tests__/statusbar-git-branch/

import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { openForReadNonBlocking } from '../lib/read-fh-capped';
import path from 'node:path';
import {
  GIT_STATUS_STALE,
  type GitHead,
  type GitStatusEntry,
  type GitStatusKind,
  type GitStatusSnapshot,
  type GitStatusStale,
} from '../../shared/git-status';
import {
  GIT_OFFLINE_ENV,
  mergeSpawnEnv,
  stripGitRepoRedirectEnv,
  stripInternalSecretEnv,
  withGitHardeningEnv,
} from '../lib/child-spawn-hardening';
import { resolveGitCommand } from '../lib/git-command';

/** 单条 git 命令超时(大仓库首次 status 可能较慢;超时即本轮无装饰,下次触发再试)。 */
export const GIT_STATUS_TIMEOUT_MS = 10_000;
/** status 输出上限(字节);超出视为失败。 */
export const GIT_STATUS_MAX_BUFFER = 32 * 1024 * 1024;
/** 返回给 renderer 的条目上限(超出截断,防超大 IPC 载荷)。 */
export const GIT_STATUS_MAX_ENTRIES = 100_000;
/** 全局同时在跑的 git 查询上限(多窗口 / 多根)。 */
export const GIT_STATUS_MAX_CONCURRENT = 2;

/** 命令行作用域的额外 git 配置(经 GIT_CONFIG_KEY_n / VALUE_n 传入:键里可含 `=` 等任意字符,`-c` 做不到)。 */
export type GitConfigOverrides = readonly (readonly [string, string])[];

/** 跑一条 git 命令,返回 stdout;非零退出 / 超时 / 超限 / 找不到 git → reject。 */
export type GitExec = (args: readonly string[], cwd: string, config?: GitConfigOverrides) => Promise<string>;

export function gitStatusEnv(config: GitConfigOverrides = []): NodeJS.ProcessEnv {
  return mergeSpawnEnv(withGitHardeningEnv(stripGitRepoRedirectEnv(stripInternalSecretEnv(process.env)), process.platform, config), {
    ...GIT_OFFLINE_ENV,
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
  });
}

export const execGit: GitExec = async (args, cwd, config) => {
  const env = gitStatusEnv(config);
  // macOS 未装命令行开发者工具 → reject(不执行会弹安装框的 /usr/bin/git),rev-parse 失败即按「未装 git」处理
  const gitCmd = await resolveGitCommand(env);
  return new Promise<string>((resolve, reject) => {
    execFile(
      gitCmd,
      [...args],
      {
        cwd,
        env,
        timeout: GIT_STATUS_TIMEOUT_MS,
        killSignal: 'SIGKILL',
        maxBuffer: GIT_STATUS_MAX_BUFFER,
        windowsHide: true,
        encoding: 'utf8',
      },
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    );
  });
};

const CONFLICT_XY = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);

interface Classified {
  readonly kind: GitStatusKind;
  readonly letter: string;
  /** 同一路径多条记录时的优先级(VSCode 依次收集 index → untracked → workingTree → merge,后者覆盖前者)。 */
  readonly rank: number;
}

function fromCode(code: string): { kind: GitStatusKind; letter: string } | null {
  switch (code) {
    case 'M':
      return { kind: 'modified', letter: 'M' };
    case 'T':
      return { kind: 'modified', letter: 'T' };
    case 'A':
      return { kind: 'added', letter: 'A' };
    case 'D':
      return { kind: 'deleted', letter: 'D' };
    case 'R':
      return { kind: 'renamed', letter: 'R' };
    case 'C':
      return { kind: 'copied', letter: 'C' };
    default:
      return null;
  }
}

/** porcelain v1 的 XY 状态码 → 装饰(工作区一侧优先于暂存区一侧,冲突最高)。无法识别 → null。 */
export function classifyXY(xy: string): Classified | null {
  if (xy === '!!') return { kind: 'ignored', letter: '', rank: -1 };
  if (xy === '??') return { kind: 'untracked', letter: 'U', rank: 1 };
  if (CONFLICT_XY.has(xy)) return { kind: 'conflict', letter: '!', rank: 3 };
  const work = fromCode(xy[1] ?? ' ');
  if (work) return { ...work, rank: 2 };
  const index = fromCode(xy[0] ?? ' ');
  if (index) return { ...index, rank: 0 };
  return null;
}

function nfcOnMac(platform: NodeJS.Platform): (s: string) => string {
  return platform === 'darwin' ? (s) => s.normalize('NFC') : (s) => s;
}

/**
 * 解析 `git status --porcelain=v1 -z` 输出。路径相对仓库根;prefix = 工作区根相对仓库根的前缀(`rev-parse --show-prefix`,
 * 以 `/` 结尾或为空)。只保留工作区根内的条目并去掉前缀;覆盖整个工作区根的目录条目(根本身在未跟踪 / 忽略目录内)记为 ''。
 * 重命名 / 复制记录(`XY 新路径\0旧路径\0`)只装饰新路径。同一路径多条(如 `D ` + `??`)按 rank 取高者。
 * macOS 上路径与 prefix 一律 NFC:git 默认(core.precomposeunicode)输出 NFC,关掉 precompose 的仓库输出磁盘原样(可能 NFD);
 * renderer 查询侧(gitRelPath)同样归一成 NFC,两边才对得上。其余平台原样(只差规范化的两个名字是不同文件,VSCode 按 URI 精确查表)。
 */
export function parsePorcelainZ(stdout: string, rawPrefix: string, platform: NodeJS.Platform = process.platform): GitStatusEntry[] {
  const nfc = nfcOnMac(platform);
  const prefix = nfc(rawPrefix);
  const byPath = new Map<string, Classified>();
  const tokens = stdout.split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.length < 4 || token[2] !== ' ') continue;
    const xy = token.slice(0, 2);
    const path = nfc(token.slice(3));
    if (xy[0] === 'R' || xy[0] === 'C' || xy[1] === 'R' || xy[1] === 'C') i++; // 跳过旧路径
    const c = classifyXY(xy);
    if (!c) continue;
    let rel: string;
    if (path.startsWith(prefix)) {
      rel = path.slice(prefix.length);
    } else if (path.endsWith('/') && prefix.startsWith(path)) {
      rel = '';
    } else {
      continue;
    }
    const prev = byPath.get(rel);
    if (!prev || c.rank > prev.rank) byPath.set(rel, c);
    if (byPath.size >= GIT_STATUS_MAX_ENTRIES) break;
  }
  const out: GitStatusEntry[] = [];
  for (const [p, c] of byPath) out.push([p, c.kind, c.letter]);
  return out;
}

/** status 输出里有暂存区新增 / 删除(可能是跨工作区边界的重命名被 pathspec 拆开的两半)。 */
export function hasIndexAddOrDelete(stdout: string): boolean {
  return stdout.split('\0').some((t, i, all) => {
    if (t.length < 4 || t[2] !== ' ') return false;
    // 重命名 / 复制记录的下一项是旧路径,不是记录
    const prev = all[i - 1];
    if (prev !== undefined && prev.length >= 4 && prev[2] === ' ' && /[RC]/.test(prev.slice(0, 2))) return false;
    return t[0] === 'A' || t[0] === 'D';
  });
}

/**
 * 工作区是仓库子目录时 status 带 pathspec `.`,跨工作区边界的暂存区重命名被拆成 `A 新路径` / `D 旧路径`(VSCode 在仓库顶层跑
 * status,得到 `R 旧 -> 新`:新路径显示重命名,旧路径不装饰)。按不带 pathspec 的 `diff --cached --name-status -z -M`
 *(`R100\0旧\0新\0`)把两半拼回:`A` 新路径 → `R` 记录(补上旧路径);只有暂存区删除(`D `)的旧路径去掉,工作区另有改动的
 *(`DM` 一类不会出现;`D?` 只看工作区那一列)把暂存区那列清空。
 */
export function rejoinCrossBoundaryRenames(statusOut: string, diffOut: string): string {
  const renamedTo = new Map<string, string>();
  const renamedFrom = new Set<string>();
  const d = diffOut.split('\0');
  for (let i = 0; i < d.length; i++) {
    const code = d[i]!;
    if (code.startsWith('R') && i + 2 < d.length) {
      renamedTo.set(d[i + 2]!, d[i + 1]!);
      renamedFrom.add(d[i + 1]!);
      i += 2;
    } else if (code.startsWith('C') && i + 2 < d.length) {
      i += 2;
    } else if (code !== '') {
      i += 1;
    }
  }
  if (renamedTo.size === 0) return statusOut;
  const tokens = statusOut.split('\0');
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.length < 4 || t[2] !== ' ') {
      out.push(t);
      continue;
    }
    const xy = t.slice(0, 2);
    const p = t.slice(3);
    if (/[RC]/.test(xy)) {
      out.push(t, tokens[i + 1] ?? '');
      i++;
    } else if (xy[0] === 'A' && renamedTo.has(p)) {
      out.push(`R${xy[1]} ${p}`, renamedTo.get(p)!);
    } else if (xy[0] === 'D' && renamedFrom.has(p)) {
      if (xy[1] !== ' ') out.push(` ${xy[1]} ${p}`);
    } else {
      out.push(t);
    }
  }
  return out.join('\0');
}

/**
 * 读子模块登记的参数:工作区根所在仓库顶层的 `.gitmodules`(VSCode Repository.getSubmodules 读同一文件)。cwd 是工作区根
 *(可能是仓库子目录),git 把相对路径接在 `--show-prefix` 之后解析,故按前缀层数回到顶层。`--file` 默认不跟随 include,只读不执行程序。
 */
export function gitmodulesArgs(rawPrefix: string): string[] {
  const depth = rawPrefix.split('/').filter((s) => s !== '').length;
  return ['config', '--file', `${'../'.repeat(depth)}.gitmodules`, '-z', '--get-regexp', '^submodule\\..*\\.(path|url)$'];
}

/** gitmodulesArgs 的输出(`键\n值\0`)→ 子模块路径(相对仓库根);只认同时有 path 与 url 的节(VSCode parseGitmodules)。 */
export function parseGitmodulesPaths(stdout: string): string[] {
  const sections = new Map<string, { path?: string; url?: string }>();
  for (const rec of stdout.split('\0')) {
    const nl = rec.indexOf('\n');
    const m = nl < 0 ? null : /^submodule\.(.+)\.(path|url)$/.exec(rec.slice(0, nl));
    if (!m) continue;
    const s = sections.get(m[1]!) ?? {};
    s[m[2] as 'path' | 'url'] = rec.slice(nl + 1);
    sections.set(m[1]!, s);
  }
  return [...sections.values()].filter((s) => s.path && s.url).map((s) => s.path!);
}

/**
 * 子模块路径(相对仓库根)→ 工作区根内的子模块条目 submodule / S,覆盖其 status 记录(有新提交的 ` M sub`);未修改的子模块另补一条
 *(VSCode collectSubmoduleDecorationData 最后执行,覆盖为 { badge: 'S', tooltip: 'Submodule' },不向上传播)。
 */
export function withSubmodules(
  entries: readonly GitStatusEntry[],
  repoPaths: readonly string[],
  rawPrefix: string,
  platform: NodeJS.Platform = process.platform,
): GitStatusEntry[] {
  const nfc = nfcOnMac(platform);
  const prefix = nfc(rawPrefix);
  const subs = new Set<string>();
  for (const raw of repoPaths) {
    const p = nfc(raw).replace(/\/+$/, '');
    if (p.length > prefix.length && p.startsWith(prefix)) subs.add(p.slice(prefix.length));
  }
  const out: GitStatusEntry[] = entries.map((e) => (subs.has(e[0]) ? [e[0], 'submodule', 'S'] : e));
  const seen = new Set(entries.map((e) => e[0]));
  for (const s of subs) if (!seen.has(s)) out.push([s, 'submodule', 'S']);
  return out;
}

/** detached HEAD 显示的 SHA 长度(VSCode git 扩展 Repository.headLabel:`HEAD.commit.substr(0, 8)`)。 */
export const GIT_DETACHED_SHA_LENGTH = 8;

/**
 * `status --porcelain=v1 --branch` 的分支头记录(`## …`)→ HEAD。git wt-status.c wt_shortstatus_print_tracking 的形态:
 * `## <分支>`,可带 `...<上游>`,再可带 ` [ahead N]` / ` [behind N]` / ` [ahead N, behind M]` / ` [gone]`;尚无提交的分支前缀
 * `No commits yet on `(旧版 git:`Initial commit on `),同样可带上游(如克隆空仓库:`## No commits yet on main...origin/main [gone]`);
 * detached:`## HEAD (no branch)`(name 留空由调用方补 SHA)。先去掉上游与方括号部分,再认前缀。分支名不含空格与 `..`
 * (git check-ref-format),故截到首个 `...` 即可。不是分支头 → null。
 */
export function parseBranchHeader(token: string): GitHead | null {
  if (!token.startsWith('## ')) return null;
  let rest = token.slice(3).replace(/ \[[^\]]*\]$/, '');
  const dots = rest.indexOf('...');
  if (dots >= 0) rest = rest.slice(0, dots);
  if (rest === 'HEAD (no branch)') return { name: '', detached: true };
  // 分支名不含 ASCII 空格(isBranchNameText 再查控制字符)
  const unborn = /^(?:No commits yet|Initial commit) on ([^ ]+)$/.exec(rest);
  const name = unborn ? unborn[1]! : rest;
  return isBranchNameText(name) ? { name, detached: false } : null;
}

/**
 * 分支名形态:非空、不含 ASCII 控制字符与空格(git check-ref-format 的口径)。全角空格 / NBSP 等 Unicode 空白是合法分支名
 *(中文输入法下易打出),不能按 JS `\s` 拒 —— 否则状态栏不显示分支。
 */
function isBranchNameText(name: string): boolean {
  if (name === '') return false;
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    if (c <= 0x20 || c === 0x7f) return false;
  }
  return true;
}

/** 列出全部配置键及其作用域(`scope\0key\0` 交替);无条目时也退出 0(不像 --get-regexp 无匹配退出 1)。 */
export const GIT_CONFIG_LIST_ARGS: readonly string[] = ['config', '--list', '--show-scope', '-z', '--name-only'];

/**
 * GIT_CONFIG_LIST_ARGS 的输出(`scope\0key\0` 交替)。`--show-scope` 要 git 2.26+:旧版(Ubuntu 20.04 自带 2.25、Debian 10 的 2.20)
 * 报未知选项 → 改为分别列仓库作用域的键(`--local --includes`;`--worktree` 要 2.20+,更旧的没有 worktree 配置,失败即略过),
 * 拼成同样的格式。此前旧版 git 上整个查询失败,装饰与状态栏分支全不显示。
 */
async function repoScopedConfigKeys(exec: GitExec, root: string): Promise<string> {
  try {
    return await exec(GIT_CONFIG_LIST_ARGS, root);
  } catch (err) {
    // 只有 git 不认选项(用法错误,退出码 129)才改列;超时 / 输出超限 / 被杀等(仓库内容可以造成)照样失败 —— fail-closed,不跑 status
    if (!isGitUsageError(err)) throw err;
    const keys = (out: string, scope: string): string =>
      out
        .split('\0')
        .filter((k) => k !== '')
        .map((k) => `${scope}\0${k}\0`)
        .join('');
    let local: string;
    try {
      local = await exec(['config', '--local', '--includes', '--list', '-z', '--name-only'], root);
    } catch {
      throw err;
    }
    // config.worktree 只在仓库开了 extensions.worktreeConfig 时才读(git 只认仓库 config 本身里的值,不经 include):没开就不列(有链接的
    // worktree 时 `--worktree` 直接报错 128,曾把这类仓库整个查询判失败;键在但值为 false / 只在 include 文件里设同样)。开了:
    // --worktree 要 2.20+,更旧的 git 不认(129)也就不读它,略过;其它失败照样 fail-closed
    let worktree = '';
    if (await worktreeConfigEnabled(exec, root)) {
      try {
        worktree = await exec(['config', '--worktree', '--includes', '--list', '-z', '--name-only'], root);
      } catch (e) {
        if (!isGitUsageError(e)) throw e;
      }
    }
    return keys(local, 'local') + keys(worktree, 'worktree');
  }
}

/** 仓库 config 本身(不经 include)里 extensions.worktreeConfig 为真。没设(退出码 1)→ false;其它失败(值不是布尔等)照样抛出。 */
async function worktreeConfigEnabled(exec: GitExec, root: string): Promise<boolean> {
  try {
    return (await exec(['config', '--local', '--no-includes', '--bool', '--get', 'extensions.worktreeConfig'], root)).trim() === 'true';
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === 1) return false;
    throw err;
  }
}

/** git 以用法错误退出(未知选项等,退出码 129)。 */
function isGitUsageError(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === 129;
}

/** 由打开的目录自身控制的配置作用域(`.git/config`、`config.worktree` 及它们 include 的文件)。 */
const REPO_CONFIG_SCOPES = new Set(['local', 'worktree']);

/**
 * 从 GIT_CONFIG_LIST_ARGS 的输出取仓库作用域定义的 filter 驱动名(子节名区分大小写,可含 `.` `=`),返回把它们全部
 * 置空的命令行作用域配置。用户 / 系统级配置的 filter(如 git-lfs)是用户自己装的程序,照常运行。
 */
export function repoFilterOverrides(stdout: string): GitConfigOverrides {
  const tokens = stdout.split('\0');
  const names = new Set<string>();
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    if (!REPO_CONFIG_SCOPES.has(tokens[i]!)) continue;
    const key = tokens[i + 1]!;
    // 键形如 filter.<子节>.<变量>;节名与变量名 git 已转小写,子节原样
    if (!key.startsWith('filter.')) continue;
    const dot = key.lastIndexOf('.');
    if (dot <= 'filter.'.length) continue;
    names.add(key.slice('filter.'.length, dot));
  }
  const out: [string, string][] = [];
  for (const name of names) {
    out.push([`filter.${name}.clean`, ''], [`filter.${name}.smudge`, ''], [`filter.${name}.process`, '']);
    out.push([`filter.${name}.required`, 'false']);
  }
  return out;
}

/**
 * main 内部的快照:另带仓库的 git 目录(`rev-parse --absolute-git-dir`,供 git-dir-watch 监听;不发给 renderer),
 * 以及工作区是仓库子目录时仓库顶层到工作区根之间(不含工作区根)的各级目录(ignoreFileDirs:其中的 `.gitignore` 影响工作区内
 * 装饰,工作区 fs watch 看不到;git-dir-watch 只看这些目录下的 `.gitignore`)。
 */
export interface GitRepoSnapshot extends GitStatusSnapshot {
  readonly gitDir: string;
  readonly ignoreFileDirs?: readonly string[];
  /** 公共 git 目录(`--git-common-dir`;链接的 worktree 的 `info/exclude` / config 在这里,不在它自己的 git 目录)。 */
  readonly commonDir?: string;
}

/**
 * 是仓库但本轮查询失败(main 内部;带 gitDir 以便照常监听 git 目录,恢复后自动刷新)。发给 renderer 时为 GIT_STATUS_FAILED;
 * status 失败(如超时)时 HEAD 另行单独读到 → 一并带上(分支项照常,装饰保留上一份)。
 */
export interface GitRepoFailed {
  readonly failed: true;
  /** 缺省:rev-parse 本身瞬时失败(超时 / 起不了进程),连 git 目录都没读到 —— 监听保持原样。 */
  readonly gitDir?: string;
  readonly ignoreFileDirs?: readonly string[];
  readonly commonDir?: string;
  readonly head?: GitHead;
}

/** 仓库顶层(`--show-toplevel`)+ 工作区根的前缀 → 顶层到工作区根之间(不含工作区根)的各级目录;工作区即顶层 / 取不到顶层 → 空。 */
export function ignoreFileDirsOf(toplevel: string, rawPrefix: string): string[] {
  if (toplevel === '') return [];
  const segs = rawPrefix.split('/').filter((s) => s !== '');
  const out: string[] = [];
  for (let i = 0; i < segs.length; i++) out.push(path.join(toplevel, ...segs.slice(0, i)));
  return out;
}

export type GitRepoQueryResult = GitRepoSnapshot | GitRepoFailed | null;

/** execFile 因输出超过 maxBuffer 被终止(Node:ERR_CHILD_PROCESS_STDIO_MAXBUFFER)。 */
export function isOutputOverflow(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
}

/**
 * git 命令的瞬时失败:超时被杀(killed / signal)、起不了进程(EAGAIN / EMFILE / ENFILE / ENOMEM)、输出超限。
 * 区别于「git 正常退出并报不是仓库」(数字退出码)与「未装 git」(ENOENT):后两者才是确定的非仓库。
 */
export function isTransientGitFailure(err: unknown): boolean {
  const e = err as { killed?: unknown; signal?: unknown; code?: unknown } | null;
  if (e === null || typeof e !== 'object') return false;
  if (e.killed === true || (typeof e.signal === 'string' && e.signal !== '')) return true;
  return e.code === 'EAGAIN' || e.code === 'EMFILE' || e.code === 'ENFILE' || e.code === 'ENOMEM' || isOutputOverflow(err);
}

/**
 * 在 root 跑 rev-parse + config + status。rev-parse 瞬时失败(isTransientGitFailure)→ 不带 gitDir 的 failed(保留上一份、监听不动;
 * 否则一次超时就清空全部装饰与分支项并释放 git 目录监听)。rev-parse 失败 / 不在工作树内 → null(非仓库 / 未装 git:清空)。
 * 之后读配置或 status 失败(超时、index 读不了 …)→ failed(renderer 保留上一份;读不到配置时 fail-closed,不冒险跑 status);
 * status 失败时 HEAD 用 symbolic-ref / rev-parse 单独读,读到则随 failed 带上(超时的慢仓库分支项照常显示)。
 * status 输出超限(每次都会超)→ 本轮无装饰(entries 空),HEAD 另用 symbolic-ref / rev-parse 单独读,分支项照常显示。
 * 未跟踪文件用 `-uall`(VSCode git 扩展默认):逐个列出未跟踪目录下的文件,目录颜色只由其下文件向上传播 —— 空目录不着色;
 * git 不进入嵌套仓库,嵌套仓库只出一条 `?? dir/`(renderer 只给该目录本身着色,其内已提交的文件不标 U)。
 */
export async function queryGitStatus(root: string, exec: GitExec = execGit): Promise<GitRepoQueryResult> {
  let head: string;
  try {
    head = await exec(
      ['rev-parse', '--is-inside-work-tree', '--show-prefix', '--absolute-git-dir', '--show-toplevel', '--git-common-dir'],
      root,
    );
  } catch (err) {
    return isTransientGitFailure(err) ? { failed: true } : null;
  }
  let lines = head.split('\n');
  if (lines[0]?.trim() !== 'true') return null;
  // rev-parse 没有 -z:路径含换行(目录名 `a\nb`)时多出行、按行号取值全部错位 → 逐项单独读(各自整段输出去末尾换行)
  if (lines.length > 6) {
    try {
      const one = async (flag: string) => (await exec(['rev-parse', flag], root)).replace(/\r?\n$/, '');
      lines = ['true', await one('--show-prefix'), await one('--absolute-git-dir'), await one('--show-toplevel'), await one('--git-common-dir')];
    } catch (err) {
      return isTransientGitFailure(err) ? { failed: true } : null;
    }
  }
  const prefix = (lines[1] ?? '').replace(/\r$/, '');
  const gitDir = (lines[2] ?? '').replace(/\r$/, '');
  const ignoreFileDirs = ignoreFileDirsOf((lines[3] ?? '').replace(/\r$/, ''), prefix);
  // `--git-common-dir` 可能是相对路径(仓库内子目录里是 `../.git` 一类),相对 git 的物理 cwd:root 经符号链接时按逻辑路径
  // 折叠 `..` 会算错 → 按 realpath(root) 解析(取不到 → 按 root)
  const rawCommon = (lines[4] ?? '').replace(/\r$/, '');
  const commonDir =
    rawCommon === ''
      ? undefined
      : path.isAbsolute(rawCommon)
        ? rawCommon
        : path.resolve(await realpath(root).catch(() => root), rawCommon);
  const extras = commonDir === undefined ? {} : { commonDir };
  let config: GitConfigOverrides;
  try {
    config = repoFilterOverrides(await repoScopedConfigKeys(exec, root));
  } catch {
    return { failed: true, gitDir, ignoreFileDirs, ...extras };
  }
  let out: string;
  try {
    out = await exec(
      [
        'status',
        '--porcelain=v1',
        '--branch',
        '-z',
        '--ignored=matching',
        '--untracked-files=all',
        '--ignore-submodules=dirty',
        '--',
        '.',
      ],
      root,
      config,
    );
  } catch (err) {
    const head = await readHead(root, gitDir, exec);
    if (isOutputOverflow(err)) return { root, entries: [], head, gitDir, ignoreFileDirs, ...extras };
    // 超时等失败:装饰保留上一份,但 HEAD 单独读到就带上(VSCode 单独 getHEADRef;否则慢仓库的分支项永远不出现)
    return head === null ? { failed: true, gitDir, ignoreFileDirs, ...extras } : { failed: true, gitDir, ignoreFileDirs, ...extras, head };
  }
  // 工作区是子目录、有暂存区新增 / 删除:可能是跨边界重命名被 pathspec 拆开,按整个仓库的暂存区重命名拼回(读失败 → 照原样)
  if (prefix !== '' && hasIndexAddOrDelete(out)) {
    // 重命名检测同 status:status.renames(未设 → diff.renames,diff 不带 -M 时同样按它)
    // 未设(退出 1)→ null;copies / copy → 开;其余按 git 布尔解析(只写键名 = true、`renames =` 空值 = false,同 git_config_rename)
    const raw = await exec(['config', '--get', 'status.renames'], root).then(
      (out) => out.trim().toLowerCase(),
      () => null,
    );
    const statusRenames =
      raw === null || raw === 'copies' || raw === 'copy'
        ? raw
        : await exec(['config', '--type=bool', '--get', 'status.renames'], root).then(
            (out) => out.trim(),
            () => 'true',
          );
    if (statusRenames !== 'false') {
      const m = statusRenames === null ? [] : ['-M'];
      const renames = await exec(['-c', 'diff.relative=false', 'diff', '--cached', '--name-status', '-z', ...m, '--no-ext-diff', '--no-textconv'], root, config).catch(() => '');
      out = rejoinCrossBoundaryRenames(out, renames);
    }
  }
  // 读不到 .gitmodules(不存在时退出 1)→ 无子模块,不影响本轮
  const submodules = parseGitmodulesPaths(await exec(gitmodulesArgs(prefix), root).catch(() => ''));
  const entries = withSubmodules(parsePorcelainZ(out, prefix), submodules, prefix);
  // 未设(退出 1)= false(git 默认):大小写敏感的卷上只差大小写的是两个文件,装饰不折叠;其它失败(超时等)→ 不带,renderer 按平台
  const ignoreCaseOut = await exec(['config', '--type=bool', '--get', 'core.ignorecase'], root).catch((err: unknown) =>
    (err as { code?: unknown } | null)?.code === 1 ? '' : null,
  );
  const headInfo = await headOf(out, root, gitDir, exec);
  if (ignoreCaseOut === null) return { root, entries, head: headInfo, gitDir, ignoreFileDirs, ...extras };
  return { root, entries, head: headInfo, ignoreCase: ignoreCaseOut.trim() === 'true', gitDir, ignoreFileDirs, ...extras };
}

/** 变基状态目录(VSCode Repository.getRebaseCommit:`<gitdir>/rebase-merge` 交互式 / merge 后端,`rebase-apply` apply 后端)。 */
const REBASE_STATE_DIRS = ['rebase-merge', 'rebase-apply'] as const;
/** head-name 读取上限(内容是一个 ref 名;防仓库里放的大文件 / 设备文件)。 */
const REBASE_HEAD_NAME_MAX_BYTES = 1024;

/**
 * 变基进行中?读 gitDir(`rev-parse --absolute-git-dir`:链接的 worktree / 子模块是它们自己的 git 目录)下变基状态目录里的
 * head-name(变基前所在分支,`refs/heads/<分支>`;从 detached HEAD 开始的变基是 `detached HEAD`)。
 * 不在变基 → undefined;在变基 → 分支名(取不到 / 不是分支 → '')。
 */
export async function readRebaseBranch(gitDir: string): Promise<string | undefined> {
  if (!path.isAbsolute(gitDir)) return undefined;
  for (const dir of REBASE_STATE_DIRS) {
    let handle;
    try {
      // 工作区内容可控的路径:head-name 是 FIFO 时阻塞式 open 永不返回,占住线程池线程与 git 状态的并发名额
      handle = await openForReadNonBlocking(path.join(gitDir, dir, 'head-name'));
    } catch {
      continue;
    }
    try {
      if (!(await handle.stat()).isFile()) return '';
      const buf = Buffer.alloc(REBASE_HEAD_NAME_MAX_BYTES);
      const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
      const ref = buf.toString('utf8', 0, bytesRead).replace(/[\r\n]+$/, '');
      const name = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : '';
      // 不合法 → 当取不到
      return isBranchNameText(name) ? name : '';
    } catch {
      return '';
    } finally {
      await handle.close().catch(() => undefined);
    }
  }
  return undefined;
}

/**
 * status 输出首条记录即分支头;detached 时再读 HEAD 提交(读不到 → null,不影响装饰)。detached 且在变基中(VSCode
 * CheckoutStatusBar 的「(Rebasing)」)→ rebasing,名称取变基前所在的分支(取不到 → 短 SHA)。
 */
async function headOf(statusOut: string, root: string, gitDir: string, exec: GitExec): Promise<GitHead | null> {
  const end = statusOut.indexOf('\0');
  const head = parseBranchHeader(end < 0 ? statusOut : statusOut.slice(0, end));
  if (head === null || !head.detached) return head;
  return detachedHead(root, gitDir, exec);
}

/**
 * 不经 status 单独读 HEAD(status 输出超限时):`symbolic-ref -q HEAD` 去 `refs/heads/`(VSCode git 扩展 getHEAD 的 git 回退路径;
 * 尚无提交的分支同样给分支名)→ 分支;不是符号引用(detached,退出 1)→ 同 headOf 的 detached 处理。
 */
export async function readHead(root: string, gitDir: string, exec: GitExec): Promise<GitHead | null> {
  let name: string;
  try {
    // 与 status 分支头同一写法(状态栏不随 status 是否超限换写法):只去 refs/heads/,其它符号引用(HEAD 被设成指向
    // refs/remotes/origin/x)照 status 给完整引用名。不用 --short:有同名 tag 时它输出消歧过的 `heads/main`
    const ref = (await exec(['symbolic-ref', '-q', 'HEAD'], root)).replace(/[\r\n]+$/, '');
    name = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref;
  } catch {
    return detachedHead(root, gitDir, exec);
  }
  return isBranchNameText(name) ? { name, detached: false } : null;
}

async function detachedHead(root: string, gitDir: string, exec: GitExec): Promise<GitHead | null> {
  const rebaseBranch = await readRebaseBranch(gitDir);
  if (rebaseBranch) return { name: rebaseBranch, detached: false, rebasing: true };
  try {
    const sha = (await exec(['rev-parse', '--verify', '--quiet', 'HEAD'], root)).trim();
    if (!/^[0-9a-f]{7,}$/i.test(sha)) return null;
    const name = sha.slice(0, GIT_DETACHED_SHA_LENGTH);
    return rebaseBranch === '' ? { name, detached: true, rebasing: true } : { name, detached: true };
  } catch {
    return null;
  }
}

export interface GitStatusService {
  status(root: string): Promise<GitRepoQueryResult>;
}

export function createGitStatusService(
  exec: GitExec = execGit,
  maxConcurrent: number = GIT_STATUS_MAX_CONCURRENT,
): GitStatusService {
  let active = 0;
  const waiters: (() => void)[] = [];
  const acquire = async (): Promise<void> => {
    if (active < maxConcurrent) {
      active++;
      return;
    }
    await new Promise<void>((resolve) => waiters.push(resolve));
  };
  const release = (): void => {
    const next = waiters.shift();
    if (next) next();
    else active--;
  };

  const running = new Map<string, Promise<GitRepoQueryResult>>();
  const queued = new Map<string, Promise<GitRepoQueryResult>>();

  return {
    status(root) {
      const pending = queued.get(root);
      if (pending) return pending;
      const prev = running.get(root);
      const self: { p?: Promise<GitRepoQueryResult> } = {};
      const p = (async () => {
        await prev; // 无在跑时也让出一拍:此后 self.p 已赋值
        queued.delete(root);
        running.set(root, self.p!);
        await acquire();
        try {
          return await queryGitStatus(root, exec);
        } finally {
          release();
          if (running.get(root) === self.p) running.delete(root);
        }
      })();
      self.p = p;
      queued.set(root, p);
      return p;
    },
  };
}

/**
 * git:status 处理:根取自发送窗口的工作区登记(renderer 不能指定 cwd)。renderer 带上它期望的根:与登记根不符(换根时
 * 子组件 effect 先于 App 的 notify-root 跑到这里,或从「未打开文件夹」首次打开、登记尚未到达)→ STALE,不跑 git。
 */
export function makeGitStatusHandler(
  service: GitStatusService,
  getRoot: (windowId: number) => string | null,
) {
  return (win: { readonly id: number }, expectedRoot: string): Promise<GitRepoQueryResult | GitStatusStale> => {
    const root = getRoot(win.id);
    return root === null || root !== expectedRoot ? Promise.resolve(GIT_STATUS_STALE) : service.status(root);
  };
}
