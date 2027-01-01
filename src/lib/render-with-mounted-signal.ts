// 渲染根节点,首次挂载完成时调用 onMounted:在包住 element 的外层组件 effect 里调 —— 父组件的 effect 在子树全部 effect
// 之后执行,调用时子树的 effect(如 App 里 useCommandHotkeys 注册 document keydown 监听)都已跑完。
// 用于 e2e 测试钩子的就绪时机(BDD: src/__tests__/e2e-test-hooks-ready/)。
import React, { useEffect } from 'react';
import type { Root } from 'react-dom/client';

export function renderWithMountedSignal(root: Root, element: React.ReactNode, onMounted: () => void): void {
  let called = false;
  function MountedSignal(): React.ReactNode {
    useEffect(() => {
      // StrictMode 重复执行 effect:只调一次
      if (called) return;
      called = true;
      onMounted();
    }, []);
    return element;
  }
  root.render(React.createElement(MountedSignal));
}
