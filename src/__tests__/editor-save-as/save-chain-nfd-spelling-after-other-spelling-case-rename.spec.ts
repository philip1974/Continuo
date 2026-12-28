// @vitest-environment jsdom
// BDD: editor-save-as / macOS 上同一文件开着 NFC 与 NFD 两个拼写的 tab(é.ts / e\u0301.ts,保存链按 NFC 归为同一文档)。NFC 那个在链里
// 另存为只改大小写的 É.ts(moveSaveChain),排在它后面的 NFD tab 的保存在途时,NFD tab 再 ⌘S:期望排进同一条链、等在途的那次写完
//(R21:同一文档的保存按发起顺序串行,否则旧内容可能最后落盘);关闭 NFD tab 前也要看得到它在途的保存(pendingSaveChainOf)。
// VSCode:工作副本按资源身份取、换名不断链(saveSequentializer)。现状:moveSaveChain 删掉 from 的键时,同一文档另一拼写的 tab 也失去
// 了链,之后它的保存另起一条链、与在途保存并发(918270b38 起既有)。(边界审计第 280 轮)
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { moveSaveChain, pendingSaveChainOf, runInSaveChain } from '../../panels/Editor/save-chain';

const NFC = '/work/\u00e9.ts';
const NFD = '/work/e\u0301.ts';
const RENAMED = '/work/\u00c9.ts';
const platform = navigator.platform;

beforeEach(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
});
afterEach(() => {
  Object.defineProperty(navigator, 'platform', { value: platform, configurable: true });
});

it('另一拼写的 tab 链里改了大小写后,NFD tab 在途保存期间再保存:排在在途那次之后', async () => {
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => (releaseFirst = resolve));
  const running = new Set<string>();
  const overlaps: string[] = [];

  // NFC tab 的另存为(只改大小写)在链里改名
  const rename = runInSaveChain(NFC, async (currentId) => {
    moveSaveChain(currentId, RENAMED);
  });
  // NFD tab 排在后面的保存,改名后开始写盘并一直在途
  const first = runInSaveChain(NFD, async () => {
    running.add('first');
    await firstGate;
    running.delete('first');
  });
  await rename;
  await vi.waitFor(() => expect(running.has('first')).toBe(true));

  expect(pendingSaveChainOf(NFD)).toBeDefined();
  const second = runInSaveChain(NFD, async () => {
    if (running.size > 0) overlaps.push([...running].join());
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  releaseFirst();
  await Promise.all([first, second]);
  expect(overlaps).toEqual([]);
});
