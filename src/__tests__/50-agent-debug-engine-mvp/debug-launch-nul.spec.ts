// BDD: 50-agent-debug-engine-mvp / debug_launch 的路径、参数、环境变量值含 NUL 时在入参校验处拒绝(边界审计第 165 轮)
import { describe, expect, it } from 'vitest';
import { debugLaunchInputSchema } from '../../../electron/shared/mcp-debug-schemas';

const ok = (input: unknown): boolean => debugLaunchInputSchema.safeParse(input).success;

describe('debug_launch 入参里的 NUL', () => {
  it('正常入参照常通过', () => {
    expect(ok({ program: '/w/a.js', cwd: '/w', args: ['--x', '中 文'], env: [{ name: 'A', value: 'b c\n' }] })).toBe(true);
  });
  it('env 值含 NUL → 拒绝', () => {
    expect(ok({ program: '/w/a.js', env: [{ name: 'A', value: 'a\0NODE_OPTIONS=--require /x' }] })).toBe(false);
  });
  it('args 元素含 NUL → 拒绝', () => {
    expect(ok({ program: '/w/a.js', args: ['a\0b'] })).toBe(false);
  });
  it('program / cwd 含 NUL → 拒绝', () => {
    expect(ok({ program: '/w/a.js\0' })).toBe(false);
    expect(ok({ program: '/w/a.js', cwd: '/w\0/x' })).toBe(false);
  });
});
