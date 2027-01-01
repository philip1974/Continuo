// topic-15 unified-toast-notification: shared ERROR_CODES enum and migration static guards. BDD 先行,源实现 Op3-Op11 落地后才会通过。

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ERROR_CODES,
  FS_ERROR_CODES,
} from '../../../electron/shared/error-codes';
import { mapNodeErrnoCode } from '../../../electron/main/ipc/fs/path-utils';

const ROOT = path.resolve(__dirname, '../../..');

const MAIN_TARGETS = [
  'electron/main/index.ts',
  'electron/main/ipc.ts',
  'electron/main/ipc/terminal.ipc.ts',
  'electron/main/ipc/window.ipc.ts',
  'electron/main/services/plugins.service.ts',
  'electron/main/services/mcp-host.service.ts',
  'electron/main/services/mcp-tools-terminal.ts',
  'electron/main/services/terminal-sessions.service.ts',
] as const;

const FS_TARGETS = [
  'electron/main/ipc/fs/path-utils.ts',
  'electron/main/ipc/fs/read-file.ts',
  'electron/main/ipc/fs/list-dir.ts',
  'electron/main/ipc/fs/create.ts',
  'electron/main/ipc/fs/rename.ts',
  'electron/main/ipc/fs/move-copy.ts',
] as const;

const RENDERER_TARGETS = [
  'src/shell/dock/HeaderActions.tsx',
  'src/core-plugins/TerminalPlugin.ts',
] as const;

function read(rel: string): string {
  return readFileSync(path.join(ROOT, rel), 'utf-8');
}

describe('unified-toast-notification: ERROR_CODES enum', () => {
  it('T9 exposes the exact set of unique business error code keys', () => {
    expect(Object.keys(ERROR_CODES).sort()).toEqual(
      Array.from(new Set(Object.keys(ERROR_CODES))).sort(),
    );
    // race(R4):+TERMINAL_WRITE_FAILED(34→35),write 真实失败上抛供 renderer 感知。
    // race(R31):+TERMINAL_CREATE_CANCELLED(35→36),create 期间被取消 → kill 孤儿 PTY 并以此收场。
    // 边界(E18):+FS_FILE_TOO_LARGE(36→37),readFile 超 64MiB 拦截。
    // 边界(E30):+FS_DIR_TOO_LARGE(37→38),plugin-fs list-dir 条目数超硬上限拦截。
    // 边界(E230):+TOO_MANY_STREAMS(38→39),流式 shell active 子进程超全局/per-sender 并发上限拦截。
    // 边界(E235):+TOO_MANY_TERMINALS(39→40),终端会话(真实 PTY)超全局/每窗口数量上限拦截。
    // topic-50:+5 DEBUG_* 业务错误码(40→45),agent MCP debug 工具错误稳定本地化。
    // 删 popout:open 占位 IPC:−POPOUT_NOT_IMPLEMENTED(46→45)。
    // 插件安装:+PLUGIN_ID_MISMATCH(45→46),clone 的 manifest.id 与 marketplace entry.id 不一致。
    // agent 授权:+AGENT_AUTH_REQUEST_NOT_PENDING(46→47),应答已撤销/超时的旧请求返回失败。
    // 数据安全:+FS_NOT_UTF8(47→48),编辑器文本读取入口拒绝非法 UTF-8,防保存损坏原文件。
    // 插件卸载:+PATH_SCOPE_CLEANUP_FAILED(48→49),path scope 授权清理失败时中止卸载(不删目录)。
    // debug 安全:+DEBUG_NODE_RUNTIME_NOT_FOUND(49→50),被调试程序的 node 由 main 解析,找不到即拒绝 launch。
    // 插件激活:+PLUGIN_MANIFEST_CHANGED(50→51),列举后 manifest 被更新则拒绝以旧 manifest 执行新 main。
    // 插件安装:+GIT_TIMEOUT(51→52),clone 超时独立本地化(提示 ssh host key / 交互口令)。
    // 插件安装:+PLUGIN_SYMLINK_REJECTED(52→53),克隆树含符号链接一律拒装。
    // 插件更新:+PLUGIN_DATA_PRESERVE_FAILED(53→54),旧 data.json 无法安全带入新版本时中止更新。
    // 边界(内存峰值):+FS_BUSY(54→55),插件 fs 大块读取的全局并发闸排队已满。
    // 边界(数量上限):+TOO_MANY_WINDOWS(55→56),renderer 发起的新建窗口超全局主窗口数上限。
    // 插件安装:+PLUGIN_REPO_TOO_LARGE(56→57),clone 体积 / 文件数超上限即终止并拒装。
    // −MCP_HOST_BIND_FORBIDDEN(57→56):MCP host 监听地址改为常量,不再有可被拒绝的绑定入参。
    // 边界(数量上限):+TOO_MANY_DEBUG_SESSIONS(55→56),debug 会话超全局 / 每窗口上限(此前抛无 code 的 Error)。
    // 插件安装:+PLUGIN_INCOMPATIBLE(56→57),manifest.minLMVersion 高于应用版本时覆盖前拒装。
    // Explorer:+FS_MOVE_INTO_SELF(57→58),批量移动目标是源本身或其子文件夹时明确报错(此前落成 FS_IO)。
    // 保存:+FS_READONLY / FS_NO_SPACE / FS_READONLY_FS(58→61),写保护文件拒绝覆盖、ENOSPC / EROFS 不再笼统归 FS_IO。
    // 在文件中查找:+SEARCH_FAILED(61→62),搜索 worker 崩溃 / 异常退出。
    // Explorer:+FS_TRASH_FAILED(62→63),移到废纸篓失败且非权限原因 → 询问是否永久删除。
    // 编辑器编码:+FS_UNKNOWN_ENCODING / FS_DECODE_FAILED / FS_UNENCODABLE(63→66),非 UTF-8 文件可通过编码重新打开、保存不写坏。
    // 保存:+FS_SAVE_ORIGINAL_DAMAGED(66→67),原地保存失败且没能还原原文件(写时复制卷磁盘满)→ 明说可能已损坏并给恢复副本。
    // 终端:+TERMINAL_SHELL_NOT_FOUND / TERMINAL_SHELL_NOT_A_FILE(67→69),shell 可执行文件不存在 / 不是文件时报出原因(此前只显示退出码 1)。
    // 外链:+EXTERNAL_LINK_BLOCKED / EXTERNAL_LINK_TOO_LONG(69→71),openExternal 拒绝按原因本地化(此前抛无 code 的英文 Error)。
    // 设置:+SETTINGS_FILE_INVALID(71→72),设置文件有语法错误时拒绝写入(不重置文件)。
    expect(Object.keys(ERROR_CODES)).toHaveLength(72);
    expect(ERROR_CODES.TERMINAL_CWD_UNRESOLVED).toBe(
      'TERMINAL_CWD_UNRESOLVED',
    );
    expect(ERROR_CODES.FS_EEXIST).toBe('FS_EEXIST');
  });

  it('T9b removes raw main code literals and fsError("FS_*") literals from migration targets', () => {
    const hits: string[] = [];
    for (const rel of MAIN_TARGETS) {
      const body = read(rel);
      const matches = body.match(/code:\s*['"][A-Z][A-Z0-9_]*['"]/g) ?? [];
      hits.push(...matches.map((m) => `${rel}: ${m}`));
    }
    for (const rel of FS_TARGETS) {
      const body = read(rel);
      const matches = body.match(/fsError\(\s*['"]FS_[A-Z0-9_]*['"]/g) ?? [];
      hits.push(...matches.map((m) => `${rel}: ${m}`));
    }
    expect(hits).toEqual([]);
  });

  it("T9b removes renderer .code === 'X' business-code comparisons", () => {
    const hits: string[] = [];
    for (const rel of RENDERER_TARGETS) {
      const body = read(rel);
      const matches =
        body.match(/\.code\s*===\s*['"][A-Z][A-Z0-9_]*['"]/g) ?? [];
      hits.push(...matches.map((m) => `${rel}: ${m}`));
    }
    expect(hits).toEqual([]);
  });

  // 名字 / 路径过长(嵌套新建的总长等)此前报「文件 I/O 错误」,看不出是名字的问题
  it('ENAMETOOLONG maps to FS_BAD_NAME', () => {
    expect(mapNodeErrnoCode({ code: 'ENAMETOOLONG' })).toBe(FS_ERROR_CODES.FS_BAD_NAME);
  });

  it('T-FS-IO maps unknown node errno values to FS_ERROR_CODES.FS_IO', () => {
    expect(mapNodeErrnoCode({ code: 'EWHATEVER' })).toBe(
      FS_ERROR_CODES.FS_IO,
    );
  });
});
