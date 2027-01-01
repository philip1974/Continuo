// BDD: explorer-trash-failure / 永久删除的工作区根守卫按文件身份比对:根的别名写法(大小写变体、/var ↔ /private/var)同样拒绝(边界审计第 146 轮)
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { deletePermanently } from '../ipc/fs/delete-permanently';
import { _reset, isAnyWorkspaceRoot, setWorkspaceRoot, workspaceRootEntries } from '../services/window-workspace-roots.service';

const rawTmp = mkdtempSync(path.join(os.tmpdir(), 'del-root-alias-'));
const tmp = realpathSync(rawTmp);
const caseInsensitive = existsSync(tmp.toUpperCase());

afterEach(() => _reset());
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function makeRoot(name: string): string {
  const root = path.join(tmp, name, 'Ws');
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, 'keep.txt'), 'k');
  return root;
}

async function del(target: string): Promise<string> {
  return deletePermanently(target, {
    isWorkspaceRoot: isAnyWorkspaceRoot,
    workspaceRoots: () => [...workspaceRootEntries()].map(([, root]) => root),
    env: {},
  }).then(
    () => 'deleted',
    (err: unknown) => String((err as { code?: unknown }).code),
  );
}

describe('deletePermanently:工作区根的别名写法', () => {
  it.skipIf(!caseInsensitive)('大小写不敏感卷上根的大小写变体 → 拒绝', async () => {
    const root = makeRoot('case');
    setWorkspaceRoot(1, root);
    expect(await del(path.join(path.dirname(root), 'ws'))).toBe('FS_DENIED');
    expect(existsSync(path.join(root, 'keep.txt'))).toBe(true);
  });

  it.skipIf(rawTmp === tmp)('根以经链接的写法登记(/var/…),按 realpath 写法(/private/var/…)删 → 拒绝', async () => {
    const root = makeRoot('alias');
    setWorkspaceRoot(1, root.replace(tmp, rawTmp));
    expect(await del(root)).toBe('FS_DENIED');
    expect(existsSync(path.join(root, 'keep.txt'))).toBe(true);
  });

  it('指向根的符号链接 → 只删链接,根完好;根下的普通子目录照常删除', async () => {
    const root = makeRoot('link');
    setWorkspaceRoot(1, root);
    const link = path.join(tmp, 'link', 'to-ws');
    symlinkSync(root, link);
    expect(await del(link)).toBe('deleted');
    expect(existsSync(path.join(root, 'keep.txt'))).toBe(true);
    const sub = path.join(root, 'sub');
    mkdirSync(sub);
    expect(await del(sub)).toBe('deleted');
    expect(existsSync(sub)).toBe(false);
  });
});
