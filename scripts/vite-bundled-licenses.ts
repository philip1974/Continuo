// 打进 bundle 的 npm 包许可证汇总:构建时按产物里实际渲染的模块找到所属包,把各包的 LICENSE 全文写进产物目录的
// third-party-licenses.txt(随 out-pack/ 进 app.asar)。renderer 依赖不进安装包的 node_modules(只在 bundle 里),
// MIT 等许可证要求随副本保留版权与许可声明。BDD: src/__tests__/third-party-notices/
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

export interface BundledPackage {
  name: string;
  version: string;
  license: string;
  /** 包根目录下 LICENSE / LICENCE / COPYING / NOTICE 文件的文本(多个按文件名排序拼接);没有则 null。 */
  text: string | null;
}

const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.|-|$)/i;
const NODE_MODULES = `${path.sep}node_modules${path.sep}`;

function readJson(file: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** 从模块文件所在目录向上找第一个带 name 的 package.json(跳过包内只声明 type 的子目录 package.json)。 */
function packageRootOf(file: string, cache: Map<string, string | null>): string | null {
  let dir = path.dirname(file);
  const visited: string[] = [];
  let found: string | null = null;
  while (dir.includes(NODE_MODULES) || dir.endsWith(`${path.sep}node_modules`)) {
    if (cache.has(dir)) {
      found = cache.get(dir)!;
      break;
    }
    visited.push(dir);
    const pkg = readJson(path.join(dir, 'package.json'));
    if (pkg && typeof pkg.name === 'string') {
      found = dir;
      break;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const d of visited) cache.set(d, found);
  return found;
}

function licenseText(dir: string): string | null {
  const files = readdirSync(dir)
    .filter((f) => LICENSE_FILE.test(f))
    .sort();
  const texts = files.map((f) => readFileSync(path.join(dir, f), 'utf8').trim()).filter((t) => t !== '');
  return texts.length > 0 ? texts.join('\n\n') : null;
}

/** 模块 id(Rollup 绝对路径,可带 ?query;\0 开头的虚拟模块忽略)→ node_modules 里的所属包,去重、按名排序。 */
export function collectBundledLicenses(moduleIds: Iterable<string>): BundledPackage[] {
  const cache = new Map<string, string | null>();
  const roots = new Set<string>();
  for (const id of moduleIds) {
    if (id.startsWith('\0')) continue;
    const file = path.normalize(id.replace(/[?#].*$/, ''));
    if (!file.includes(NODE_MODULES) || !existsSync(file)) continue;
    const root = packageRootOf(file, cache);
    if (root !== null) roots.add(root);
  }
  const byKey = new Map<string, BundledPackage>();
  for (const root of roots) {
    const pkg = readJson(path.join(root, 'package.json'))!;
    const name = String(pkg.name);
    const version = typeof pkg.version === 'string' ? pkg.version : '0.0.0';
    const license = typeof pkg.license === 'string' ? pkg.license : 'UNKNOWN';
    const key = `${name}@${version}`;
    if (!byKey.has(key)) byKey.set(key, { name, version, license, text: licenseText(root) });
  }
  return [...byKey.values()].sort((a, b) =>
    a.name === b.name ? (a.version < b.version ? -1 : 1) : a.name < b.name ? -1 : 1,
  );
}

export function renderLicenses(pkgs: readonly BundledPackage[]): string {
  const rule = '='.repeat(80);
  const head =
    'Third-party npm packages bundled into this file set. Each entry: name@version — license, then the\n' +
    "package's own license text. Notices for code copied into the Continuo repository are in LICENSE-3RD-PARTY.md.\n";
  const body = pkgs.map(
    (p) =>
      `${rule}\n${p.name}@${p.version} — ${p.license}\n${rule}\n${p.text ?? `(no license file in the package; package.json license: ${p.license})`}\n`,
  );
  return [head, ...body].join('\n');
}

/** 构建时在产物目录输出 third-party-licenses.txt,只计实际渲染进 chunk 的模块(被摇掉的不算)。 */
export function bundledLicensesPlugin(): Plugin {
  return {
    name: 'continuo:bundled-licenses',
    apply: 'build',
    generateBundle(_options, bundle) {
      const ids = new Set<string>();
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') continue;
        for (const [id, mod] of Object.entries(item.modules)) {
          if (mod.renderedLength > 0) ids.add(id);
        }
      }
      this.emitFile({
        type: 'asset',
        fileName: 'third-party-licenses.txt',
        source: renderLicenses(collectBundledLicenses(ids)),
      });
    },
  };
}
