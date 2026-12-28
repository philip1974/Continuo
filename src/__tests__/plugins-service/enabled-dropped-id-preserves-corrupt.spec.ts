// @vitest-environment jsdom
// BDD: 插件启用状态持久化 / _enabled.json 里有本版本不认识的 id(如更新版本写入、本版本 id 规则不接受的形态)而被读端丢弃时,
//   随后任意插件的启用 / 禁用(整表 RMW)会把它从盘上抹掉 —— 写入前必须先留 `_enabled.json.corrupt` 原文。
//   场景:_enabled.json = ["Vendor.Plugin", "com.a"];用户在本版本启用 com.b。
//   期望:com.a 照旧启用;_enabled.json.corrupt 是写入前的原文。现状:Vendor.Plugin 被静默删除,不留任何证据。
//   依据:同仓兄弟入口 _permissions.json(记录被丢弃 → 先留 .corrupt)、整文件损坏 → preserveCorruptSnapshot;
//   VSCode 的存储读写不会因为一条记录看不懂就把它从磁盘删除。(边界审计第 270 轮)(边界审计第 270 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readEnabledIds, setEnabledId } from '../../../electron/main/services/plugins.service';

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'lm-plugins-enabled-drop-'));
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe('_enabled.json 条目被读端丢弃后的整表写入留证', () => {
  it('不认识的 id 被丢弃 → 启用别的插件写盘前留 .corrupt 原文', async () => {
    const raw = JSON.stringify(['Vendor.Plugin', 'com.a']);
    writeFileSync(join(tmp, '_enabled.json'), raw);

    await setEnabledId(tmp, 'com.b', true);

    expect((await readEnabledIds(tmp)).sort()).toEqual(['com.a', 'com.b']);
    const corrupt = join(tmp, '_enabled.json.corrupt');
    expect(existsSync(corrupt)).toBe(true);
    expect(readFileSync(corrupt, 'utf-8')).toBe(raw);
  });
});
