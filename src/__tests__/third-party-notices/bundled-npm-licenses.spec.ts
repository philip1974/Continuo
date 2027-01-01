// BDD: third-party-notices / 打进 bundle 的 npm 包,其许可证文本在构建时汇总进各产物目录的 third-party-licenses.txt
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { collectBundledLicenses, renderLicenses } from '../../../scripts/vite-bundled-licenses';

const ROOT = path.resolve(__dirname, '../../..');
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function write(file: string, text: string): string {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

describe('third-party-notices:bundle 内 npm 包的许可证', () => {
  it('按模块路径归到所属包(含 scoped、包内无 name 的子目录 package.json),去重、按名排序;非 node_modules 与虚拟模块不计', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bundled-licenses-'));
    dirs.push(root);
    const nm = path.join(root, 'node_modules');
    write(path.join(nm, 'foo/package.json'), JSON.stringify({ name: 'foo', version: '1.2.3', license: 'MIT' }));
    write(path.join(nm, 'foo/LICENSE'), 'MIT License\nCopyright (c) Foo');
    write(path.join(nm, 'foo/esm/package.json'), JSON.stringify({ type: 'module' }));
    const fooA = write(path.join(nm, 'foo/esm/a.js'), '');
    const fooB = write(path.join(nm, 'foo/index.js'), '');
    write(path.join(nm, '@s/bar/package.json'), JSON.stringify({ name: '@s/bar', version: '0.1.0', license: 'ISC' }));
    write(path.join(nm, '@s/bar/LICENCE.md'), 'ISC text');
    const bar = write(path.join(nm, '@s/bar/dist/b.js'), '');
    write(path.join(nm, 'nolic/package.json'), JSON.stringify({ name: 'nolic', version: '2.0.0', license: 'BSD-3-Clause' }));
    const nolic = write(path.join(nm, 'nolic/c.js'), '');
    const own = write(path.join(root, 'src/own.ts'), '');

    const out = collectBundledLicenses([fooA, `${fooB}?commonjs-proxy`, bar, nolic, own, '\0virtual:x', fooA]);
    expect(out.map((p) => `${p.name}@${p.version}`)).toEqual(['@s/bar@0.1.0', 'foo@1.2.3', 'nolic@2.0.0']);
    expect(out.find((p) => p.name === 'foo')!.text).toBe('MIT License\nCopyright (c) Foo');
    expect(out.find((p) => p.name === '@s/bar')!.text).toBe('ISC text');
    expect(out.find((p) => p.name === 'nolic')!.text).toBeNull();

    const txt = renderLicenses(out);
    expect(txt).toContain('foo@1.2.3 — MIT');
    expect(txt).toContain('Copyright (c) Foo');
    expect(txt).toContain('nolic@2.0.0 — BSD-3-Clause');
  });

  const outRenderer = path.join(ROOT, 'out/renderer/third-party-licenses.txt');
  it.skipIf(!existsSync(path.join(ROOT, 'out/renderer')))(
    '产物 out/renderer 带 third-party-licenses.txt,收录打进 renderer 的 npm 包许可证全文',
    () => {
      const txt = readFileSync(outRenderer, 'utf8');
      for (const name of ['react-dom', '@codemirror/view', '@xterm/xterm', '@milkdown/crepe', 'mermaid', 'dockview-core']) {
        expect(txt, name).toMatch(new RegExp(`^${name.replace(/[/@]/g, '\\$&')}@\\S+ — `, 'm'));
      }
      expect(txt).toMatch(/Permission is hereby granted, free of charge/);
      for (const dir of ['main', 'preload']) {
        expect(existsSync(path.join(ROOT, `out/${dir}/third-party-licenses.txt`)), dir).toBe(true);
      }
    },
  );
});
