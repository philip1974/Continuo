// @vitest-environment jsdom
// BDD: plugin-mcp-lifecycle / 插件 onload 中 await registerMcpTool:注册 IPC 在途时「禁用」随即「启用」(实例 2 的同名注册等旧注册落定);
//   旧注册落地后被撤回、其 unregister IPC 仍在途(实例 2 的注册在等它)时,用户再「禁用」随即「启用」(实例 3)。
//   期望:实例 2 已停用,它迟到的注册落定后被撤回,不挡实例 3 —— 实例 3 激活成功(enabled)、工具在 main 侧存在且本地可调用;
//   实际:实例 3 与实例 2 一起等那次 unregister,实例 2 先恢复占住本地表,实例 3 被判重名(TOOL_NAME_TAKEN)→ failed,工具彻底消失。
//   VSCode 依据:扩展停用后重新激活,新激活上下文的注册不受已停用上下文的迟到结果影响(按激活世代隔离)。(边界审计第 244 轮)(边界审计第 244 轮)
import { describe, it, expect, vi } from 'vitest';

const coApiMocks = vi.hoisted(() => ({
  pluginFsRaw: {
    _registerPlugin: vi.fn().mockResolvedValue({ token: 'tok', generation: 1 }),
    _unregisterPlugin: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('@/lib/co-api', () => ({ coApi: { pluginFsRaw: coApiMocks.pluginFsRaw } }));

import { Plugin } from '../../plugins/Plugin';
import { PluginManager, type ManagerHost, type PluginDirInfo } from '../../plugins/PluginManager';
import { PluginMcpRegistry } from '../../plugins/registries/PluginMcpRegistry';
import { createTestCoApp } from '../../plugins/test-utils';

describe('连续两次禁用后立即启用:已停用实例的迟到注册不挡最新实例', () => {
  it('第三个实例激活成功且同名工具可用', async () => {
    const mainTools = new Set<string>();
    const heldRegistrations: (() => void)[] = [];
    const heldUnregistrations: (() => void)[] = [];
    let holdRegister = true;
    let holdUnregister = true;
    const mcp = new PluginMcpRegistry({
      async register(p) {
        if (holdRegister) {
          holdRegister = false;
          await new Promise<void>((resolve) => heldRegistrations.push(resolve));
        }
        if (mainTools.has(p.name)) {
          throw Object.assign(new Error(`tool ${p.name} taken`), { code: 'TOOL_NAME_TAKEN' });
        }
        mainTools.add(p.name);
      },
      async unregister(name) {
        if (holdUnregister) {
          holdUnregister = false;
          await new Promise<void>((resolve) => heldUnregistrations.push(resolve));
        }
        mainTools.delete(name);
      },
    });
    const app = { ...createTestCoApp('1.0.0'), mcp };

    class ToolPlugin extends Plugin {
      async onload(): Promise<void> {
        await this.registerMcpTool({
          name: 'p_tool',
          description: 'demo tool',
          jsonSchema: { type: 'object' },
          inputSchema: { safeParse: (input: unknown) => ({ success: true as const, data: input }) },
          run: () => 'ok',
        });
      }
    }
    const dir: PluginDirInfo = {
      id: 'p',
      manifestText: JSON.stringify({ id: 'p', name: 'P', version: '0.1.0' }),
      moduleUrl: 'mod-p',
    };
    let enabled = new Set<string>();
    const host: ManagerHost = {
      listPluginDirs: () => [dir],
      readEnabledIds: () => enabled,
      mutateEnabledId: (id, on) => {
        enabled = on ? new Set([...enabled, id]) : new Set([...enabled].filter((x) => x !== id));
      },
      importModule: async () => ({ default: ToolPlugin }),
    };
    const mgr = new PluginManager(app, host);
    await mgr.init();
    const status = () => mgr.listAll().find((x) => x.id === 'p')?.status;

    const firstEnable = mgr.enable('p');
    await vi.waitFor(() => expect(heldRegistrations).toHaveLength(1));
    const firstDisable = mgr.disable('p');
    const secondEnable = mgr.enable('p');
    await new Promise((resolve) => setTimeout(resolve, 50));
    // 旧注册落地 → 已吊销,撤回;它的 unregister IPC 在途(实例 2 的注册在等它)
    heldRegistrations[0]!();
    await vi.waitFor(() => expect(heldUnregistrations).toHaveLength(1));
    const secondDisable = mgr.disable('p');
    const thirdEnable = mgr.enable('p');
    await new Promise((resolve) => setTimeout(resolve, 50));
    heldUnregistrations[0]!();
    await Promise.all([firstEnable, firstDisable, secondEnable, secondDisable, thirdEnable]);
    await vi.waitFor(() => expect(mainTools.has('p_tool')).toBe(true));

    expect(status()).toBe('enabled');
    await expect(mcp.invokeLocal('p_tool', {})).resolves.toBe('ok');
  });
});
