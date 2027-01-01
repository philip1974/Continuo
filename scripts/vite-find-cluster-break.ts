import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';

// @marijn/find-cluster-break(1.0.2,CodeMirror 的字形簇边界;光标左右移动、⇧← / ⇧→、点击定位、⌦ 都用它)只认 Extend / ZWJ / 区域旗帜:
// 元音附标(SpacingMark,天城文 `कि`、泰文 `กำ`)、前置字符(Prepend,`\u0600\u0661`)、谚文组合字母(L / V / T)被拆开,
// → 停在 `क|ि` 中间。VSCode strings.nextCharLength / prevCharLength 按 UAX #29 的 GB6–8、GB9a、GB9b 不在这些地方断开(不实现 GB9c
// 印度文连写)。构建期修补产物:循环里另加这三条(Ported from microsoft/vscode src/vs/base/common/strings.ts breakBetweenGraphemeBreakType,
// MIT,© Microsoft Corporation;见 LICENSE-3RD-PARTY.md)。见 src/__tests__/editor-text-commands/README.md「光标按字形簇移动」。
// 升级 @marijn/find-cluster-break 后锚点对不上直接报错:先看上游是否已修(修了就删本插件),没修再按新产物调整锚点。

const PATCHES: readonly { readonly name: string; readonly anchor: RegExp; readonly replacement: string }[] = [
  {
    name: 'vscodeGraphemeRules',
    anchor: /if \(prev == ZWJ \|\| next == ZWJ \|\| includeExtending && isExtendingChar\(next\)\) \{/,
    // GB4 / GB5(Control 两侧断开)先于上游的 ZWJ / Extend 不断开
    replacement:
      'if (!(includeExtending && (continuoControl(prev) || continuoControl(next))) && (prev == ZWJ || next == ZWJ || includeExtending && (isExtendingChar(next) || continuoNoBreak(prev, next)))) {',
  },
  {
    name: 'vscodeGraphemeRulesHelper',
    anchor: /const ZWJ = 0x200d\n/,
    replacement:
      'const ZWJ = 0x200d\n' +
      // SpacingMark = \p{Mc} 加 U+0E33 / U+0EB3,减去 UAX #29 表 2 排除的 Mc(缅文 ါ ာ း 等,GCB 为 Other)
      'const continuoSpacingMark = /^(?![\\u102B\\u102C\\u1038\\u1062-\\u1064\\u1067-\\u106D\\u1083\\u1087-\\u108C\\u108F\\u109A-\\u109C\\u1A61\\u1A63\\u1A64\\uAA7B\\uAA7D\\u{11720}\\u{11721}])[\\p{Mc}\\u0E33\\u0EB3]$/u\n' +
      'function continuoPrepend(c) {\n' +
      '  return (c >= 0x600 && c <= 0x605) || c == 0x6DD || c == 0x70F || c == 0x890 || c == 0x891 || c == 0x8E2 || c == 0xD4E ||\n' +
      '    c == 0x110BD || c == 0x110CD || c == 0x111C2 || c == 0x111C3 || c == 0x1193F || c == 0x11941 || c == 0x11A3A ||\n' +
      '    (c >= 0x11A84 && c <= 0x11A89) || c == 0x11D46 || c == 0x11F02\n' +
      '}\n' +
      'const continuoControlChar = /^[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]$/u\n' +
      'function continuoControl(c) {\n' +
      '  return c >= 0 && c != 0x200C && c != 0x200D && !isExtendingChar(c) && !continuoPrepend(c) && continuoControlChar.test(String.fromCodePoint(c))\n' +
      '}\n' +
      'function continuoHangul(c) {\n' +
      '  if ((c >= 0x1100 && c <= 0x115F) || (c >= 0xA960 && c <= 0xA97C)) return 1\n' +
      '  if ((c >= 0x1160 && c <= 0x11A7) || (c >= 0xD7B0 && c <= 0xD7C6)) return 2\n' +
      '  if ((c >= 0x11A8 && c <= 0x11FF) || (c >= 0xD7CB && c <= 0xD7FB)) return 3\n' +
      '  if (c >= 0xAC00 && c <= 0xD7A3) return (c - 0xAC00) % 28 == 0 ? 4 : 5\n' +
      '  return 0\n' +
      '}\n' +
      '// 1 = L, 2 = V, 3 = T, 4 = LV, 5 = LVT\n' +
      'function continuoNoBreak(prev, next) {\n' +
      // GB4 / GB5:Control(Cc、Zl、Zp 与 ZWNJ / ZWJ / 前置连写标记 / Extend(标签字符 E0020–E007F)之外的 Cf:tab、零宽空格、BOM、软连字符、方向控制等)两侧总断开,
      // 先于 GB9a / GB9b
      '  if (continuoControl(prev) || continuoControl(next)) return false\n' +
      '  if (continuoPrepend(prev) || continuoSpacingMark.test(String.fromCodePoint(next))) return true\n' +
      '  let a = continuoHangul(prev), b = continuoHangul(next)\n' +
      '  if (!a || !b) return false\n' +
      '  if (a == 1) return b != 3\n' +
      '  if (a == 2 || a == 4) return b == 2 || b == 3\n' +
      '  return b == 3\n' +
      '}\n',
  },
];

export function patchFindClusterBreak(code: string): string {
  let out = code;
  for (const p of PATCHES) {
    const hits = out.match(new RegExp(p.anchor.source, 'g'))?.length ?? 0;
    if (hits !== 1) {
      throw new Error(`[find-cluster-break] @marijn/find-cluster-break 产物里 ${p.name} 锚点命中 ${hits} 次(应为 1),补丁需重新评估`);
    }
    out = out.replace(p.anchor, p.replacement);
  }
  return out;
}

// renderer 与 vitest 解析 `@marijn/find-cluster-break` 都走 exports 的 import 入口(src/index.js)。
const FIND_CLUSTER_BREAK = /[\\/]@marijn[\\/]find-cluster-break[\\/]src[\\/]index\.js$/;

/** renderer 构建(rollup)与 vitest(codemirror-patched project,需把它设为 inline)用。 */
export function findClusterBreakPlugin(): Plugin {
  return {
    name: 'continuo:find-cluster-break',
    enforce: 'pre',
    transform(code, id) {
      if (!FIND_CLUSTER_BREAK.test(id.split('?')[0]!)) return null;
      return { code: patchFindClusterBreak(code), map: null };
    },
  };
}

/** dev 预打包(optimizeDeps 走 esbuild,绕过 vite transform)用。 */
export function findClusterBreakEsbuildPlugin() {
  return {
    name: 'continuo:find-cluster-break',
    setup(build: { onLoad: (o: { filter: RegExp }, cb: (a: { path: string }) => Promise<{ contents: string; loader: 'js' }>) => void }) {
      build.onLoad({ filter: FIND_CLUSTER_BREAK }, async ({ path }) => ({
        contents: patchFindClusterBreak(await readFile(path, 'utf-8')),
        loader: 'js',
      }));
    },
  };
}
