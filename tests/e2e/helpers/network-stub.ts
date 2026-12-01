// e2e 不发真实网络请求:每次启动(launchContinuo)在 main 进程拦下 defaultSession 的 http / https(renderer 的 fetch、
// 图片等)与 main 的全局 fetch。
// - 插件市场索引(src/marketplace/fetcher.ts 的 INDEX_URL)→ 返回本地夹具 tests/e2e/fixtures/marketplace-index.json
// - 回环地址(127.0.0.1 / localhost / ::1,用例自起的本地服务器)→ 照常放行
// - 其余外网主机 → 请求失败,并记到 main 的 globalThis.__continuoE2eBlockedRequests;app.close() 后据此让用例失败
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ElectronApplication } from '@playwright/test';
import { MARKETPLACE_REPO_SLUG } from '../../../electron/shared/marketplace-channels';

const INDEX_FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/marketplace-index.json');
/** = src/marketplace/fetcher.ts INDEX_URL。 */
export const MARKETPLACE_INDEX_URL = `https://raw.githubusercontent.com/${MARKETPLACE_REPO_SLUG}/main/index.json`;

export async function installNetworkStub(app: ElectronApplication): Promise<void> {
  const index = readFileSync(INDEX_FIXTURE, 'utf8');
  await app.evaluate(
    async ({ app: electronApp, net, protocol }, { index, indexUrl }) => {
      await electronApp.whenReady();
      const g = globalThis as unknown as { __continuoE2eBlockedRequests?: string[] };
      const blocked = (g.__continuoE2eBlockedRequests ??= []);
      const isLoopback = (url: string): boolean => {
        try {
          const host = new URL(url).hostname;
          return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');
        } catch {
          return false;
        }
      };
      const block = (method: string, url: string): void => {
        blocked.push(`${method} ${url}`);
        console.error(`[e2e-network-guard] blocked ${method} ${url}`);
      };
      const handler = (req: Request): Response | Promise<Response> => {
        if (isLoopback(req.url)) return net.fetch(req, { bypassCustomProtocolHandlers: true });
        if (req.method === 'GET' && req.url === indexUrl) {
          return new Response(index, {
            headers: { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*' },
          });
        }
        block(req.method, req.url);
        return Response.error();
      };
      protocol.handle('https', handler);
      protocol.handle('http', handler);
      // main 进程自己的 fetch(如插件评分 GraphQL)不经 session 协议处理器,单独包一层
      const nodeFetch = globalThis.fetch;
      globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        if (isLoopback(url) || !/^https?:/i.test(url)) return nodeFetch(input, init);
        block((init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase(), url);
        return Promise.reject(new TypeError('fetch failed (blocked by e2e network guard)'));
      }) as typeof fetch;
    },
    { index, indexUrl: MARKETPLACE_INDEX_URL },
  );
}

/** main 进程里被拦下的外网请求(app 已退出则返回 [])。 */
export async function blockedRequests(app: ElectronApplication): Promise<string[]> {
  return app
    .evaluate(() => [...((globalThis as unknown as { __continuoE2eBlockedRequests?: string[] }).__continuoE2eBlockedRequests ?? [])])
    .catch(() => []);
}
