// BDD: statusbar-git-branch / git 目录监听因目录被换而重挂:不抖动、补推一次(边界审计第 150 轮)
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createGitDirWatchRegistry,
  GIT_DIR_CHANGE_COALESCE_MS,
  type GitDirWatcher,
} from '../../../electron/main/services/git-dir-watch.service';

// 附加监听的 .git/info 由实现按 path.join 拼出(Windows 上是 \r\.git\info)
const INFO = path.join('/r/.git', 'info');

interface Made { dir: string; closed: boolean; fire: (f?: string) => void }
const setup = (o: { missing: Set<string>; staleDirs: Set<string> }) => {
  const made: Made[] = [];
  const notify = vi.fn();
  const reg = createGitDirWatchRegistry({
    create: (dir, onChange): GitDirWatcher => {
      if (o.missing.has(dir)) throw new Error('ENOENT');
      const m: Made = { dir, closed: false, fire: (f = 'HEAD') => onChange(f) };
      made.push(m);
      // 生产语义:建立时记 ino;之后目录被删 / 重建 → stale。这里用「建立之后才加入 staleDirs」模拟
      const bornStale = o.staleDirs.has(dir);
      return { close: () => void (m.closed = true), stale: () => !bornStale && o.staleDirs.has(dir) };
    },
    notify,
  });
  return { made, notify, reg };
};
afterEach(() => vi.useRealTimers());

describe('git watch', () => {
  it('附加目录建立时不存在:不在组里,反复 ensure 不重挂', () => {
    const s = setup({ missing: new Set([INFO, '/r']), staleDirs: new Set() });
    s.reg.ensure(1, '/r/.git', ['/r']);
    expect(s.made.map((m) => m.dir)).toEqual(['/r/.git']);
    s.reg.ensure(1, '/r/.git', ['/r']);
    s.reg.ensure(1, '/r/.git', ['/r']);
    expect(s.made.length).toBe(1);
  });
  it('附加目录建立后被删:重挂一次后稳定(不每次 status 都重挂)', () => {
    const o = { missing: new Set<string>(), staleDirs: new Set<string>() };
    const s = setup(o);
    s.reg.ensure(1, '/r/.git', ['/r']);
    expect(s.made.length).toBe(3);
    o.staleDirs.add(INFO);
    o.missing.add(INFO);
    s.reg.ensure(1, '/r/.git', ['/r']);
    expect(s.made.length).toBe(5);
    s.reg.ensure(1, '/r/.git', ['/r']);
    s.reg.ensure(1, '/r/.git', ['/r']);
    expect(s.made.length).toBe(5);
  });
  it('重挂前刚收到变化、还没推送:这次变化不应丢(重挂后补推一次)', () => {
    vi.useFakeTimers();
    const o = { missing: new Set<string>(), staleDirs: new Set<string>() };
    const s = setup(o);
    s.reg.ensure(1, '/r/.git', ['/sub']);
    s.made.find((m) => m.dir === '/sub')!.fire('.gitignore'); // 上级目录的 .gitignore 变了,100ms 合并窗口内
    o.staleDirs.add(INFO); // 同时 info/ 被删后重建
    s.reg.ensure(1, '/r/.git', ['/sub']); // 另一来源触发的 status 在窗口内完成
    vi.advanceTimersByTime(GIT_DIR_CHANGE_COALESCE_MS * 3);
    expect(s.notify).toHaveBeenCalledTimes(1);
  });
});
