// @vitest-environment jsdom
// BDD: terminal-title / 3 前台进程显示名截到 LABEL_MAX 时按码位截断,不留半个代理对:Linux 上 node-pty 的 process 是 argv[0],
// 程序可把 argv[0] 设成任意长(如 `exec -a` 一长串 emoji);processDisplayName 用 String#slice 按 UTF-16 截,奇数前缀时
// 第 512 个码元恰是代理对的高半 → 存进会话的 processName 末尾是孤立代理项,tab 标题中间截断保留尾部,把它显示成「�」。
// 期望:显示名与 tab 标题都不含孤立代理项(同 lib/untrusted-text 的「按码位截断,不拆代理对」;VSCode 原样显示进程名,
// 不会造出孤立代理项)。(边界审计第 383 轮)
import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '@/i18n';
import { terminalPanelTitle } from '@/shell/dock/terminal-panel-id';
import { processDisplayName } from '../../../electron/shared/shell-process-name';
import { LABEL_MAX } from '../../../electron/shared/terminal-create';

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

beforeEach(() => setLocale('zh'));

describe('前台进程显示名超长截断不拆代理对', () => {
  const argv0 = `/usr/local/bin/a${'😀'.repeat(300)}`;

  it('processDisplayName 截断后不超过 LABEL_MAX 且不含孤立代理项', () => {
    const name = processDisplayName(argv0);
    expect(name.length).toBeLessThanOrEqual(LABEL_MAX);
    expect(name.startsWith('a😀')).toBe(true);
    expect(LONE_SURROGATE.test(name)).toBe(false);
  });

  it('据此显示的终端 tab 标题不含孤立代理项', () => {
    const title = terminalPanelTitle({
      sessionId: 'term-long',
      defaultTitleIndex: 1,
      originHint: 'user',
      exited: false,
      processName: processDisplayName(argv0),
    });
    expect(LONE_SURROGATE.test(title)).toBe(false);
  });
});
