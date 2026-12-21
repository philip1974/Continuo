// 权限记录单条形态:main 读盘 / 写盘、renderer 读端、IPC schema 四处同一规则(此前三处漂移)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: {}, BrowserWindow: {}, ipcMain: {} }));

import {
  isIpcPathScope,
  isIpcPermissionDecision,
  recordDecisions,
  recordPathScopes,
} from '../../../electron/shared/permission-record';
import { PERMISSION_RECORD_LIMITS, PLUGIN_ID_MAX_LEN } from '../../../electron/shared/permission-record-limits';
import { isSafePluginId } from '../../../electron/shared/plugin-id';

describe('isIpcPermissionDecision', () => {
  const ok = { permission: 'fs', granted: true, decidedAt: 1 };

  it('合法项', () => {
    expect(isIpcPermissionDecision(ok)).toBe(true);
    expect(isIpcPermissionDecision({ ...ok, decidedAt: 0, granted: false })).toBe(true);
  });

  it.each([
    ['未知权限名(此前 renderer / IPC 放行)', { ...ok, permission: 'fs.read' }],
    ['负时间戳(此前 main 读盘放行)', { ...ok, decidedAt: -1 }],
    ['非有限时间戳', { ...ok, decidedAt: Number.POSITIVE_INFINITY }],
    ['NaN 时间戳', { ...ok, decidedAt: Number.NaN }],
    ['granted 非 boolean', { ...ok, granted: 'yes' }],
    ['数组', [ok]],
    ['null', null],
  ])('拒:%s', (_label, value) => {
    expect(isIpcPermissionDecision(value)).toBe(false);
  });
});

describe('isIpcPathScope', () => {
  it('合法项', () => {
    expect(isIpcPathScope({ path: '/a', mode: 'r' })).toBe(true);
    expect(isIpcPathScope({ path: '~', mode: 'rw' })).toBe(true);
    expect(
      isIpcPathScope({ path: 'x'.repeat(PERMISSION_RECORD_LIMITS.SCOPE_PATH_MAX), mode: 'r' }),
    ).toBe(true);
  });

  it.each([
    ['空 path(此前读盘 / renderer / IPC 放行)', { path: '', mode: 'r' }],
    ['超长 path', { path: 'x'.repeat(PERMISSION_RECORD_LIMITS.SCOPE_PATH_MAX + 1), mode: 'r' }],
    ['非法 mode', { path: '/a', mode: 'w' }],
    ['path 非 string', { path: 42, mode: 'r' }],
  ])('拒:%s', (_label, value) => {
    expect(isIpcPathScope(value)).toBe(false);
  });
});

describe('recordDecisions / recordPathScopes:两种记录形态取字段的单一入口', () => {
  const d = { permission: 'fs', granted: true, decidedAt: 1 } as const;
  const sc = { path: '/a', mode: 'r' } as const;

  it('旧数组形态:决策即数组本身,无 pathScopes', () => {
    expect(recordDecisions([d])).toEqual([d]);
    expect(recordPathScopes([d])).toBeUndefined();
  });

  it('新对象形态:取 decisions / pathScopes', () => {
    expect(recordDecisions({ decisions: [d], pathScopes: [sc] })).toEqual([d]);
    expect(recordPathScopes({ decisions: [d], pathScopes: [sc] })).toEqual([sc]);
    expect(recordPathScopes({ decisions: [d] })).toBeUndefined();
  });

  it('缺记录:决策为空、无 pathScopes', () => {
    expect(recordDecisions(undefined)).toEqual([]);
    expect(recordPathScopes(undefined)).toBeUndefined();
  });

  it('main 两处不再各自手写形态分支 + as 强转', () => {
    const read = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf-8');
    for (const rel of ['electron/main/ipc/plugin-fs.ipc.ts', 'electron/main/services/plugins.service.ts']) {
      const src = read(rel);
      expect(src).toContain('recordDecisions(');
      expect(src).not.toMatch(/as \{ decisions: readonly IpcPermissionDecision\[\] \}/);
    }
  });
});

describe('写端 plugin id 与读端同一长度上限', () => {
  it('isSafePluginId 拒超长 id(字符集合法也拒)', () => {
    expect(isSafePluginId('a'.repeat(PLUGIN_ID_MAX_LEN))).toBe(true);
    expect(isSafePluginId('a'.repeat(PLUGIN_ID_MAX_LEN + 1))).toBe(false);
  });

  // 安装时的暂存 / 备份目录名 `.${id}.installing-<uuid>` 比 id 多 49 字节:上限内的 id 拼出的目录名不超过文件系统单段 255 字节
  //(此前上限 256:207–256 字符的 id 通过校验,安装报 ENAMETOOLONG)
  it('上限内最长的 id 拼出的安装暂存目录名 ≤ 255 字节', () => {
    const id = 'a'.repeat(PLUGIN_ID_MAX_LEN);
    expect(Buffer.byteLength(`.${id}.installing-${'0'.repeat(36)}`)).toBeLessThanOrEqual(255);
    expect(Buffer.byteLength(`.${id}.old-${'0'.repeat(36)}`)).toBeLessThanOrEqual(255);
  });
});

describe('接线守卫', () => {
  const read = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf-8');

  it('main 与 renderer 都委托 shared 谓词,不再本地手写字段检查', () => {
    const main = read('electron/main/services/plugins.service.ts');
    expect(main).toMatch(/from '\.\.\/\.\.\/shared\/permission-record'/);
    expect(main).not.toMatch(/function isIpcPathScope\(/);
    const renderer = read('src/plugins/permissions/IpcPermissionStore.ts');
    expect(renderer).toContain('isIpcPermissionDecision(value)');
    // renderer 不解析记录里的 pathScopes(由 main 读写),因此不需要路径 scope 谓词。
    expect(renderer).not.toMatch(/function isIpcPathScope\(/);
  });

  it('IPC schema 用同一枚举与非空下限', () => {
    // 终审 P1:授权不再整条经 IPC 写入,增量变更的权限项仍用同一枚举 + 非空下限。schema 在 shared 单一来源,
    // main 的 IPC 入参直接引用它。
    const schema = read('electron/shared/plugin-permission-schema.ts');
    expect(schema).toContain('perms: z.array(z.enum(PERMISSION_KEYS)).min(1)');
    expect(read('electron/main/ipc/plugins.ipc.ts')).toContain('mutation: PermissionMutationSchema');
  });
});
