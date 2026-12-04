// 预置 userData/explorer.json(v1 单窗口格式),让 Continuo 启动时 hydrate 指定工作区。
// with-workspace fixture 与自管生命周期的用例共用;此前各文件各写一份同结构 JSON。
// 刻意构造畸形 / 未来版本 / 多窗口格式的用例仍自己写文件。
import { writeFileSync } from 'node:fs';
import path from 'node:path';

export interface ExplorerSeed {
  readonly root: string;
  /** 缺省 `[root]`。 */
  readonly recentRoots?: readonly string[];
  /** 缺省 `[root]`。 */
  readonly expandedPaths?: readonly string[];
  /** 缺省按名称升序。 */
  readonly sort?: { readonly by: 'name' | 'mtime'; readonly reverse: boolean };
  /** 主窗上次保存的 dock 布局(dockview toJSON 形状);给出时写 v3 格式(v1 没有布局字段),启动按它恢复。 */
  readonly layout?: unknown;
}

export function seedExplorerJson(userDataDir: string, seed: ExplorerSeed): void {
  const workspace = { recentRoots: seed.recentRoots ?? [seed.root] };
  const explorer = {
    activePath: null,
    expandedPaths: seed.expandedPaths ?? [seed.root],
    sort: seed.sort ?? { by: 'name', reverse: false },
  };
  const pinned = { paths: [] };
  writeFileSync(
    path.join(userDataDir, 'explorer.json'),
    JSON.stringify(
      seed.layout === undefined
        ? { version: 1, workspace: { root: seed.root, ...workspace }, explorer, pinned }
        : {
            version: 3,
            workspace,
            pinned,
            nextWindowSeq: 1,
            windows: [{ windowSeq: 0, workspace: { root: seed.root }, explorer, layout: seed.layout }],
          },
    ),
  );
}
