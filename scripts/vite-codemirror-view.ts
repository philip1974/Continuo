import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';

// @codemirror/view(6.41,光标按字符左右移动 moveVisually):按 bidi 段走,下一个字形簇边界越出当前段就夹到段端。字形簇跨两段时
// (阿拉伯文前置字符 `؀` 是 AN、后接的欧洲数字 / 拉丁字母是 L,层级不同分在两段)→ / ← / ⇧→ 停在簇中间,而 ⌦ 删整簇。VSCode 按
// 逻辑顺序用 nextCharLength / prevCharLength 走,越过整簇。构建期修补产物:簇越出当前段、且落在沿逻辑顺序连续的同方向相邻段里(可跨
// 多段)→ 越过整簇落到那一段(方向不同的段之间仍按原样夹到段端)。见 src/__tests__/editor-text-commands/README.md「光标按字形簇移动」。
// 升级 @codemirror/view 后锚点对不上直接报错:先看上游是否已修(修了就删本插件),没修再按新产物调整锚点。

const PATCHES: readonly { readonly name: string; readonly anchor: RegExp; readonly replacement: string }[] = [
  {
    name: 'moveVisuallyClusterAcrossSpans',
    anchor: / {4}if \(nextIndex < span\.from \|\| nextIndex > span\.to\)\n {8}nextIndex = spanEnd;\n/,
    replacement:
      '    if (nextIndex < span.from || nextIndex > span.to) {\n' +
      // 沿逻辑上连续、方向相同的相邻段一路找到落点所在的段(簇可能跨不止两段)
      '        let continuoFwd = span.forward(forward, dir), continuoI = spanI, continuoAdj = null;\n' +
      '        for (;;) {\n' +
      '            let continuoPrev = order[continuoI], continuoNext = order[continuoI + (forward ? 1 : -1)];\n' +
      '            if (!continuoNext || continuoNext.forward(forward, dir) != continuoFwd ||\n' +
      '                !(continuoFwd ? continuoNext.from == continuoPrev.to : continuoNext.to == continuoPrev.from)) break;\n' +
      '            continuoI += forward ? 1 : -1;\n' +
      '            if (nextIndex >= continuoNext.from && nextIndex <= continuoNext.to) { continuoAdj = continuoNext; break; }\n' +
      '        }\n' +
      '        if (continuoAdj) {\n' +
      '            movedOver = line.text.slice(Math.min(startIndex, nextIndex), Math.max(startIndex, nextIndex));\n' +
      '            return EditorSelection.cursor(nextIndex + line.from, continuoFwd ? -1 : 1, continuoAdj.level);\n' +
      '        }\n' +
      '        nextIndex = spanEnd;\n' +
      '    }\n',
  },
];

export function patchCodemirrorView(code: string): string {
  let out = code;
  for (const p of PATCHES) {
    const hits = out.match(new RegExp(p.anchor.source, 'g'))?.length ?? 0;
    if (hits !== 1) {
      throw new Error(`[codemirror-view] @codemirror/view 产物里 ${p.name} 锚点命中 ${hits} 次(应为 1),补丁需重新评估`);
    }
    out = out.replace(p.anchor, p.replacement);
  }
  return out;
}

// renderer 与 vitest 解析 `@codemirror/view` 都走 exports 的 import 入口(dist/index.js)。
const CODEMIRROR_VIEW = /[\\/]@codemirror[\\/]view[\\/]dist[\\/]index\.js$/;

/** renderer 构建(rollup)与 vitest(codemirror-patched project,需把它设为 inline)用。 */
export function codemirrorViewPlugin(): Plugin {
  return {
    name: 'continuo:codemirror-view',
    enforce: 'pre',
    transform(code, id) {
      if (!CODEMIRROR_VIEW.test(id.split('?')[0]!)) return null;
      return { code: patchCodemirrorView(code), map: null };
    },
  };
}

/** dev 预打包(optimizeDeps 走 esbuild,绕过 vite transform)用。 */
export function codemirrorViewEsbuildPlugin() {
  return {
    name: 'continuo:codemirror-view',
    setup(build: { onLoad: (o: { filter: RegExp }, cb: (a: { path: string }) => Promise<{ contents: string; loader: 'js' }>) => void }) {
      build.onLoad({ filter: CODEMIRROR_VIEW }, async ({ path }) => ({
        contents: patchCodemirrorView(await readFile(path, 'utf-8')),
        loader: 'js',
      }));
    },
  };
}
