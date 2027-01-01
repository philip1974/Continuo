// @vitest-environment jsdom
// BDD: 插件权限持久化 / _permissions.json 里某条插件记录不合当前契约(如更新版本写入、本版本不认识的权限项)而被读端整条丢弃时,
//   随后任意插件的授权写入(整表 RMW)会把这条记录从盘上抹掉 —— 写入前必须先留 `_permissions.json.corrupt` 原文。
//   场景:com.a 的记录含已知的 fs=授权 与一条未知权限项;com.b 记录正常。用户在本版本给 com.c 授权 shell。
//   期望:com.b 照旧保留;_permissions.json.corrupt 是写入前的原文(com.a 的全部决策可找回)。现状:com.a 整条被静默删除,不留任何证据。
//   依据:同仓兄弟入口(整文件 JSON 损坏 / 形态不合法 → preserveCorruptSnapshot;explorer-ext.json 并入后不合 schema → 同样先留 .corrupt);
//   VSCode 的存储读写不会因为一条记录看不懂就把它从磁盘删除。(边界审计第 269 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mutatePluginPermissions, readPermissions } from '../../../electron/main/services/plugins.service';

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'lm-plugins-perm-drop-'));
  for (const id of ['com.a', 'com.b', 'com.c']) mkdirSync(join(tmp, id), { recursive: true });
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe('_permissions.json 记录被读端丢弃后的整表写入留证', () => {
  it('含未知权限项的记录被丢弃 → 别的插件授权写盘前留 .corrupt 原文', async () => {
    const raw = JSON.stringify({
      'com.a': [
        { permission: 'fs', granted: true, decidedAt: 1700000000000 },
        { permission: 'camera', granted: true, decidedAt: 1700000000001 },
      ],
      'com.b': [{ permission: 'network', granted: true, decidedAt: 1700000000002 }],
    });
    writeFileSync(join(tmp, '_permissions.json'), raw);

    await mutatePluginPermissions(tmp, 'com.c', { kind: 'set', perms: ['shell'], granted: true });

    const after = await readPermissions(tmp);
    expect(Object.keys(after).sort()).toEqual(['com.b', 'com.c']);
    expect(readFileSync(join(tmp, '_permissions.json.corrupt'), 'utf-8')).toBe(raw);
  });
});
