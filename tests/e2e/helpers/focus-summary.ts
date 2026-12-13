// 系统焦点断言未验证时的汇总告警(第七十六轮审计 A3)。expectOsFocus 拿不到系统焦点时只记 annotation、用例照常通过,list / json
// 汇总全绿,看不出有多少焦点断言其实没验证。Playwright 的 globalSetup 建一个记录文件(路径经环境变量传给 worker),helper 每跳过
// 一条往里追加一行;全部跑完(teardown)汇总条数,在 stderr 打明显告警 —— 不依赖 reporter(命令行 --reporter 会替换配置里的
// reporter),也不污染 json reporter 的 stdout。
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ENV = 'CONTINUO_E2E_FOCUS_LOG';

/** expectOsFocus 跳过一条断言时调:记下用例(没有 globalSetup 时 —— 单独引用 helper —— 不记)。 */
export function recordUnverifiedFocus(test: string): void {
  const file = process.env[ENV];
  if (file) appendFileSync(file, `${JSON.stringify(test)}\n`);
}

/** 汇总文案;没有未验证的 → null。 */
export function focusSummary(log: string): string | null {
  const tests = log.split('\n').filter(Boolean).map((line) => JSON.parse(line) as string);
  if (tests.length === 0) return null;
  const counts = new Map<string, number>();
  for (const t of tests) counts.set(t, (counts.get(t) ?? 0) + 1);
  const lines = [...counts].map(([t, n]) => `  - ${t}${n > 1 ? ` ×${n}` : ''}`);
  return [
    `[警告] ${tests.length} 条焦点断言未验证:应用拿不到系统焦点(别的应用在前台)。这些用例通过不代表窗口焦点行为正确,`,
    '  请让本应用能到前台(不与其它 Electron 测试并发)后重跑:',
    ...lines,
  ].join('\n');
}

export default function globalSetup(): () => void {
  const dir = mkdtempSync(join(tmpdir(), 'continuo-e2e-focus-'));
  const file = join(dir, 'unverified.jsonl');
  appendFileSync(file, '');
  process.env[ENV] = file;
  return () => {
    try {
      const summary = focusSummary(readFileSync(file, 'utf8'));
      if (summary) console.warn(`\n${summary}\n`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}
