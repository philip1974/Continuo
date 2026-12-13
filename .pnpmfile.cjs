// vitest 4 要求 vite >= 6(Module Runner),而应用构建用的 electron-vite 2 只支持 vite 4 / 5,根 vite 停在 5。
// vitest 把 vite 同时列为 dependency 与 peer;pnpm 按 peer 解析,会接到根 vite 5(unmet peer,跑不起来),
// overrides 只改得了版本范围、改不了「从父级取」。故在此去掉 vitest 的 vite peer,让它用自己的 vite 依赖,
// 并固定到 vite 7(与 vite 5 同为 esbuild 转译,测试转译行为差异最小)。@vitest/mocker 的 vite 是可选 peer,
// 随之解析到 vitest 的这份 vite 7。electron-vite 升级到支持 vite 6+ 后删除本文件。
/* global module */
module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name === 'vitest' && pkg.peerDependencies && pkg.peerDependencies.vite) {
        delete pkg.peerDependencies.vite;
        pkg.dependencies = { ...pkg.dependencies, vite: '^7.3.8' };
      }
      return pkg;
    },
  },
};
