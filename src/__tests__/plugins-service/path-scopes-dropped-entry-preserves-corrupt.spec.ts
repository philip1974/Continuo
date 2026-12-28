// @vitest-environment jsdom
// BDD: 插件路径授权持久化 / _plugin-path-scopes.json 里某插件的某条 scope 不合当前契约(如更新版本写入的本版本不认识的 mode)
//   而被读端丢弃时,随后任意插件的路径授权写入(整表 RMW)会把它从盘上抹掉 —— 写入前必须先留 `_plugin-path-scopes.json.corrupt` 原文。
//   场景:com.a 有 /work(r)与 /data(未知 mode "w");用户在本版本给 com.b 授权 /tmp/x(rw)。
//   期望:com.a 的 /work 照旧保留;.corrupt 是写入前的原文(com.a 的 /data 授权可找回)。现状:/data 被静默删除,不留任何证据。
//   依据:同仓兄弟入口 _permissions.json(记录被丢弃 → 先留 .corrupt)、整文件损坏 → preserveCorruptSnapshot;
//   VSCode 的存储读写不会因为一条记录看不懂就把它从磁盘删除。(边界审计第 270 轮)(边界审计第 270 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readPluginPathScopes, writePluginPathScopes } from '../../../electron/main/services/plugins.service';

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'lm-plugins-scopes-drop-'));
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe('_plugin-path-scopes.json 条目被读端丢弃后的整表写入留证', () => {
  it('不认识 mode 的 scope 被丢弃 → 别的插件授权写盘前留 .corrupt 原文', async () => {
    const raw = JSON.stringify({
      'com.a': [
        { path: '/work', mode: 'r' },
        { path: '/data', mode: 'w' },
      ],
    });
    writeFileSync(join(tmp, '_plugin-path-scopes.json'), raw);

    await writePluginPathScopes(tmp, 'com.b', [{ path: '/tmp/x', mode: 'rw' }]);

    expect(await readPluginPathScopes(tmp, 'com.a')).toEqual([{ path: '/work', mode: 'r' }]);
    const corrupt = join(tmp, '_plugin-path-scopes.json.corrupt');
    expect(existsSync(corrupt)).toBe(true);
    expect(readFileSync(corrupt, 'utf-8')).toBe(raw);
  });
});
