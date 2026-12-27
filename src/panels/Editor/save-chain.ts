// race(R21):同一 tab 的保存串行链(按 tabId)。autosave(旧内容)在途时用户编辑 + 手动保存(新内容),若二者乱序完成,旧内容会
// 最后落盘覆盖新的。按 tabId 串行保证按发起顺序写盘,最后发起者最后落盘。普通保存(editor-file-actions saveFile)与另存为选原路径 /
// 已开着的文件(save-as.ts)共用。BDD: src/__tests__/editor-save-as/
export const saveChains = new Map<string, Promise<unknown>>();

// 另存为只改文件名大小写(同一文件,写原路径后改名)在串行链里把 tab 换了 id:链里排在它后面、按旧 id 发起的保存轮到时找新 id;
// 新 id 的保存排进旧 id 的链(仍在排空时),与它们串行(VSCode 同一工作副本的 saveSequentializer 不因换名而断开)。链排空即作废。
const renamedInChain = new Map<string, { readonly to: string; readonly chainKey: string }>();

/** chainKey:改名发生在哪条链里(from 自己的,或 from 也是链里改名得到的 → 那条更早的链);链排空才作废映射。 */
export function recordChainRename(from: string, to: string, chainKey: string = from): void {
  const entry = { to, chainKey };
  renamedInChain.set(from, entry);
  const forget = (): void => {
    const chain = saveChains.get(chainKey);
    if (chain === undefined) {
      if (renamedInChain.get(from) === entry) renamedInChain.delete(from);
    } else void chain.then(forget);
  };
  void Promise.resolve().then(forget);
}

/** 排进哪条链:tabId 是链里改名得到的新 id 且改名所在的链未排空 → 那条链(连续改名时仍是最早那条)。 */
export function saveChainKeyOf(tabId: string): string {
  for (const { to, chainKey } of renamedInChain.values()) if (to === tabId && saveChains.has(chainKey)) return chainKey;
  return tabId;
}

/** 轮到时 tab 的 id:旧 id 已在链里改名 → 新 id。 */
export function saveChainTabId(tabId: string): string {
  return renamedInChain.get(tabId)?.to ?? tabId;
}
