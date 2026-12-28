// race(R21):同一文档的保存串行链。autosave(旧内容)在途时用户编辑 + 手动保存(新内容),若二者乱序完成,旧内容会最后落盘
// 覆盖新的。按发起顺序串行,最后发起者最后落盘。普通保存(editor-file-actions saveFile)与另存为(选原路径 / 目标已打开,
// save-as.ts)共用。BDD: src/__tests__/editor-save-as/
//
// 链按「文档」而不是 tab id 分(VSCode 每个工作副本一个 saveSequentializer,换名不断链):链里的另存为只改文件名大小写会把 tab
// 换成新 id(moveSaveChain),排在它后面、按旧 id 发起的保存轮到时拿到新 id;新 id 发起的保存排进同一条链。文档身份只在链未排空
// 时有意义(没有在途 / 排队的保存就无需串行)→ 链排空即作废,下次保存重新分配。
import { runSerialPerKey } from '@/lib/serialize-per-key';
import { containmentFold, nfcOnMac } from '@/lib/path-cross';

const chains = new Map<string, Promise<unknown>>();
const docByTab = new Map<string, string>();
const tabByDoc = new Map<string, string>();
// 每个文档还没结束(排队 + 在途)的保存数;归零 = 链排空
const queued = new Map<string, number>();
// 链里的换 id(moveSaveChain,按文档记 from → to):轮到的任务按自己发起时的 id 沿换名链取此刻的 id。不按文档整体换 ——
// 同一文件的另一个拼写的 tab(Windows 大小写 / macOS NFC 变体,同一条链)发起的保存仍拿它自己的 id
const renamesByDoc = new Map<string, Map<string, string>>();
let nextDoc = 0;

// 按平台的文件身份分链(Windows 大小写不敏感、macOS NFC):另存为按选定路径排链,之后按磁盘拼写打开同一文件再保存要排进同一条链
//(VSCode uriIdentityService 按资源身份取工作副本)
const keyOf = (tabId: string): string => containmentFold()(nfcOnMac(tabId));

function docOf(tabId: string): string {
  const key = keyOf(tabId);
  let doc = docByTab.get(key);
  if (doc === undefined) {
    doc = `doc:${++nextDoc}`;
    docByTab.set(key, doc);
    tabByDoc.set(doc, tabId);
  }
  return doc;
}

/**
 * 排进 tabId 所在文档的保存链;task 轮到时拿到该文档此刻的 tab id(期间链里改了名 → 新 id)。
 */
export function runInSaveChain<T>(tabId: string, task: (currentId: string) => Promise<T>): Promise<T> {
  const doc = docOf(tabId);
  queued.set(doc, (queued.get(doc) ?? 0) + 1);
  const done = (): void => {
    const left = (queued.get(doc) ?? 1) - 1;
    if (left > 0) {
      queued.set(doc, left);
      return;
    }
    queued.delete(doc);
    renamesByDoc.delete(doc);
    const id = tabByDoc.get(doc);
    tabByDoc.delete(doc);
    if (id !== undefined && docByTab.get(keyOf(id)) === doc) docByTab.delete(keyOf(id));
  };
  const currentIdOf = (id: string): string => {
    const renames = renamesByDoc.get(doc);
    for (let i = 0; renames?.has(id) && i <= renames.size; i++) id = renames.get(id)!;
    return id;
  };
  return runSerialPerKey(chains, doc, () => task(currentIdOf(tabId))).finally(done);
}

/** tabId 所在文档进行中(含排队)的保存;没有 → undefined。 */
export function pendingSaveChainOf(tabId: string): Promise<unknown> | undefined {
  const doc = docByTab.get(keyOf(tabId));
  return doc === undefined ? undefined : chains.get(doc);
}

/** 链里的任务把 tab 从 from 换成 to(同一文档,如另存为只改文件名大小写):之后按 to 发起的保存排进同一条链。 */
export function moveSaveChain(from: string, to: string): void {
  for (const l of moveListeners) l(from, to);
  const doc = docByTab.get(keyOf(from));
  if (doc === undefined) return;
  docByTab.delete(keyOf(from));
  const replaced = docByTab.get(keyOf(to));
  if (replaced !== undefined && replaced !== doc) tabByDoc.delete(replaced);
  docByTab.set(keyOf(to), doc);
  tabByDoc.set(doc, to);
  let renames = renamesByDoc.get(doc);
  if (renames === undefined) renamesByDoc.set(doc, (renames = new Map()));
  renames.delete(to); // to 此刻就是现名(改回去的 A → B → A):不再沿旧的 to → … 走
  renames.set(from, to);
}

const moveListeners = new Set<(from: string, to: string) => void>();

/** 订阅链里的换 id(moveSaveChain):等保存结束再做的事(如关闭)按旧 id 记着的,跟着换成新 id。返回退订。 */
export function onSaveChainMove(listener: (from: string, to: string) => void): () => void {
  moveListeners.add(listener);
  return () => void moveListeners.delete(listener);
}
