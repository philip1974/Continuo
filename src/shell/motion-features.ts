// LazyMotion 异步特性集(见 App.tsx):单独成 chunk,不进 main-app 静态图。
// rootProjectionNode 与投影实现同在此 chunk:卸载后清理共享布局条目经动态 import 取用(motion/shared-layout-release.ts)。
export { domMax, rootProjectionNode } from 'motion/react';
