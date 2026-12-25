// 资源管理器文件操作撤销 / 重做(对齐 VSCode explorer 经 IUndoRedoService 的文件操作撤销):
// 改名 / 移动 → move,新建 / 粘贴复制 / 外部拖入的新文件 → create,删除(移到废纸篓 / 永久删除)→ delete。每个工作区根一份栈
//(renderer 即窗口)。执行前校验全部目标处于预期状态,不满足则不动磁盘;撤销 create = 移到废纸篓,一律先确认(VSCode
// explorer.confirmUndo 默认 "default":新建 / 复制的撤销是破坏性的,confirmBeforeUndo)。
// 删除照 VSCode bulkFileEdits DeleteOperation:删除前读回每个文件的内容(≤ MAX_UNDO_FILE_BYTES,fileActions MAX_UNDO_FILE_SIZE),
// 撤销 = 在原位置重建(位置被占 → 失败,不覆盖);文件夹只记「是文件夹」,撤销重建空文件夹;过大 / 读不了的文件不重建。
// 废纸篓里那份不动(VSCode 同:撤销从内存里的内容重建,不碰废纸篓)。撤销删除不确认(不是破坏性操作);重做删除 = 重新读回再删。
// BDD: src/__tests__/explorer-file-undo/

import type { FsApi } from '@/lib/fs/api';
import type { FsFileStat } from '@shared/fs-channels';
import { ERROR_CODES } from '@shared/error-codes';
import { isSameOrInsidePath, pathEquals } from '@/lib/path-cross';
import { basenamePreserveTrailing, dirname } from './path-utils';
import { isValidLeafName } from '@shared/leaf-name';
import { pendingSavesUnder } from '@/panels/Editor/editor-file-actions';

export const FILE_UNDO_LIMIT = 50;

export interface MovePair {
  readonly from: string;
  readonly to: string;
}

/**
 * 重做 create 的方式;null = 无法重做(外部拖入,内容未保留)。copy 的 paste:由粘贴(而非树内拖放复制)产生。
 */
export type RedoCreate =
  | { readonly type: 'file' | 'dir' }
  | { readonly type: 'copy'; readonly src: string; readonly paste?: true }
  | null;

/**
 * create 的来历:新建 / 粘贴 / 复制(树内拖放复制)/ 导入(外部拖入)。由 redo 推得:复制的 redo 是 copy(粘贴带 paste),
 * 外部拖入的是 null(内容未保留)。VSCode undoLabel:新建 "Create {0}"、粘贴 "Paste {0}"、拖放复制 "Copy {0}"、外部拖入 "Import {0}"。
 */
export type CreateSource = 'create' | 'paste' | 'copy' | 'import';

function createSource(entries: readonly CreatedEntry[]): CreateSource {
  const redo = entries[0]?.redo;
  if (redo === null) return 'import';
  if (redo?.type === 'copy') return redo.paste ? 'paste' : 'copy';
  return 'create';
}

export interface CreatedEntry {
  /**
   * 新建的那一项(一次输入嵌套路径 `a/b/c.ts` 新建时也只是 c.ts:VSCode CreateOperation 撤销只 DeleteEdit 它,
   * 顺带建出的中间目录不删)。
   */
  readonly path: string;
  readonly redo: RedoCreate;
}

/**
 * 删除前读回的一项:file = 内容(撤销时原样写回);dir = 文件夹(撤销重建空文件夹,其下内容不重建,VSCode 同);
 * skipped = 过大(> MAX_UNDO_FILE_BYTES)/ 符号链接(symlink: true)/ 其它类型 / 读不了 —— 撤销不重建,提示可从废纸篓找回
 *(符号链接单独说明原因)。
 */
export type DeletedEntry =
  | { readonly path: string; readonly type: 'file'; readonly content: Uint8Array }
  | { readonly path: string; readonly type: 'dir' }
  | { readonly path: string; readonly type: 'skipped'; readonly symlink?: true };

/** 一次删除读回内容的总量上限:超出的文件按过大处理(撤销栈常驻内存;VSCode 不限总量,这里给栈的内存兜底)。 */
export const MAX_UNDO_DELETE_TOTAL_BYTES = 50 * 1024 * 1024;

export type FileUndoOp =
  | { readonly kind: 'move'; readonly pairs: readonly MovePair[] }
  | { readonly kind: 'create'; readonly entries: readonly CreatedEntry[] }
  | { readonly kind: 'delete'; readonly entries: readonly DeletedEntry[] };

export type FileUndoOutcome =
  | { status: 'empty' | 'busy' | 'cancelled' }
  /**
   * reveal:要在树里定位的项(null = 不定位)。撤销删除时另带 notRestored(未重建的项:过大 / 读不了)、notRestoredLinks
   *(未重建的符号链接)与 emptyFolders(重建成空文件夹的项),调用方据此提示「可从废纸篓找回」。
   */
  | {
      status: 'done';
      reveal: string | null;
      notRestored?: readonly string[];
      notRestoredLinks?: readonly string[];
      emptyFolders?: readonly string[];
    }
  /** path:本次撤销 / 重做的项;existing:目标位置已被它占用(FS_EEXIST,提示写「此位置已存在「…」」)。 */
  | { status: 'failed'; path: string; code: string; message: string; existing?: string };

type UndoFs = Pick<FsApi, 'stat' | 'move' | 'rename' | 'createFile' | 'createDir' | 'copy' | 'readForUndo' | 'writeBinary'>;

export interface FileUndoDeps {
  fs: UndoFs;
  /** 移到废纸篓 + 清理(同资源管理器删除流程;撤销新建、重做删除用);failure = 第一个失败项。 */
  // deleted:removed 里这次真的删掉的(不含本来就已不存在的,见 mutate-actions RemoveResult)
  trash: (paths: string[]) => Promise<{ removed: string[]; deleted: string[]; failure?: { path: string; code: string; message: string } }>;
  /** 路径已移走(editor tab / 展开集合 / 剪贴板跟随)。 */
  onMoved: (from: string, to: string) => void;
  refreshDir: (dir: string) => void;
  /**
   * 撤销新建前确认(撤销新建 = 移到废纸篓,一律确认);unsaved = 其下未保存的编辑器数(确认框同删除确认给出警告);
   * source = 这些项的来历(确认框据此写「撤销新建 / 复制 / 导入」,同 VSCode 的 undoLabel);true = 继续。
   */
  confirmUndoCreate: (paths: string[], unsaved: number, source: CreateSource) => Promise<boolean>;
  /** 这些路径下未保存的编辑器数。 */
  countUnsavedUnder: (paths: readonly string[]) => number;
  /** 撤销 / 重做移动前:会顶掉目标路径上未保存的编辑器时确认;false = 不执行(同 batch-transfer)。 */
  confirmMoveOverUnsaved: (moves: readonly MovePair[]) => Promise<boolean>;
}

interface Stacks {
  undo: FileUndoOp[];
  redo: FileUndoOp[];
  busy: boolean;
  /** recordFileOp 入栈计数:撤销 / 重做在途(await fs)时有没有新操作入栈。 */
  recorded: number;
}
const stacksByRoot = new Map<string, Stacks>();
/** 当前工作区根(dropFileUndoOutsideRoot 记下;undefined = 尚未设过):进行中的操作切根后才完成时不再入旧根的栈。 */
let currentRoot: string | null | undefined;

function stacksFor(root: string): Stacks {
  let s = stacksByRoot.get(root);
  if (!s) {
    s = { undo: [], redo: [], busy: false, recorded: 0 };
    stacksByRoot.set(root, s);
  }
  return s;
}

function pushLimited(stack: FileUndoOp[], op: FileUndoOp): void {
  stack.push(op);
  if (stack.length > FILE_UNDO_LIMIT) stack.splice(0, stack.length - FILE_UNDO_LIMIT);
}

/**
 * 记录一次已完成的文件操作:入撤销栈并清空重做栈。空操作忽略。root 已不是当前工作区根(操作 await 期间切根 / 关闭文件夹,
 * 调用方按闭包里的旧根记录)→ 忽略:旧根的栈已随切根作废。
 */
export function recordFileOp(root: string, op: FileUndoOp): void {
  if (currentRoot !== undefined && (currentRoot === null || !pathEquals(currentRoot, root))) return;
  if (op.kind === 'move' && op.pairs.length === 0) return;
  if (op.kind !== 'move' && op.entries.length === 0) return;
  const s = stacksFor(root);
  s.redo.length = 0;
  s.recorded += 1;
  pushLimited(s.undo, op);
}

/**
 * 删除前为撤销读回这些项(须在删除前、暂停自动保存之后调用)。嵌套在另一项之下的路径并入上级(删上级即删它)。
 * 读失败 / 过大 / 符号链接等 → skipped(删除照常进行,只是撤销不重建它);总量超 MAX_UNDO_DELETE_TOTAL_BYTES 的同样 skipped。
 */
export async function captureForUndo(fs: Pick<FsApi, 'readForUndo'>, paths: readonly string[]): Promise<DeletedEntry[]> {
  const top: string[] = [];
  for (const p of paths) {
    const nested = paths.some((q) => !pathEquals(q, p) && isSameOrInsidePath(q, p));
    if (!nested && !top.some((t) => pathEquals(t, p))) top.push(p);
  }
  let total = 0;
  const out: DeletedEntry[] = [];
  for (const path of top) {
    let entry: DeletedEntry = { path, type: 'skipped' };
    try {
      const r = await fs.readForUndo(path);
      if (r.ok && r.data.kind === 'dir') entry = { path, type: 'dir' };
      else if (r.ok && r.data.kind === 'symlink') entry = { path, type: 'skipped', symlink: true };
      else if (r.ok && r.data.kind === 'file' && total + r.data.content.length <= MAX_UNDO_DELETE_TOTAL_BYTES) {
        total += r.data.content.length;
        entry = { path, type: 'file', content: r.data.content };
      }
    } catch {
      /* 读不了:撤销不重建它 */
    }
    out.push(entry);
  }
  return out;
}

/** 删除完成后要入栈的 delete 操作:只含实际删掉的项(removed 里的,或其下的路径)。 */
export function deleteOpFor(
  entries: readonly DeletedEntry[],
  removed: readonly string[],
): Extract<FileUndoOp, { kind: 'delete' }> {
  return { kind: 'delete', entries: entries.filter((e) => removed.some((r) => pathEquals(r, e.path))) };
}

type Failure = Extract<FileUndoOutcome, { status: 'failed' }>;
const failure = (path: string, code: string, message = code): Failure => ({ status: 'failed', path, code, message });

/**
 * lstat:存在 → 'exists'(带 stat);不存在 → 'missing';其它错误 → Failure(无法确认状态,不动磁盘)。不跟随符号链接:改名 / 移动 /
 * 复制都按链接本身做,悬空链接本身在(此前跟随 → 报不存在,撤销失败且记录出栈;VSCode 磁盘文件系统 stat 对悬空链接不抛错)。
 */
async function probe(fs: UndoFs, path: string, follow = false): Promise<{ st: FsFileStat } | 'missing' | Failure> {
  try {
    const r = await fs.stat(path, { noFollow: !follow });
    if (r.ok) return { st: r.data };
    return r.code === ERROR_CODES.FS_NOT_FOUND ? 'missing' : failure(path, r.code, r.message);
  } catch (err) {
    return failure(path, 'EXCEPTION', err instanceof Error ? err.message : String(err));
  }
}

async function expectExists(fs: UndoFs, path: string): Promise<Failure | FsFileStat> {
  const p = await probe(fs, path);
  if (p === 'missing') return failure(path, ERROR_CODES.FS_NOT_FOUND);
  return 'status' in p ? p : p.st;
}

/** 目标位置空闲且父目录存在;sameAs:同目录只差大小写的改名,目标 stat 到的是源自身(同 inode)也算空闲。 */
async function expectFree(fs: UndoFs, path: string, sameAs?: FsFileStat): Promise<Failure | null> {
  const p = await probe(fs, path);
  if (p !== 'missing') {
    if ('status' in p) return p;
    if (!(sameAs && sameAs.ino === p.st.ino)) return { ...failure(path, ERROR_CODES.FS_EEXIST), existing: path };
  }
  // 父目录跟随符号链接(要往里写:悬空的链接父目录预检就不过,不做半截)
  const parent = await probe(fs, dirname(path), true);
  if (parent === 'missing') return failure(dirname(path), ERROR_CODES.FS_NOT_FOUND);
  return 'status' in parent ? parent : null;
}

const isFailure = (v: unknown): v is Failure => typeof v === 'object' && v !== null && 'status' in v;

/**
 * 把路径的最后一段作为「新叶名」交给 main rename / createDir / createFile 时的名字与对应路径:main 只收 NFC 叶名(E274,
 * fail-closed),磁盘原名可能是 NFD(Finder / HFS+ 拷来的)→ 规整为 NFC,路径随之换成 NFC 写法(只换最后一段,不 trim)。
 * macOS(APFS 不区分规范化形式)上两种写法指同一文件,恢复后磁盘名为 NFC;Linux 上是不同名,恢复出的是 NFC 名。
 */
function nfcLeaf(p: string): { path: string; name: string } {
  const raw = basenamePreserveTrailing(p);
  const name = raw.normalize('NFC');
  return { name, path: name === raw ? p : p.slice(0, p.length - raw.length) + name };
}

/** 执行结果 + 入另一栈的操作(路径按实际落盘的 NFC 写法更新,见 nfcLeaf)。 */
type StepResult = { outcome: FileUndoOutcome; next?: FileUndoOp };

async function runMoves(op: Extract<FileUndoOp, { kind: 'move' }>, forward: boolean, deps: FileUndoDeps): Promise<StepResult> {
  // 同目录改名的目标走 main rename,叶名须 NFC(见 nfcLeaf);跨目录走 move,原样。
  const pairs = op.pairs.map((p) => {
    if (!pathEquals(dirname(p.from), dirname(p.to))) return p;
    return forward ? { from: p.from, to: nfcLeaf(p.to).path } : { from: nfcLeaf(p.from).path, to: p.to };
  });
  return { outcome: await runMoveSteps(pairs, forward, deps), next: { kind: 'move', pairs } };
}

async function runMoveSteps(pairs: readonly MovePair[], forward: boolean, deps: FileUndoDeps): Promise<FileUndoOutcome> {
  const steps = forward ? pairs.map((p) => ({ src: p.from, dst: p.to })) : [...pairs].reverse().map((p) => ({ src: p.to, dst: p.from }));
  for (const { src, dst } of steps) {
    const st = await expectExists(deps.fs, src);
    if (isFailure(st)) return st;
    const sameDir = pathEquals(dirname(src), dirname(dst));
    const busy = await expectFree(deps.fs, dst, sameDir ? st : undefined);
    // 目标被占:失败归到本次撤销 / 重做的项(src),占位的路径放 existing。
    if (busy) return busy.existing !== undefined ? { ...busy, path: src } : busy;
  }
  if (!(await deps.confirmMoveOverUnsaved(steps.map(({ src, dst }) => ({ from: src, to: dst }))))) return { status: 'cancelled' };
  try {
    for (const { src, dst } of steps) {
      const sameDir = pathEquals(dirname(src), dirname(dst));
      const leaf = basenamePreserveTrailing(dst);
      // 原名不满足新建名的可移植规则(`notes~`、`a:b`、`readme.` 等,磁盘上本就存在)时 main rename 会拒 → 走 move(不校验叶名、
      // 同样拒覆盖已有目标);否则撤销失败且这一步出栈丢失(VSCode 撤销改名可恢复任意原名)
      // 其下已打开文件正在保存 → 等写完再动盘(见 pendingSavesUnder)
      const saving = pendingSavesUnder([src]);
      if (saving) await saving;
      const r = sameDir && isValidLeafName(leaf)
        ? await deps.fs.rename(src, leaf)
        : await deps.fs.move(src, dst);
      deps.refreshDir(dirname(src));
      if (!sameDir) deps.refreshDir(dirname(dst));
      if (!r.ok) return failure(src, r.code, r.message);
      deps.onMoved(src, dst);
    }
  } catch (err) {
    return failure(steps[0]!.src, 'EXCEPTION', err instanceof Error ? err.message : String(err));
  }
  return { status: 'done', reveal: forward ? pairs[0]!.to : pairs[0]!.from };
}

async function undoCreate(
  root: string,
  op: Extract<FileUndoOp, { kind: 'create' }>,
  deps: FileUndoDeps,
): Promise<{ outcome: FileUndoOutcome; next?: FileUndoOp }> {
  const paths = op.entries.map((e) => e.path);
  for (const e of op.entries) {
    const st = await expectExists(deps.fs, e.path);
    if (isFailure(st)) return { outcome: st };
  }
  // 撤销新建会把文件移进废纸篓:一律先确认(VSCode confirmBeforeUndo),不因「看起来没改过」就静默删除。
  if (!(await deps.confirmUndoCreate(paths, deps.countUnsavedUnder(paths), createSource(op.entries)))) {
    return { outcome: { status: 'cancelled' } };
  }
  const r = await deps.trash(paths);
  if (r.failure) return { outcome: failure(r.failure.path, r.failure.code, r.failure.message) };
  const parent = dirname(paths[0]!);
  const outcome: FileUndoOutcome = { status: 'done', reveal: pathEquals(parent, root) ? null : parent };
  // 重做记录只含这次真的移进废纸篓的(同删除 / 重做删除):确认框开着时目标被改名 / 移走 → 没有删掉它,照记的话重做会在
  // 已改名的文件旁凭空再建一个旧名的。一项都没删掉 → 不留记录。
  const deleted = new Set(r.deleted);
  const entries = op.entries.filter((e) => deleted.has(e.path));
  return entries.length === 0 ? { outcome } : { outcome, next: { kind: 'create', entries } };
}

async function redoCreate(op: Extract<FileUndoOp, { kind: 'create' }>, deps: FileUndoDeps): Promise<StepResult> {
  // 新建文件 / 文件夹走 main create,叶名须 NFC(见 nfcLeaf);复制走 copy,原样。
  const entries = op.entries.map((e) => (e.redo?.type === 'copy' ? e : { ...e, path: nfcLeaf(e.path).path }));
  const next: FileUndoOp = { kind: 'create', entries };
  return { outcome: await redoCreateEntries(next, deps), next };
}

async function redoCreateEntries(op: Extract<FileUndoOp, { kind: 'create' }>, deps: FileUndoDeps): Promise<FileUndoOutcome> {
  for (const e of op.entries) {
    const busy = await expectFree(deps.fs, e.path);
    if (busy) return busy;
    if (e.redo?.type === 'copy') {
      const src = await expectExists(deps.fs, e.redo.src);
      if (isFailure(src)) return src;
    }
  }
  try {
    for (const e of op.entries) {
      const dir = dirname(e.path);
      const name = basenamePreserveTrailing(e.path);
      const r =
        e.redo?.type === 'copy'
          ? await deps.fs.copy(e.redo.src, e.path)
          : e.redo?.type === 'dir'
            ? await deps.fs.createDir(dir, name)
            : await deps.fs.createFile(dir, name);
      deps.refreshDir(dir);
      if (!r.ok) return failure(e.path, r.code, r.message);
    }
  } catch (err) {
    return failure(op.entries[0]!.path, 'EXCEPTION', err instanceof Error ? err.message : String(err));
  }
  return { status: 'done', reveal: op.entries[0]!.path };
}

/** 撤销删除:原位置全部空闲(且父目录存在)才动手,按记录重建文件内容 / 空文件夹;过大 / 读不了的不重建。 */
async function undoDelete(op: Extract<FileUndoOp, { kind: 'delete' }>, deps: FileUndoDeps): Promise<StepResult> {
  // 文件夹走 main createDir 重建,叶名须 NFC(见 nfcLeaf);文件按原路径写回(write-binary 不改名)。
  const entries = op.entries.map((e) => (e.type === 'dir' ? { ...e, path: nfcLeaf(e.path).path } : e));
  const next: FileUndoOp = { kind: 'delete', entries };
  return { outcome: await undoDeleteEntries(next, deps), next };
}

async function undoDeleteEntries(op: Extract<FileUndoOp, { kind: 'delete' }>, deps: FileUndoDeps): Promise<FileUndoOutcome> {
  const restorable = op.entries.filter((e) => e.type !== 'skipped');
  for (const e of restorable) {
    const busy = await expectFree(deps.fs, e.path);
    if (busy) return busy;
  }
  try {
    for (const e of restorable) {
      const dir = dirname(e.path);
      const r = e.type === 'file' ? await deps.fs.writeBinary(e.path, e.content) : await recreateDir(deps, dir, e.path);
      deps.refreshDir(dir);
      if (!r.ok) return failure(e.path, r.code, r.message);
    }
  } catch (err) {
    return failure(restorable[0]!.path, 'EXCEPTION', err instanceof Error ? err.message : String(err));
  }
  const skipped = op.entries.filter((e) => e.type === 'skipped');
  const notRestored = skipped.filter((e) => !e.symlink).map((e) => e.path);
  const notRestoredLinks = skipped.filter((e) => e.symlink).map((e) => e.path);
  const emptyFolders = restorable.filter((e) => e.type === 'dir').map((e) => e.path);
  return {
    status: 'done',
    reveal: restorable[0]?.path ?? null,
    ...(notRestored.length > 0 && { notRestored }),
    ...(notRestoredLinks.length > 0 && { notRestoredLinks }),
    ...(emptyFolders.length > 0 && { emptyFolders }),
  };
}

/**
 * 在原位置重建空文件夹。原名不满足新建名的可移植规则(`notes~`、`a:b`、`readme.`、`con` 等,磁盘上本就存在)时 main createDir
 * 会拒 → 先用合规的临时名建,再 move 到原名(move 不校验叶名、拒覆盖;同撤销改名 runMoveSteps);move 失败把临时文件夹移走。
 */
async function recreateDir(deps: FileUndoDeps, dir: string, path: string): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
  const leaf = basenamePreserveTrailing(path);
  if (isValidLeafName(leaf)) return deps.fs.createDir(dir, leaf);
  const made = await deps.fs.createDir(dir, `.continuo-undo-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
  if (!made.ok) return made;
  const r = await deps.fs.move(made.data.path, path);
  if (!r.ok) await deps.trash([made.data.path]).catch(() => undefined);
  return r;
}

/** 重做删除:撤销时重建的项须仍在;重新读回(之后又改过也按最新内容)再移到废纸篓。返回要入撤销栈的新 delete 操作。 */
async function redoDelete(
  root: string,
  op: Extract<FileUndoOp, { kind: 'delete' }>,
  deps: FileUndoDeps,
): Promise<{ outcome: FileUndoOutcome; next?: FileUndoOp }> {
  const paths = op.entries.filter((e) => e.type !== 'skipped').map((e) => e.path);
  for (const p of paths) {
    const st = await expectExists(deps.fs, p);
    if (isFailure(st)) return { outcome: st };
  }
  if (paths.length === 0) return { outcome: { status: 'done', reveal: null }, next: op };
  const entries = await captureForUndo(deps.fs, paths);
  const r = await deps.trash(paths);
  if (r.failure) return { outcome: failure(r.failure.path, r.failure.code, r.failure.message) };
  // 上次就没能重建的项(skipped)原样带着:再次撤销时同样提示它们可从废纸篓找回。
  // 只记这次真的删掉的(同删除入口):读回内容之后目标已被改名 / 移走时这次重做没有删掉它,带内容回撤销栈会让再次撤销凭空建出
  // 旧名文件。一项都没删掉 → 不留记录。
  const redone = deleteOpFor(entries, r.deleted).entries;
  const parent = dirname(paths[0]!);
  const outcome: FileUndoOutcome = { status: 'done', reveal: pathEquals(parent, root) ? null : parent };
  if (redone.length === 0) return { outcome };
  const next: FileUndoOp = { kind: 'delete', entries: [...redone, ...op.entries.filter((e) => e.type === 'skipped')] };
  return { outcome, next };
}

async function step(root: string, deps: FileUndoDeps, isUndo: boolean): Promise<FileUndoOutcome> {
  const s = stacksFor(root);
  if (s.busy) return { status: 'busy' };
  const from = isUndo ? s.undo : s.redo;
  const op = from.at(-1);
  if (!op) return { status: 'empty' };
  s.busy = true;
  const recordedAtStart = s.recorded;
  try {
    let next: FileUndoOp | undefined = op;
    let outcome: FileUndoOutcome;
    if (op.kind === 'move') ({ outcome, next } = await runMoves(op, !isUndo, deps));
    else if (op.kind === 'delete') ({ outcome, next } = isUndo ? await undoDelete(op, deps) : await redoDelete(root, op, deps));
    else if (isUndo) ({ outcome, next } = await undoCreate(root, op, deps));
    else ({ outcome, next } = await redoCreate(op, deps));
    if (outcome.status === 'cancelled') return outcome;
    // 成功或失败都出栈:失败的操作前置状态已不成立(或已部分执行),留着会挡住更早的操作。
    from.splice(from.lastIndexOf(op), 1);
    if (outcome.status !== 'done' || next === undefined) return outcome;
    // 在途期间有新操作入栈(如跨卷移动大目录的撤销还在跑时新建了文件):新操作已清空重做栈(规则 3)——撤销的不再进重做栈
    // (此前照进:栈顶是更新的操作,重做栈里却留着更早的);重做的插到这些新操作之下(按发生顺序撤销)。
    const during = Math.min(s.recorded - recordedAtStart, s.undo.length);
    if (during > 0) {
      if (!isUndo) {
        s.undo.splice(s.undo.length - during, 0, next);
        if (s.undo.length > FILE_UNDO_LIMIT) s.undo.splice(0, s.undo.length - FILE_UNDO_LIMIT);
      }
      return outcome;
    }
    if (isUndo) {
      if (op.kind === 'create' && op.entries.some((e) => e.redo === null)) s.redo.length = 0;
      else pushLimited(s.redo, next);
    } else {
      pushLimited(s.undo, next);
    }
    return outcome;
  } finally {
    s.busy = false;
  }
}

/**
 * 本工作区有没有可撤销(isUndo)/ 可重做的文件操作(执行中算有:同一栈上再触发由 step 忽略)。VSCode 资源管理器的 undo / redo 实现
 * 只在 `undoRedoService.canUndo / canRedo(UNDO_REDO_SOURCE)` 时处理,否则交给下一个实现(活动编辑器撤销,files.contribution.ts)。
 */
export function hasFileOp(root: string, isUndo: boolean): boolean {
  const s = stacksByRoot.get(root);
  return s !== undefined && (s.busy || (isUndo ? s.undo : s.redo).length > 0);
}

export function undoFileOp(root: string, deps: FileUndoDeps): Promise<FileUndoOutcome> {
  return step(root, deps, true);
}

export function redoFileOp(root: string, deps: FileUndoDeps): Promise<FileUndoOutcome> {
  return step(root, deps, false);
}

/**
 * 切换工作区根(含关闭文件夹,root = null)时作废其它根的撤销 / 重做栈:VSCode 打开另一文件夹会重载窗口,撤销历史随之清空;
 * 同 editor.store 切根时作废旧根的最近关闭条目与关闭文件的撤销历史(workspace.store setRoot 的同一触发点)。
 */
export function dropFileUndoOutsideRoot(root: string | null): void {
  currentRoot = root;
  for (const key of [...stacksByRoot.keys()]) if (root === null || !pathEquals(key, root)) stacksByRoot.delete(key);
}

export function __resetFileUndoForTest(): void {
  stacksByRoot.clear();
  currentRoot = undefined;
}
