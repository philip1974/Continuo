// @vitest-environment jsdom
// BDD: plugin-mcp-lifecycle / 插件 onload 中 await registerMcpTool,注册 IPC 尚在途时用户「禁用」(激活被中止)随即「启用」:
//   旧实例那次在途注册属于已停用的实例,迟到完成后应被丢弃,不得挡住新实例同名工具的注册。
//   期望:新实例的同名注册等旧注册落定、被撤回后再注册 → 激活成功(status enabled)、工具在 main 侧存在且本地可调用;实际:新实例注册被本地表判重名
//   (TOOL_NAME_TAKEN)→ onload 抛错 → 插件 failed,旧注册落地后又因已吊销被注销,工具彻底消失。
//   VSCode 依据:扩展停用后重新激活,新激活上下文的注册不受已停用上下文的迟到结果影响(按激活世代隔离)。(边界审计第 243 轮)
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

describe('禁用后立即启用:旧实例在途的 MCP 工具注册不挡新实例', () => {
  it('新实例激活成功且同名工具可用', async () => {
    const mainTools = new Set<string>();
    const heldRegistrations: (() => void)[] = [];
    let holdNext = true;
    const mcp = new PluginMcpRegistry({
      async register(p) {
        if (holdNext) {
          holdNext = false;
          await new Promise<void>((resolve) => heldRegistrations.push(resolve));
        }
        if (mainTools.has(p.name)) {
          throw Object.assign(new Error(`tool ${p.name} taken`), { code: 'TOOL_NAME_TAKEN' });
        }
        mainTools.add(p.name);
      },
      async unregister(name) {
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
    // 注册 IPC 在途:禁用(中止激活)随即启用
    const disabling = mgr.disable('p');
    const secondEnable = mgr.enable('p');
    // 新实例已走到同名注册(旧注册仍在途)
    await new Promise((resolve) => setTimeout(resolve, 50));
    // 旧实例的注册此时才落地(新实例的同名注册等它落定、被撤回后再注册)
    heldRegistrations[0]!();
    await Promise.all([firstEnable, disabling, secondEnable]);
    await vi.waitFor(() => expect(mainTools.has('p_tool')).toBe(true));

    expect(status()).toBe('enabled');
    await expect(mcp.invokeLocal('p_tool', {})).resolves.toBe('ok');
  });
});
