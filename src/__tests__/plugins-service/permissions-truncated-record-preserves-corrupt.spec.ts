// @vitest-environment jsdom
// BDD: 插件权限持久化 / _permissions.json 里某条插件记录超过读端上限(pathScopes > 256 条、decisions > 1000 条)而被读端截断,
//   或记录对象带本版本不认识的字段(更新版本写入)而被读端重建时丢掉,随后任意插件的授权写入(整表 RMW)会把被截掉 / 丢掉的部分
//   从盘上抹掉 —— 写入前必须先留 `_permissions.json.corrupt` 原文。
//   场景:com.a 的记录有 257 条 pathScopes / 1001 条 decisions / 一个未知字段;用户卸载 com.b(removePluginPermissions 整表写回)。
//   期望:写盘后 _permissions.json.corrupt 是写入前的原文。现状:被截断 / 丢弃的内容静默消失,不留任何证据。
//   依据:同仓兄弟入口 _plugin-path-scopes.json(每插件 scope 被截断 `scopes.length < value.length` → 标记丢弃留 .corrupt)、
//   _permissions.json 整条记录被丢弃 → 留 .corrupt;VSCode 的存储读写不会因为看不懂 / 超量就把磁盘上的内容静默删掉。(边界审计第 271 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removePluginPermissions } from '../../../electron/main/services/plugins.service';

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'lm-plugins-perm-truncate-'));
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

const DECISION = { permission: 'fs', granted: true, decidedAt: 1700000000000 };

async function expectCorruptAfterRmw(recordA: unknown): Promise<void> {
  const raw = JSON.stringify({ 'com.a': recordA, 'com.b': [DECISION] });
  writeFileSync(join(tmp, '_permissions.json'), raw);

  await removePluginPermissions(tmp, 'com.b');

  const corrupt = join(tmp, '_permissions.json.corrupt');
  expect(existsSync(corrupt)).toBe(true);
  expect(readFileSync(corrupt, 'utf-8')).toBe(raw);
}

describe('_permissions.json 记录被读端截断 / 重建后的整表写入留证', () => {
  it('pathScopes 超过 256 条被截断 → 写盘前留 .corrupt 原文', async () => {
    const pathScopes = Array.from({ length: 257 }, (_, i) => ({ path: `/data/p${i}`, mode: 'r' }));
    await expectCorruptAfterRmw({ decisions: [DECISION], pathScopes });
  });

  it('decisions 超过 1000 条被截断 → 写盘前留 .corrupt 原文', async () => {
    const decisions = Array.from({ length: 1001 }, (_, i) => ({ permission: 'fs', granted: i === 1000, decidedAt: i }));
    await expectCorruptAfterRmw(decisions);
  });

  it('记录对象里本版本不认识的字段被丢掉 → 写盘前留 .corrupt 原文', async () => {
    await expectCorruptAfterRmw({ decisions: [DECISION], grantedBy: 'user' });
  });
});
