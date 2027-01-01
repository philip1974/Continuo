// e2e 启动 Continuo 的单一入口(fixtures 与需要自管生命周期的用例共用;此前各文件各写一份
// MAIN_ENTRY + launch 参数 / env)。
import { _electron as electron } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blockedRequests, installNetworkStub } from './network-stub';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const MAIN_ENTRY = path.join(REPO_ROOT, 'out/main/index.js');

export async function launchContinuo(
  userDataDir: string,
  opts: {
    readonly timeout?: number;
    /** 追加 / 覆盖的环境变量(如工作区信任专项 e2e 的 CONTINUO_E2E_WORKSPACE_TRUST=1)。 */
    readonly env?: Readonly<Record<string, string>>;
    /** 追加的命令行参数(如 `--lang=zh-TW` 模拟系统语言)。 */
    readonly args?: readonly string[];
    /** 换一个 main 入口(如把构建复制到另一目录,模拟应用路径变化);缺省为仓库的 out/main/index.js。 */
    readonly mainEntry?: string;
  } = {},
): Promise<ElectronApplication> {
  const app = await electron.launch({
    args: [opts.mainEntry ?? MAIN_ENTRY,`--user-data-dir=${userDataDir}`, ...(opts.args ?? [])],
    // ELECTRON_DISABLE_GPU:让 CI / headless 更稳,本地无副作用;CONTINUO_E2E:main 与 preload 据此启用
    // e2e 行为 / testing helpers。
    // E2E 默认关闭工作区信任(一切受信任、不弹信任对话框,见 electron/main/ipc/workspace-trust.ipc);信任专项 e2e 经
    // opts.env 设 CONTINUO_E2E_WORKSPACE_TRUST=1 打开真实行为。
    // CONTINUO_E2E_SKIP_WELCOME:启动时不自动打开欢迎页(VSCode --skip-welcome)—— 既有用例假定首启是空编辑区;欢迎页专项 e2e
    // 经 opts.env 设为 '0' 走真实行为。
    // CONTINUO_MARKETPLACE_GITHUB_TOKEN 清空:开发者 shell 里设了评分令牌时,不让 e2e 以其身份请求 GitHub。
    env: {
      ...process.env,
      ELECTRON_DISABLE_GPU: '1',
      CONTINUO_E2E: '1',
      CONTINUO_E2E_SKIP_WELCOME: '1',
      CONTINUO_MARKETPLACE_GITHUB_TOKEN: '',
      ...opts.env,
    },
    ...(opts.timeout === undefined ? {} : { timeout: opts.timeout }),
  });
  // 测试不发真实网络请求:插件市场索引走本地夹具,外网请求一律失败并在关闭时让用例失败(见 network-stub.ts)
  await installNetworkStub(app);
  await ignoreRealMouse(app);
  const close = app.close.bind(app);
  app.close = async () => {
    const blocked = await blockedRequests(app);
    await close();
    if (blocked.length > 0) {
      throw new Error(`e2e 期间应用向外网发了请求(已拦下;请在 tests/e2e/helpers/network-stub.ts 桩掉或改用例):\n${blocked.join('\n')}`);
    }
  };
  return app;
}

/**
 * 被测窗口不接收系统真实鼠标事件(setIgnoreMouseEvents:点击穿透),用例的鼠标输入走 CDP、直达渲染进程,不受影响。
 * e2e 窗口开在屏幕上(1280×800),跑全量期间真实光标停在 / 划过窗口时系统把 mousemove 送进页面,盖掉用例合成的悬停位置:
 * 曾让「资源管理器标题栏操作:悬停时显示 / 移开后隐藏」在移开后仍显示约 3 秒、悬停后又被拉回隐藏。
 */
async function ignoreRealMouse(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electronApp, BrowserWindow }) => {
    const shield = (win: Electron.BrowserWindow): void => win.setIgnoreMouseEvents(true);
    for (const win of BrowserWindow.getAllWindows()) shield(win);
    electronApp.on('browser-window-created', (_event, win) => shield(win));
  });
}
