// 测试期间把 navigator.platform 固定成给定值(大小写敏感判定等按运行平台分支的逻辑:isCaseSensitiveFsRuntime)。
// node 环境的 navigator.platform 取自宿主(CI 上是 Linux),依赖 macOS / Windows 口径的用例须显式固定。
import { afterEach, beforeEach } from 'vitest';

export function setNavigatorPlatform(value: string): void {
  Object.defineProperty(navigator, 'platform', { value, configurable: true });
}

/** 在当前 describe(或文件)作用域内每个用例前固定 navigator.platform,用例后还原。 */
export function pinNavigatorPlatform(value: string): void {
  let orig: PropertyDescriptor | undefined;
  beforeEach(() => {
    orig = Object.getOwnPropertyDescriptor(navigator, 'platform');
    setNavigatorPlatform(value);
  });
  afterEach(() => {
    if (orig) Object.defineProperty(navigator, 'platform', orig);
    else delete (navigator as { platform?: string }).platform;
  });
}
