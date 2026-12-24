// BDD: workspace-trust / 信任闸在途期间页面重载,迟到的流式 START 不起进程(边界审计第 157 轮)
// 流式 shell:信任闸在途期间页面整页重载 → 这次 START 属于已被撕掉的旧文档,不应再起进程
import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ spawned: 0 }));
vi.mock('node:child_process', async () => {
  const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process');
  const { EventEmitter: Emitter } = await import('node:events');
  return {
    ...actual,
    spawn: vi.fn(() => {
      h.spawned += 1;
      return Object.assign(new Emitter(), {
        stdout: new Emitter(),
        stderr: new Emitter(),
        pid: undefined,
        kill: () => true,
        exitCode: null,
        signalCode: null,
      });
    }),
  };
});

import { registerPluginShellStreamHandlers } from '../../../electron/main/services/plugin-shell-stream.service';
import { PLUGIN_SHELL_STREAM_CHANNELS } from '../../../electron/shared/plugin-shell-stream-channels';

it('闸在途时 renderer 重载:迟到的 START 不起进程(或被拒)', async () => {
  const handlers = new Map<string, (...a: unknown[]) => unknown>();
  const ipcMain = { handle: (ch: string, fn: (...a: unknown[]) => unknown) => handlers.set(ch, fn) };
  let release: (() => void)[] = [];
  const gate = vi.fn(() => new Promise<void>((resolve) => release.push(resolve)));
  registerPluginShellStreamHandlers(ipcMain as never, gate);
  const start = handlers.get(PLUGIN_SHELL_STREAM_CHANNELS.START)!;
  const sender = Object.assign(new EventEmitter(), { id: 8, send: vi.fn(), isDestroyed: () => false, getURL: () => 'app://x' });
  const open = (): void => {
    release.forEach((resolve) => resolve());
    release = [];
  };

  // 先起一条流:重载回收钩子挂到 sender 上
  const first = start({ sender }, 'first', 'echo', [], {});
  open();
  await first;
  expect(h.spawned).toBe(1);

  // 第二条 START 卡在闸上时整页重载(旧文档名下的流被回收,此后旧文档不会再发 ABORT)
  const late = Promise.resolve(start({ sender }, 'late', 'echo', [], {})).catch(() => undefined);
  sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'app://x' });
  open();
  await late;
  // 现状:闸放行后照常 spawn(2),进程属于已不存在的文档,要等超时(默认 5 分钟)/ 下次重载 / 关窗才被回收
  expect(h.spawned).toBe(1);
});
