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
// 文件身份键 → 文档(同一文档可有多个键:同一文件的不同拼写 / 链里换过的名)
const docByKey = new Map<string, string>();
// 文档 → 还没结束(排队 + 在途)的保存,各记它此刻的 tab id(链里换名只改被换名那个 tab 的任务);空 = 链排空
const tasksByDoc = new Map<string, Set<{ id: string }>>();
let nextDoc = 0;

// 按平台的文件身份分链(Windows 大小写不敏感、macOS NFC):另存为按选定路径排链,之后按磁盘拼写打开同一文件再保存要排进同一条链
//(VSCode uriIdentityService 按资源身份取工作副本)
const keyOf = (tabId: string): string => containmentFold()(nfcOnMac(tabId));

function docOf(tabId: string): string {
  const key = keyOf(tabId);
  let doc = docByKey.get(key);
  if (doc === undefined) {
    doc = `doc:${++nextDoc}`;
    docByKey.set(key, doc);
  }
  return doc;
}

/**
 * 排进 tabId 所在文档的保存链;task 轮到时拿到这个 tab 此刻的 id(期间链里它被换了名 → 新 id;同一文件别的拼写的 tab 换名不影响它)。
 */
export function runInSaveChain<T>(tabId: string, task: (currentId: string) => Promise<T>): Promise<T> {
  const doc = docOf(tabId);
  const self = { id: tabId };
  let tasks = tasksByDoc.get(doc);
  if (tasks === undefined) tasksByDoc.set(doc, (tasks = new Set()));
  tasks.add(self);
  const done = (): void => {
    tasks.delete(self);
    if (tasks.size > 0) return;
    tasksByDoc.delete(doc);
    for (const [key, d] of docByKey) if (d === doc) docByKey.delete(key);
  };
  return runSerialPerKey(chains, doc, () => task(self.id)).finally(done);
}

/** tabId 所在文档进行中(含排队)的保存;没有 → undefined。 */
export function pendingSaveChainOf(tabId: string): Promise<unknown> | undefined {
  const doc = docByKey.get(keyOf(tabId));
  return doc === undefined ? undefined : chains.get(doc);
}

/** 链里的任务把 tab 从 from 换成 to(同一文档,如另存为只改文件名大小写):之后按 to 发起的保存排进同一条链。 */
export function moveSaveChain(from: string, to: string): void {
  for (const l of moveListeners) l(from, to);
  const doc = docByKey.get(keyOf(from));
  if (doc === undefined) return;
  const tasks = tasksByDoc.get(doc);
  for (const t of tasks ?? []) if (t.id === from) t.id = to;
  docByKey.set(keyOf(to), doc);
  // 旧名的键只在没有任务还用它(同一文件别的拼写的 tab 仍在链里)时才去掉
  if (![...(tasks ?? [])].some((t) => keyOf(t.id) === keyOf(from))) docByKey.delete(keyOf(from));
}

const moveListeners = new Set<(from: string, to: string) => void>();

/** 订阅链里的换 id(moveSaveChain):等保存结束再做的事(如关闭)按旧 id 记着的,跟着换成新 id。返回退订。 */
export function onSaveChainMove(listener: (from: string, to: string) => void): () => void {
  moveListeners.add(listener);
  return () => void moveListeners.delete(listener);
}
