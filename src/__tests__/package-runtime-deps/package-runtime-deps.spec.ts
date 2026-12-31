// 安装包只带 main / preload 运行时真正加载的生产依赖(见 README)。读构建产物 out/,未构建时跳过。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../../..');
const outMain = path.join(root, 'out/main');
const outPreload = path.join(root, 'out/preload');

function listJs(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return listJs(full);
    return /\.(c|m)?js$/.test(name) ? [full] : [];
  });
}

/** 产物里运行时加载的裸说明符所属包名:顶层静态 import / export from、动态 import()、require()。 */
function runtimePackages(code: string): Set<string> {
  const specs = [
    ...code.matchAll(/^\s*(?:import|export)\s[^;]*?\bfrom\s*["']([^"']+)["']/gm),
    ...code.matchAll(/^\s*import\s*["']([^"']+)["']/gm),
    // 前一字符不是 . / 标识符:排除 `ObjC.import('AppKit')` 之类字符串内的同形调用
    ...code.matchAll(/(?<![.\w$])(?:import|require)\(\s*["']([^"']+)["']\s*\)/g),
  ].map((m) => m[1]!);
  const builtins = new Set(builtinModules);
  const pkgs = new Set<string>();
  for (const s of specs) {
    if (s.startsWith('.') || s.startsWith('/') || s.startsWith('node:') || builtins.has(s)) continue;
    const name = s.startsWith('@') ? s.split('/').slice(0, 2).join('/') : s.split('/')[0]!;
    if (name === 'electron' || builtins.has(name)) continue;
    pkgs.add(name);
  }
  return pkgs;
}

describe('package-runtime-deps:dependencies = main / preload 运行时外部包', () => {
  it('runtimePackages 只取运行时加载的包,排除内置模块、相对路径与字符串内的同形调用', () => {
    const code = [
      'import { a } from "zod";',
      'import "ignore/sub";',
      'export { b } from "@scope/pkg/deep";',
      'import { join } from "path";',
      'import x from "node:fs";',
      'import y from "./chunk.js";',
      'const { BrowserWindow } = require("electron");',
      'const t = await import("typescript");',
      "const JXA = String.raw`ObjC.import('AppKit');`;",
    ].join('\n');
    expect([...runtimePackages(code)].sort()).toEqual(['@scope/pkg', 'ignore', 'typescript', 'zod']);
  });

  it.skipIf(!existsSync(outMain) || !existsSync(outPreload))(
    '产物 out/main + out/preload 运行时加载的外部包与 package.json dependencies 完全一致',
    () => {
      const used = new Set<string>();
      for (const file of [...listJs(outMain), ...listJs(outPreload)]) {
        for (const p of runtimePackages(readFileSync(file, 'utf8'))) used.add(p);
      }
      const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
        dependencies?: Record<string, string>;
      };
      const declared = Object.keys(pkg.dependencies ?? {}).sort();
      expect(declared).toEqual([...used].sort());
    },
  );
});
