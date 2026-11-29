// 屏幕录制模式打开时才加载并挂载浮层(关闭时零开销,浮层 chunk 不进首屏包)。MainApp 挂载。BDD: src/__tests__/screencast-mode/
import { preloadableLazy } from '@/lib/lazy-panel';
import { useScreencastStore } from './screencast-store';

const { Component: ScreencastOverlay } = preloadableLazy(() => import('./ScreencastOverlay'));

export function ScreencastHost() {
  const enabled = useScreencastStore((s) => s.enabled);
  if (!enabled) return null;
  return <ScreencastOverlay />;
}
