// 授权弹窗节流不受墙钟回拨影响:冷却 / 速率窗口记的是 Date.now() 绝对值,系统时间被往回调(手动改时间、NTP 大幅校正)后
// 此前 `now < until` 一直成立 —— 回拨 1 小时,30 秒的冷却变成约 1 小时拒绝一切 agent 授权 / 插件 scope 请求。
// 期望:回拨后最多按冷却上限(PROMPT_DENY_COOLDOWN_MAX_MS)等待;速率窗口不把「未来」的弹窗记录算进去。
import { describe, expect, it } from 'vitest';
import {
  PROMPT_DENY_COOLDOWN_MAX_MS,
  PROMPT_RATE_MAX,
  PromptThrottle,
} from '../../../electron/main/lib/prompt-throttle';

const T = 10_000_000_000;
const HOUR = 60 * 60_000;

describe('PromptThrottle:墙钟回拨', () => {
  it('被拒后时钟回拨 1 小时 → 冷却至多按上限,过了上限即可再弹', () => {
    const throttle = new PromptThrottle();
    expect(throttle.admit('s', ['k'], T).ok).toBe(true);
    throttle.endPrompt('s');
    throttle.noteDecision('s', ['k'], 'deny', T);
    const rewound = T - HOUR;
    const blocked = throttle.admit('s', ['k'], rewound);
    expect(blocked).toMatchObject({ ok: false, reason: 'cooldown' });
    expect(blocked.ok === false && blocked.retryAfterMs).toBeLessThanOrEqual(PROMPT_DENY_COOLDOWN_MAX_MS);
    expect(throttle.admit('s', ['k'], rewound + PROMPT_DENY_COOLDOWN_MAX_MS).ok).toBe(true);
  });

  it('弹满速率上限后时钟回拨 → 这些「未来」的记录不计入速率窗口', () => {
    const throttle = new PromptThrottle();
    for (let i = 0; i < PROMPT_RATE_MAX; i += 1) {
      expect(throttle.admit('s', [`k${String(i)}`], T + i).ok).toBe(true);
      throttle.endPrompt('s');
    }
    expect(throttle.admit('s', ['x'], T + 100)).toMatchObject({ ok: false, reason: 'rate' });
    expect(throttle.admit('s', ['x'], T - HOUR).ok).toBe(true);
  });
});
