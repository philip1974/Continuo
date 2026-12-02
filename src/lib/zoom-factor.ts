// 本窗口当前的页面缩放倍率(设置项 window.zoomLevel 所有窗口统一;经 preload 的 webFrame 取)。取不到 / 非法 → 1。
import { coApi } from '@/lib/co-api';

export function currentZoomFactor(): number {
  try {
    const factor = coApi.window.getZoomFactor();
    return Number.isFinite(factor) && factor > 0 ? factor : 1;
  } catch {
    return 1; // 无 preload(测试 / 非 Electron)
  }
}
