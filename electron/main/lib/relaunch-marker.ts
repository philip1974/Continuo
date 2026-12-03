// 「应用经主动重启而启动」标记(VSCode LifecycleMainService:relaunch 前写 `lifecycle.quitAndRestart`,下次启动 resolveRestarted
// 读到即删,得出 wasRestarted)。只用于决定是否恢复上次会话的全屏(window-state.ts restoredWindowPlacement)。
// BDD: src/__tests__/window-state-restore/
import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const MARKER_FILE = 'relaunch.marker';

/** 重启前调用(退出已确定)。写失败只告警:最坏是重启后全屏不恢复。 */
export function writeRelaunchMarker(userDataDir: string): void {
  try {
    writeFileSync(path.join(userDataDir, MARKER_FILE), '');
  } catch (err: unknown) {
    console.warn('[lifecycle] write relaunch marker failed:', err);
  }
}

/** 启动时调用一次:有标记 → 删除并返回 true。 */
export function consumeRelaunchMarker(userDataDir: string): boolean {
  try {
    rmSync(path.join(userDataDir, MARKER_FILE));
    return true;
  } catch {
    return false;
  }
}
