// BDD: editor-go-to-definition / 被引用的文件 / 包起初不存在或读不出,随后出现:不编辑也能在下一次跳转找到(边界审计第 133 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTsLanguageCore, type TsLanguageCore } from '../../../electron/main/ts-language/ts-language-core';

let ws: string;
let core: TsLanguageCore;
let clock = 0;
beforeEach(() => {
  ws = realpathSync(mkdtempSync(path.join(tmpdir(), 'co-ts-late-')));
  clock = 1_000_000;
  core = createTsLanguageCore({ root: ws, now: () => clock });
});
afterEach(() => {
  core.dispose();
  rmSync(ws, { recursive: true, force: true });
});
const w = (rel: string, text: string): string => {
  const p = path.join(ws, rel);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, text);
  return p;
};
// a.ts 第 1 行:import { foo } from './b';  第 2 行:foo();
const A = "import { foo } from './b';\nfoo();\n";
const defs = (a: string) => core.definition(a, 2, 1).definitions.map((d) => path.basename(d.path));

describe('语言服务:后来才出现的文件', () => {
  for (const withConfig of [true, false]) {
    const label = withConfig ? 'tsconfig 项目' : '推断项目';
    it(`${label}:被引用文件起初不存在,随后出现 → 再次跳转应找到`, () => {
      if (withConfig) w('tsconfig.json', JSON.stringify({ compilerOptions: { strict: true }, include: ['src'] }));
      const a = w('src/a.ts', A);
      expect(defs(a)).toEqual(['a.ts']);
      w('src/b.ts', 'export function foo(): void {}\n');
      clock += 5000;
      const after = defs(a);
      clock += 5000;
      const again = defs(a);
      expect({ after, again }).toEqual({ after: ['b.ts'], again: ['b.ts'] });
    });

    // Windows 上 chmod 000 不挡读取(只管只读属性)
    it.skipIf(process.platform === 'win32')(`${label}:被引用文件起初读不出(权限),随后可读 → 再次跳转应找到`, () => {
      if (withConfig) w('tsconfig.json', JSON.stringify({ compilerOptions: { strict: true }, include: ['src'] }));
      const a = w('src/a.ts', A);
      const b = w('src/b.ts', 'export function foo(): void {}\n');
      chmodSync(b, 0o000);
      const first = defs(a);
      chmodSync(b, 0o644);
      clock += 5000;
      expect({ first, after: defs(a) }).toEqual({ first: ['a.ts'], after: ['b.ts'] });
    });

    it(`${label}:node_modules 包起初没装,随后装上 → 再次跳转应找到`, () => {
      if (withConfig) w('tsconfig.json', JSON.stringify({ compilerOptions: { strict: true, moduleResolution: 'node' }, include: ['src'] }));
      const a = w('src/a.ts', "import { foo } from 'pkg';\nfoo();\n");
      expect(defs(a)).toEqual(['a.ts']);
      w('node_modules/pkg/package.json', JSON.stringify({ name: 'pkg', version: '1.0.0', types: 'index.d.ts' }));
      w('node_modules/pkg/index.d.ts', 'export declare function foo(): void;\n');
      clock += 5000;
      expect(defs(a)).toEqual(['index.d.ts']);
    });
  }

  it('对照:a.ts 自己在编辑器里改一下(overlay 版本变)后能找到', () => {
    const a = w('src/a.ts', A);
    expect(defs(a)).toEqual(['a.ts']);
    w('src/b.ts', 'export function foo(): void {}\n');
    core.applyChanges([{ path: a, text: A + '\n' }]);
    expect(defs(a)).toEqual(['b.ts']);
  });
});
