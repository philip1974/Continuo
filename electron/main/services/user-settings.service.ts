// 用户设置值与快捷键覆盖的权威存储(此前在 renderer localStorage:Chromium 延迟数秒才把 localStorage 刷到磁盘,改完后
// 主进程崩溃 / 强杀 / 断电会丢掉刚改的设置)。
// 对齐 VSCode:`User/settings.json` / `User/keybindings.json`,每次修改立即写盘(configurationEditing / keybindingEditing 经 Queue
// 串行编辑并保存),写盘 fsync(diskFileSystemProvider 关闭写句柄前 fdatasync);这里再用原子写(临时文件 + fsync + rename)。
// 文件名不用 settings.json:那是 main 自己的 {version, locale} 严格 schema(加字段会让旧版本把它当损坏隔离)。
//
// 落盘时机:UPDATE / IMPORT 在 main 串行队列里读-改-写,rename 完成后才更新内存、广播并回复 renderer —— IPC 返回后进程被
// kill -9 / 断电也不丢;丢失窗口只剩「renderer 发起 → main rename 完成」这几毫秒。
//
// 数据安全(同 trusted-domains.service):
// - 缺文件 = 空记录,needsImport(首次启动新版本:renderer 把旧 localStorage 迁入,见 importUserSettings)。
// - 读得出来但内容不对(JSON 坏 / 非对象 / 条目非法 / 超大)= 损坏:原文件隔离为 `.corrupt` 留证,合法条目抢救出来立即写回,
//   之后照常写盘(不因一次损坏让以后的修改永远存不下来;文件存在 → 也不会再从旧 localStorage 迁入陈旧值)。
// - 读不出来(权限 / IO 错误,内容未知)→ 本次运行按空记录,修改只留在内存(各窗口照常同步),**不写盘**(不拿「读不出来」
//   当「空」覆盖原文件);renderer 据 persistBlocked 提示「本次修改不会保存」。
// BDD: src/__tests__/user-settings-main-store/
import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import { atomicWriteJsonCapped, isWritable } from '../lib/atomic-write';

// 用户可手改、常被链接到 dotfiles 仓库的文件:写穿符号链接(VSCode settings.json 同),不把链接换成普通文件
const FOLLOW_SYMLINK = { followSymlink: true } as const;
import { readFileCappedFd } from '../lib/read-fh-capped';
import { isSettingsLocaleKnown } from './settings.service';
import { quarantineCorruptFile } from '../lib/corrupt-snapshot';
import { createSerialQueue } from '../../shared/run-serial-per-key';
import { ownValue, setOwnValue } from '../../shared/own-value';
import { ERROR_CODES } from '../../shared/error-codes';
import { codedError } from '../../shared/error-message';
import {
  USER_SETTINGS_ENTRIES_MAX,
  USER_SETTINGS_FILE_MAX_BYTES,
  USER_SETTINGS_KEY_MAX,
  USER_SETTINGS_SCOPES,
  isUserSettingsValue,
  type UserSettingsExpect,
  type UserSettingsRecord,
  type UserSettingsScope,
  type UserSettingsScopeSnapshot,
  type UserSettingsScopeState,
  type UserSettingsSnapshot,
} from '../../shared/user-settings';
import { isBlankJsonc, parseJsoncText } from '../../shared/parse-json-text';

export const USER_SETTINGS_FILE_NAMES: Readonly<Record<UserSettingsScope, string>> = {
  settings: 'user-settings.json',
  keybindings: 'user-keybindings.json',
};

interface ScopeState {
  record: UserSettingsRecord;
  version: number;
  loaded: boolean;
  /** 文件原本不存在且本次运行还没写过。 */
  missing: boolean;
  /** 读盘 IO 失败:本次运行不写盘。 */
  writeBlocked: boolean;
  /**
   * 文件有语法错误(用户手改到一半):文件原样留着,修好之前拒绝写入(VSCode configurationEditing:hasParseErrors →
   * ERROR_INVALID_CONFIGURATION「请先打开设置文件改正错误」)。此前移成 .corrupt 并写回 {} —— 启动 / 下一次在界面改一项时全部设置被重置。
   */
  invalid: boolean;
  /** 加载时文件损坏但只读、未隔离:解锁后第一次写回前补留 .corrupt(否则非法条目原文被抹掉)。 */
  quarantinePending: boolean;
  /** 上次读 / 写盘后文件的 inode、大小、修改时间(null = 不存在):对不上 = 被外部改过,修改前先重读。 */
  signature: string | null;
}

const freshState = (): ScopeState => ({
  record: {},
  version: 0,
  loaded: false,
  missing: false,
  writeBlocked: false,
  invalid: false,
  quarantinePending: false,
  signature: null,
});

async function fileSignature(file: string): Promise<string | null> {
  try {
    const st = await fs.stat(file);
    return `${st.ino}:${st.size}:${st.mtimeMs}`;
  } catch {
    return null;
  }
}

const states: Record<UserSettingsScope, ScopeState> = { settings: freshState(), keybindings: freshState() };
const queues = { settings: createSerialQueue(), keybindings: createSerialQueue() };
const listeners = new Set<(scope: UserSettingsScope, state: UserSettingsScopeState) => void>();
// 版本跨 scope 共用一个单调计数(只需每个 scope 内单调)。
let versionCounter = 0;

const fileOf = (scope: UserSettingsScope): string =>
  path.join(app.getPath('userData'), USER_SETTINGS_FILE_NAMES[scope]);

/** 合法条目(有界迭代);`clean` = 原对象每一项都合法且未超条目上限。 */
function sanitize(input: Record<string, unknown>): { record: UserSettingsRecord; clean: boolean } {
  const record: UserSettingsRecord = {};
  let clean = true;
  let n = 0;
  for (const k in input) {
    if (!Object.prototype.hasOwnProperty.call(input, k)) continue;
    const v = input[k];
    if (k.length > USER_SETTINGS_KEY_MAX || !isUserSettingsValue(v)) {
      clean = false;
      continue;
    }
    if (n >= USER_SETTINGS_ENTRIES_MAX) {
      clean = false;
      break;
    }
    setOwnValue(record, k, v);
    n += 1;
  }
  return { record, clean };
}

function parseRecord(text: string): { record: UserSettingsRecord; clean: boolean; syntaxError?: boolean } {
  let json: unknown;
  try {
    // JSONC(同 VSCode settings.json / keybindings.json):用户手改时常带注释 / 尾逗号
    json = parseJsoncText(text);
  } catch {
    // 空文件 / 只有注释:VSCode 当 {},不算损坏(此前移成 .corrupt、写回 {},用户的注释没了)
    const blank = isBlankJsonc(text);
    return { record: {}, clean: blank, syntaxError: !blank };
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return { record: {}, clean: false };
  return sanitize(json as Record<string, unknown>);
}

async function loadScope(scope: UserSettingsScope): Promise<void> {
  const st = states[scope];
  if (st.loaded) return;
  const file = fileOf(scope);
  let text: string | null;
  try {
    const r = await readFileCappedFd(file, USER_SETTINGS_FILE_MAX_BYTES);
    text = r.tooLarge ? null : (r.text as string);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      st.missing = true;
      st.signature = null;
    } else {
      st.writeBlocked = true;
      console.warn(`[user-settings] ${scope}: read failed; changes will not be saved this session`, err);
    }
    // 有语法错误的文件被删掉 / 读不到了:不再算「语法错误」(此前标记留着,本次运行之后的修改全被拒,直到重启)
    st.invalid = false;
    st.record = {};
    st.version = ++versionCounter;
    st.loaded = true;
    return;
  }
  const parsed = text === null ? { record: {}, clean: false } : parseRecord(text);
  // 结果先留在局部,所有 await 结束后一次性提交:getUserSettingsSnapshot 是同步、不排队的读,中途提交会让它读到「新记录 + 旧版本号」;
  // 语法错误时不动 st.record(运行中被改坏 → 内存沿用改坏之前的值;此前先写成空、等签名算完才由调用方还原,期间取快照的窗口
  // 拿到全默认设置,版本号没变也不会再被广播纠正)。首次加载时 st.record 本来就是空。
  const invalid = parsed.syntaxError === true;
  // 每次(重)读按本次结果重定:用户在外部修好文件后不再隔离修好的文件(下面「损坏但只读」一支再置位)
  st.quarantinePending = false;
  if (invalid) {
    console.warn(`[user-settings] ${scope}: file has syntax errors; left as is, changes are rejected until it is fixed`);
  } else if (!parsed.clean && !(await isWritable(file))) {
    // 损坏但只读(用户锁住):不隔离、不写回 —— rename 不看文件只读位,会把只读锁换成可写的新文件(VSCode:只读 settings.json 不改写)。
    // 内存用抢救出的合法条目;之后的修改照常因只读失败
    console.warn(`[user-settings] ${scope}: file is corrupt but read-only; left as is`);
    st.quarantinePending = true;
  } else if (!parsed.clean) {
    // 损坏(含超大):隔离留证,抢救合法条目并写回(空也写:文件存在即「已迁移」,不再从旧 localStorage 迁入陈旧值)。
    console.warn(`[user-settings] ${scope}: file is corrupt; moved aside to .corrupt`);
    await quarantineCorruptFile(file, FOLLOW_SYMLINK);
    try {
      await atomicWriteJsonCapped(file, parsed.record, USER_SETTINGS_FILE_MAX_BYTES, FOLLOW_SYMLINK);
    } catch (err) {
      console.warn(`[user-settings] ${scope}: failed to save salvaged entries`, err);
    }
  }
  const signature = await fileSignature(file);
  if (!invalid) st.record = parsed.record;
  st.invalid = invalid;
  st.signature = signature;
  st.version = ++versionCounter;
  st.loaded = true;
}

/**
 * 运行中文件被外部改过(用户手改 user-settings.json):按磁盘内容重读(VSCode 监听 settings.json 重载)。此前内存只在启动时读一次,
 * 下一次在界面改设置按内存整份重写,外部改动悄悄丢失。在队列内、修改前调用;重读了 → true。
 */
async function reloadIfChangedOnDisk(scope: UserSettingsScope): Promise<boolean> {
  const st = states[scope];
  if (st.writeBlocked || (await fileSignature(fileOf(scope))) === st.signature) return false;
  const before = { record: st.record, version: st.version, missing: st.missing, invalid: st.invalid };
  st.loaded = false;
  st.missing = false;
  await loadScope(scope);
  if (st.writeBlocked) {
    // 重读失败(权限被改、文件被占用等):还原内存状态(此前清成空,各窗口所有设置回到默认),这次修改按写盘失败抛出(renderer
    // 回滚并提示保存失败),不盖掉读不到的内容;不永久封锁写盘,下次修改再试着重读(此前之后的修改全都静默不落盘)
    Object.assign(st, before, { writeBlocked: false, loaded: true });
    throw codedError(ERROR_CODES.FS_DENIED, `${scope}: file changed on disk and could not be re-read`);
  }
  if (st.invalid) {
    // 运行中被改出语法错误(含改坏后又存了一次、仍有错:此前第二次按重读成功,各窗口的设置清成默认):内存里沿用改坏之前的值,
    // 写入由 commit 拒绝;签名已是新的,修好后再重读
    st.record = before.record;
    st.version = before.version;
    return false;
  }
  return true;
}

/** 启动时(建任何窗口之前)读入两类记录;永不抛(失败按上面的降级处理)。renderer 首帧经同步快照拿到它们。 */
export async function loadUserSettings(): Promise<void> {
  await Promise.all(USER_SETTINGS_SCOPES.map((scope) => queues[scope].run(() => loadScope(scope))));
}

const publicState = (st: ScopeState): UserSettingsScopeState => ({ version: st.version, record: st.record });

/** 两类记录的当前快照(同步;loadUserSettings 之前调用得到空记录)。 */
export function getUserSettingsSnapshot(): UserSettingsSnapshot {
  const one = (scope: UserSettingsScope): UserSettingsScopeSnapshot => {
    const st = states[scope];
    return { ...publicState(st), needsImport: st.missing, persistBlocked: st.writeBlocked };
  };
  return { settings: one('settings'), keybindings: one('keybindings') };
}

/** 在队列内:写盘(读盘失败时跳过)成功后才提交内存、递增版本并通知订阅方(各窗口)。 */
async function commit(scope: UserSettingsScope, next: UserSettingsRecord): Promise<void> {
  const st = states[scope];
  if (st.invalid) throw codedError(ERROR_CODES.SETTINGS_FILE_INVALID, `${scope}: ${fileOf(scope)} has syntax errors`);
  if (!st.writeBlocked) {
    // 只读损坏文件已解锁:写回前补留 .corrupt(仍只读时下面的写入照常 EACCES、不动文件)
    if (st.quarantinePending && (await isWritable(fileOf(scope)))) {
      await quarantineCorruptFile(fileOf(scope), FOLLOW_SYMLINK);
      st.quarantinePending = false;
    }
    await atomicWriteJsonCapped(fileOf(scope), next, USER_SETTINGS_FILE_MAX_BYTES, FOLLOW_SYMLINK);
    st.signature = await fileSignature(fileOf(scope));
  }
  st.record = next;
  st.missing = false;
  st.version = ++versionCounter;
  notifyChanged(scope);
}

function notifyChanged(scope: UserSettingsScope): void {
  const state = publicState(states[scope]);
  for (const l of [...listeners]) {
    try {
      l(scope, state);
    } catch (err) {
      console.error('[user-settings] listener failed', err);
    }
  }
}

function countEntries(r: UserSettingsRecord): number {
  let n = 0;
  for (const k in r) if (Object.prototype.hasOwnProperty.call(r, k)) n += 1;
  return n;
}

/**
 * 增量修改一类记录:先删 remove 里的 key,再设 set 里的值(读-改-写都在 main 串行队列内,多窗口并发改不同 key 不互相覆盖)。
 * 无变化不写盘。超条目上限 / 超文件字节上限 → 抛 PAYLOAD_TOO_LARGE,记录不变;写盘失败照样抛,记录不变。
 */
export function updateUserSettings(
  scope: UserSettingsScope,
  set: UserSettingsRecord,
  remove: readonly string[],
  expect?: UserSettingsExpect,
): Promise<UserSettingsScopeState> {
  return queues[scope].run(async () => {
    await loadScope(scope);
    const reloaded = await reloadIfChangedOnDisk(scope);
    const st = states[scope];
    let next: UserSettingsRecord | null = null;
    // 前置条件不满足(按过时记录算出的迁移:旧 id 已被别的窗口迁走 / 恢复默认)→ 不改,返回当前状态
    const unmet =
      expect !== undefined &&
      Object.keys(expect).some((k) => !Object.is(ownValue(st.record, k) ?? null, expect[k] ?? null));
    for (const k of unmet ? [] : remove) {
      if (!Object.hasOwn(st.record, k)) continue;
      next ??= { ...st.record };
      delete next[k];
    }
    for (const k in unmet ? {} : set) {
      if (!Object.prototype.hasOwnProperty.call(set, k)) continue;
      const v = set[k]!;
      if (Object.is(ownValue(next ?? st.record, k), v)) continue;
      next ??= { ...st.record };
      setOwnValue(next, k, v);
    }
    if (next === null) {
      if (reloaded) {
        notifyChanged(scope);
        notifyReloaded(scope);
      }
      return publicState(st);
    }
    try {
      if (countEntries(next) > USER_SETTINGS_ENTRIES_MAX) {
        throw codedError(ERROR_CODES.PAYLOAD_TOO_LARGE, `${scope}: more than ${USER_SETTINGS_ENTRIES_MAX} entries`);
      }
      await commit(scope, next);
    } catch (err) {
      // 重读已成功(内存与签名都已是外部内容):这次修改失败也要把重读到的记录发出去,否则签名已更新、之后再也不会判为重读,
      // 各窗口与 main 的界面语言停在旧值(VSCode 重读 settings.json 成功即 onDidChangeConfiguration,不看随后写入成败)
      if (reloaded) {
        notifyChanged(scope);
        notifyReloaded(scope);
      }
      throw err;
    }
    if (reloaded) notifyReloaded(scope);
    return publicState(st);
  });
}

/**
 * 一次性迁入旧版 renderer localStorage 里的记录:仅当文件原本不存在且本次运行还没写过(needsImport)才生效,否则原样返回当前
 * 状态(多个窗口同时迁入 / 迁入前已有修改 → 只认文件)。
 */
export function importUserSettings(scope: UserSettingsScope, record: UserSettingsRecord): Promise<UserSettingsScopeState> {
  return queues[scope].run(async () => {
    await loadScope(scope);
    const st = states[scope];
    if (!st.missing) return publicState(st);
    const { record: clean } = sanitize(record);
    if (countEntries(clean) === 0) return publicState(st);
    await commit(scope, clean);
    return publicState(st);
  });
}

/** 语言设置项的 id(= renderer GENERAL_LANGUAGE.id)。 */
export const LANGUAGE_SETTING_ID = 'general.language';

async function mtimeMs(file: string): Promise<number | null> {
  try {
    return (await fs.stat(file)).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * 启动时(建窗前)对齐语言:界面语言的权威在 main 的 settings.json(locale),设置项 general.language 在 user-settings.json,
 * 平时两边一起改。general.language 没有覆盖 = 跟随系统语言(VSCode 未设 locale 即跟随系统;恢复默认后系统语言变了 / 恢复默认后
 * 没来得及推 main 就退出 / 关着应用时手删)→ 不论哪边较新都返回系统语言,由调用方在建窗前设成 main 的语言(不交给窗口挂载时推:
 * 别的窗口启动时按可能过时的快照推,会盖掉发起窗口刚选的语言)。有显式覆盖而两边不一致(降级期间旧版本改了语言 / 两次写之间崩溃)
 * → 较新者胜:settings.json 较新 → 把 locale 写进 general.language(等于系统默认则删掉 = 默认);user-settings.json 较新 → 不动
 *(renderer LanguageFromSettings 照常推给 main)。文件不存在(首次迁入还没做)/ 任一边读盘失败(settings.json 读不出时 locale 只是
 * 默认兜底,不能当「较新的选择」)→ 不动。永不抛。返回 main 应改成的语言(无需改 → null)。
 */
export async function adoptNewerLocale(locale: string, systemLocale: string, localeFile: string): Promise<string | null> {
  try {
    return await queues.settings.run(async () => {
      await loadScope('settings');
      const st = states.settings;
      if (st.missing || st.writeBlocked || !isSettingsLocaleKnown()) return null;
      const stored = ownValue(st.record, LANGUAGE_SETTING_ID);
      if ((typeof stored === 'string' ? stored : systemLocale) === locale) return null;
      if (stored === undefined) return systemLocale;
      const [localeAt, settingsAt] = await Promise.all([mtimeMs(localeFile), mtimeMs(fileOf('settings'))]);
      if (localeAt === null || settingsAt === null || localeAt <= settingsAt) return null;
      const next = { ...st.record };
      if (locale === systemLocale) delete next[LANGUAGE_SETTING_ID];
      else setOwnValue(next, LANGUAGE_SETTING_ID, locale);
      await commit('settings', next);
      return null;
    });
  } catch (err) {
    console.warn('[user-settings] language reconcile skipped', err);
    return null;
  }
}

const reloadListeners = new Set<(scope: UserSettingsScope, record: UserSettingsRecord) => void>();

function notifyReloaded(scope: UserSettingsScope): void {
  for (const cb of reloadListeners) {
    try {
      cb(scope, states[scope].record);
    } catch (err) {
      console.warn('[user-settings] reload listener failed', err);
    }
  }
}

/**
 * 运行中重读了被外部改过的文件(此后这次修改也已提交)→ 回调最新记录。外部改动没有发起窗口,本该由发起窗口推给 main 的
 *(界面语言 general.language → main locale)由 main 自己对齐(见 i18n.ipc)。
 */
export function onUserSettingsReloadedFromDisk(cb: (scope: UserSettingsScope, record: UserSettingsRecord) => void): () => void {
  reloadListeners.add(cb);
  return () => reloadListeners.delete(cb);
}

export function onUserSettingsChanged(cb: (scope: UserSettingsScope, state: UserSettingsScopeState) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Test helper。 */
export function _resetUserSettingsForTest(): void {
  states.settings = freshState();
  states.keybindings = freshState();
  queues.settings.reset();
  queues.keybindings.reset();
  listeners.clear();
  reloadListeners.clear();
}
