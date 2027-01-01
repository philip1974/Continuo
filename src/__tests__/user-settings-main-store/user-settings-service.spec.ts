// @vitest-environment node
// 主进程设置存储(electron/main/services/user-settings.service):真实磁盘读写。见同目录 README。
import { chmod, lstat, mkdir, readFile, readdir, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTempDirs } from '../_helpers/tmp-dir';

const h = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => h.dir } }));

import {
  USER_SETTINGS_FILE_NAMES,
  _resetUserSettingsForTest,
  adoptNewerLocale,
  getUserSettingsSnapshot,
  importUserSettings,
  loadUserSettings,
  onUserSettingsChanged,
  onUserSettingsReloadedFromDisk,
  updateUserSettings,
} from '../../../electron/main/services/user-settings.service';
import { _resetSettingsForTest, loadSettings } from '../../../electron/main/services/settings.service';
import { USER_SETTINGS_ENTRIES_MAX, USER_SETTINGS_FILE_MAX_BYTES } from '../../../electron/shared/user-settings';

const tmp = setupTempDirs();
const fileOf = (scope: 'settings' | 'keybindings'): string => path.join(h.dir, USER_SETTINGS_FILE_NAMES[scope]);
const readJson = async (scope: 'settings' | 'keybindings'): Promise<unknown> =>
  JSON.parse(await readFile(fileOf(scope), 'utf8'));

beforeEach(async () => {
  h.dir = await tmp.make('ui196-user-settings-');
  _resetUserSettingsForTest();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('文件名', () => {
  it('不与 main 自己的 settings.json({version, locale})冲突;两类记录各一个文件', () => {
    expect(USER_SETTINGS_FILE_NAMES).toEqual({ settings: 'user-settings.json', keybindings: 'user-keybindings.json' });
  });
});

describe('读入', () => {
  it('缺文件 → 空记录,needsImport(首次启动新版本,待迁入旧 localStorage)', async () => {
    await loadUserSettings();
    const snap = getUserSettingsSnapshot();
    expect(snap.settings).toMatchObject({ record: {}, needsImport: true, persistBlocked: false });
    expect(snap.keybindings).toMatchObject({ record: {}, needsImport: true, persistBlocked: false });
  });

  it('已有文件 → 读入记录,不需要迁移', async () => {
    await writeFile(fileOf('settings'), JSON.stringify({ 'editor.fontSize': 18, 'general.theme': 'light' }));
    await loadUserSettings();
    expect(getUserSettingsSnapshot().settings).toMatchObject({
      record: { 'editor.fontSize': 18, 'general.theme': 'light' },
      needsImport: false,
    });
  });

  // VSCode configurationEditing:文件有语法错误 → 拒绝写入(「请先打开设置文件改正错误」),文件不动。
  // 此前移成 .corrupt 并写回 {}:手改到一半的文件在启动 / 下一次界面修改时把全部设置重置
  it('文件有语法错误 → 原样留着(不隔离、不重写),修改被拒(SETTINGS_FILE_INVALID);修好后照常', async () => {
    await writeFile(fileOf('settings'), '{ "editor.fontSize": 18, oops');
    await loadUserSettings();
    expect(getUserSettingsSnapshot().settings).toMatchObject({ record: {}, needsImport: false });
    await expect(updateUserSettings('settings', { 'editor.wordWrap': 'on' }, [])).rejects.toMatchObject({
      code: 'SETTINGS_FILE_INVALID',
    });
    expect(await readFile(fileOf('settings'), 'utf8')).toBe('{ "editor.fontSize": 18, oops');
    expect((await readdir(h.dir)).some((n) => n.includes('.corrupt'))).toBe(false);
    await writeFile(fileOf('settings'), '{ "editor.fontSize": 18 }');
    await updateUserSettings('settings', { 'editor.wordWrap': 'on' }, []);
    expect(await readJson('settings')).toEqual({ 'editor.fontSize': 18, 'editor.wordWrap': 'on' });
  });

  it('运行中被手改出语法错误 → 修改被拒、文件不动,内存沿用改坏之前的值', async () => {
    await writeFile(fileOf('settings'), '{ "editor.fontSize": 18, "general.theme": "light" }');
    await loadUserSettings();
    const broken = '{ "editor.fontSize": 18,\n "general.theme": "li';
    await writeFile(fileOf('settings'), broken);
    await expect(updateUserSettings('settings', { 'editor.fontSize': 15 }, [])).rejects.toMatchObject({
      code: 'SETTINGS_FILE_INVALID',
    });
    expect(await readFile(fileOf('settings'), 'utf8')).toBe(broken);
    expect(getUserSettingsSnapshot().settings.record).toEqual({ 'editor.fontSize': 18, 'general.theme': 'light' });
    expect((await readdir(h.dir)).some((n) => n.includes('.corrupt'))).toBe(false);
  });

  // 第 101 轮复审:改坏后又存了一次(仍有错)—— 此前第二次按重读成功,记录清成 {} 并广播
  it('运行中被改出语法错误:重读期间(同步快照不排队)任何时刻都不是空记录(边界审计第 119 轮)', async () => {
    await writeFile(fileOf('settings'), JSON.stringify({ a: 1 }));
    await loadUserSettings();
    for (let round = 0; round < 10; round += 1) {
      await writeFile(fileOf('settings'), `{ "a": ${String(round)},`);
      const seen: unknown[] = [];
      let done = false;
      const updating = updateUserSettings('settings', { b: 2 }, []).catch(() => undefined).finally(() => (done = true));
      while (!done) {
        seen.push(getUserSettingsSnapshot().settings.record);
        await new Promise((resolve) => setImmediate(resolve));
      }
      await updating;
      expect(seen.filter((record) => JSON.stringify(record) !== '{"a":1}')).toEqual([]);
    }
  });

  it('运行中连续两次存成语法错误 → 内存仍是改坏之前的值', async () => {
    await writeFile(fileOf('settings'), '{ "editor.fontSize": 18 }');
    await loadUserSettings();
    for (const broken of ['{ "editor.fontSize": 18, oo', '{ "editor.fontSize": 18, "x": 1, oops more']) {
      await writeFile(fileOf('settings'), broken);
      await expect(updateUserSettings('settings', { a: 1 }, [])).rejects.toMatchObject({ code: 'SETTINGS_FILE_INVALID' });
      expect(getUserSettingsSnapshot().settings.record).toEqual({ 'editor.fontSize': 18 });
    }
  });

  // 第 101 轮复审:有语法错误的文件被删掉后,此前「语法错误」标记留着,本次运行之后的修改全被拒
  it('有语法错误的文件被删掉 → 下一次修改照常新建', async () => {
    await writeFile(fileOf('settings'), '{ oops');
    await loadUserSettings();
    await expect(updateUserSettings('settings', { a: 1 }, [])).rejects.toMatchObject({ code: 'SETTINGS_FILE_INVALID' });
    await rm(fileOf('settings'));
    await updateUserSettings('settings', { a: 1 }, []);
    expect(await readJson('settings')).toEqual({ a: 1 });
  });

  // VSCode 把空的 / 只有注释的 settings.json 当 {}:此前当成损坏,原文件(连同注释)移成 .corrupt、写回 {}
  it.each(['', '   \n', '// 我的设置\n', '/* todo */', '\ufeff'])('空 / 只有空白或注释的文件 %j → 空记录,不隔离、不改动文件', async (text) => {
    await writeFile(fileOf('settings'), text);
    await loadUserSettings();
    expect(getUserSettingsSnapshot().settings).toMatchObject({ record: {}, needsImport: false });
    expect((await readdir(h.dir)).some((n) => n.includes('.corrupt'))).toBe(false);
    expect(await readFile(fileOf('settings'), 'utf8')).toBe(text);
  });

  // 未闭合的块注释吞掉了后面的全部设置:不是空文件,按语法错误处理(原样留着;此前当成空记录,下次修改把整份设置覆盖掉)
  it('未闭合的块注释 `/* x` → 语法错误:文件不动,修改被拒', async () => {
    const text = '/* 我的设置 *\n{ "editor.fontSize": 20 }\n';
    await writeFile(fileOf('settings'), text);
    await loadUserSettings();
    await expect(updateUserSettings('settings', { a: 1 }, [])).rejects.toMatchObject({ code: 'SETTINGS_FILE_INVALID' });
    expect(await readFile(fileOf('settings'), 'utf8')).toBe(text);
  });

  // 运行中用外部编辑器改了文件:此前内存只在启动时读一次,下一次在界面改设置按内存整份重写,外部改动悄悄丢失
  it('运行中文件被外部改过 → 下一次修改在磁盘内容上增量写,外部改动保留;各窗口收到新记录', async () => {
    await writeFile(fileOf('settings'), '{ // 字号\n "editor.fontSize": 18, }');
    await loadUserSettings();
    await writeFile(fileOf('settings'), '{ "editor.fontSize": 20, "editor.wordWrap": "on" }');
    const seen: unknown[] = [];
    const off = onUserSettingsChanged((scope, state) => {
      if (scope === 'settings') seen.push(state.record);
    });
    await updateUserSettings('settings', { 'general.theme': 'light' }, []);
    off();
    const want = { 'editor.fontSize': 20, 'editor.wordWrap': 'on', 'general.theme': 'light' };
    expect(await readJson('settings')).toEqual(want);
    expect(getUserSettingsSnapshot().settings.record).toEqual(want);
    expect(seen.at(-1)).toEqual(want);
  });

  // 外部改动没有发起窗口:重读后回调最新记录(main 据此对齐界面语言,见 i18n.ipc)
  it('运行中重读了被外部改过的文件 → 「重读」回调收到这次修改提交后的记录;没重读 → 不回调', async () => {
    await writeFile(fileOf('settings'), '{}');
    await loadUserSettings();
    const seen: unknown[] = [];
    const off = onUserSettingsReloadedFromDisk((scope, record) => seen.push([scope, record]));
    await updateUserSettings('settings', { 'general.theme': 'light' }, []);
    expect(seen).toEqual([]);
    await writeFile(fileOf('settings'), '{ "general.language": "zh", "general.theme": "light", "x": 1 }');
    await updateUserSettings('settings', { 'general.theme': 'dark' }, []);
    await writeFile(fileOf('settings'), '{ "general.language": "ko", "general.theme": "dark" }');
    await updateUserSettings('settings', { 'general.theme': 'dark' }, []);
    off();
    expect(seen).toEqual([
      ['settings', { 'general.language': 'zh', 'general.theme': 'dark', x: 1 }],
      ['settings', { 'general.language': 'ko', 'general.theme': 'dark' }],
    ]);
  });

  it('重读成功但这次修改超上限被拒 → 仍回调重读到的记录、各窗口收到它', async () => {
    await writeFile(fileOf('settings'), '{}');
    await loadUserSettings();
    const big = { ...Object.fromEntries(Array.from({ length: USER_SETTINGS_ENTRIES_MAX - 1 }, (_, i) => [`k${i}`, i])), 'general.language': 'zh' };
    await writeFile(fileOf('settings'), JSON.stringify(big));
    const reloaded: unknown[] = [];
    const changed: unknown[] = [];
    const off1 = onUserSettingsReloadedFromDisk((_s, record) => reloaded.push(record['general.language']));
    const off2 = onUserSettingsChanged((_s, state) => changed.push(state.record['general.language']));
    await expect(updateUserSettings('settings', { extra: 1 }, [])).rejects.toThrow();
    off1();
    off2();
    expect(reloaded).toEqual(['zh']);
    expect(changed).toEqual(['zh']);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('外部改过且重读失败(读权限被去掉)→ 这次修改按写盘失败抛出、内存记录不变;权限恢复后下次修改照常重读并写盘', async () => {
    await writeFile(fileOf('settings'), JSON.stringify({ a: 1, b: 2 }));
    await loadUserSettings();
    await writeFile(fileOf('settings'), JSON.stringify({ a: 1, b: 3 }));
    await chmod(fileOf('settings'), 0o000);
    try {
      await expect(updateUserSettings('settings', { c: 9 }, [])).rejects.toMatchObject({ code: 'FS_DENIED' });
      expect(getUserSettingsSnapshot().settings).toMatchObject({ record: { a: 1, b: 2 }, persistBlocked: false });
    } finally {
      await chmod(fileOf('settings'), 0o644);
    }
    expect(await readJson('settings')).toEqual({ a: 1, b: 3 });
    await updateUserSettings('settings', { c: 9 }, []);
    expect(await readJson('settings')).toEqual({ a: 1, b: 3, c: 9 });
  });

  it('按 JSONC 读(同 VSCode):注释、尾逗号照常读入,字符串里的 // 与 , 原样;不当成损坏', async () => {
    await writeFile(
      fileOf('settings'),
      '{\n  // bigger font\n  "editor.fontSize": 18, /* inline */\n  "a": "http://x/,]",\n  "b": "q\\"//,}",\n}\n',
    );
    await loadUserSettings();
    expect(getUserSettingsSnapshot().settings.record).toEqual({ 'editor.fontSize': 18, a: 'http://x/,]', b: 'q"//,}' });
    expect((await readdir(h.dir)).some((n) => n.includes('.corrupt'))).toBe(false);
  });

  it('文件开头带 UTF-8 BOM(记事本等编辑器手改后保存)→ 照常读取,不当成损坏', async () => {
    await writeFile(fileOf('settings'), '\uFEFF' + JSON.stringify({ 'editor.fontSize': 18 }));
    await loadUserSettings();
    expect(getUserSettingsSnapshot().settings.record).toEqual({ 'editor.fontSize': 18 });
    expect((await readdir(h.dir)).some((n) => n.includes('.corrupt'))).toBe(false);
  });

  it.skipIf(process.platform === 'win32')('设置文件是指向 dotfiles 的符号链接 → 修改写穿到目标文件,链接保持不变', async () => {
    const dotDir = path.join(h.dir, 'dotfiles');
    await mkdir(dotDir);
    const target = path.join(dotDir, 'settings.json');
    await writeFile(target, JSON.stringify({ 'editor.fontSize': 18 }));
    await symlink(target, fileOf('settings'));
    await loadUserSettings();
    await updateUserSettings('settings', { 'editor.fontSize': 20 }, []);
    expect((await lstat(fileOf('settings'))).isSymbolicLink()).toBe(true);
    expect(JSON.parse(await readFile(target, 'utf8'))).toEqual({ 'editor.fontSize': 20 });
  });

  it.skipIf(process.platform === 'win32')('写穿时沿用链接目标原来的权限(不收紧成 0600);目标损坏 → 复制留证,链接保留', async () => {
    const dotDir = path.join(h.dir, 'dotfiles');
    await mkdir(dotDir);
    const target = path.join(dotDir, 'settings.json');
    await writeFile(target, JSON.stringify({ 'editor.fontSize': 18 }));
    await chmod(target, 0o644);
    await symlink(target, fileOf('settings'));
    const kbTarget = path.join(dotDir, 'keybindings.json');
    await writeFile(kbTarget, '[1]'); // 不是对象 = 损坏(语法错误的文件不隔离,见上)
    await symlink(kbTarget, fileOf('keybindings'));
    await loadUserSettings();
    await updateUserSettings('settings', { 'editor.fontSize': 20 }, []);
    expect((await stat(target)).mode & 0o777).toBe(0o644);
    expect((await lstat(fileOf('keybindings'))).isSymbolicLink()).toBe(true);
    expect(JSON.parse(await readFile(kbTarget, 'utf8'))).toEqual({});
    expect(await readFile(`${fileOf('keybindings')}.corrupt`, 'utf8')).toBe('[1]');
  });

  it.skipIf(process.platform === 'win32')('文件本身不是链接、只是 userData 路径经过链接(~/.config 被 stow 链走)→ 照旧收紧成 0600', async () => {
    const realDir = h.dir;
    await writeFile(fileOf('settings'), JSON.stringify({ a: 1 }));
    await chmod(fileOf('settings'), 0o644);
    const alias = path.join(path.dirname(realDir), `${path.basename(realDir)}-alias`);
    await symlink(realDir, alias);
    try {
      h.dir = alias;
      await loadUserSettings();
      await updateUserSettings('settings', { a: 2 }, []);
      expect((await stat(path.join(realDir, USER_SETTINGS_FILE_NAMES.settings))).mode & 0o777).toBe(0o600);
    } finally {
      h.dir = realDir;
      await rm(alias, { force: true });
    }
  });

  it('部分条目非法 → 隔离原文件,抢救合法条目并立即写回', async () => {
    const raw = JSON.stringify({ ok: 'x', n: 3, obj: { a: 1 }, arr: [1], nul: null, b: true });
    await writeFile(fileOf('keybindings'), raw);
    await loadUserSettings();
    expect(await readFile(`${fileOf('keybindings')}.corrupt`, 'utf8')).toBe(raw);
    expect(await readJson('keybindings')).toEqual({ ok: 'x', n: 3, b: true });
    expect(getUserSettingsSnapshot().keybindings.record).toEqual({ ok: 'x', n: 3, b: true });
  });

  it('非对象(数组)→ 损坏,隔离并写回空记录', async () => {
    await writeFile(fileOf('settings'), '[1,2]');
    await loadUserSettings();
    expect(await readFile(`${fileOf('settings')}.corrupt`, 'utf8')).toBe('[1,2]');
    expect(await readJson('settings')).toEqual({});
  });

  it('超大文件 → 不读内容,整体隔离并写回空记录', async () => {
    await writeFile(fileOf('settings'), `{"a":"${'x'.repeat(USER_SETTINGS_FILE_MAX_BYTES)}"}`);
    await loadUserSettings();
    expect((await readdir(h.dir)).filter((n) => n.startsWith('user-settings.json.corrupt'))).toHaveLength(1);
    expect(await readJson('settings')).toEqual({});
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    '读不出来(权限 / IO)→ 按空记录、persistBlocked,修改只留在内存、绝不覆盖原文件',
    async () => {
      const original = JSON.stringify({ 'editor.fontSize': 20 });
      await writeFile(fileOf('settings'), original);
      await chmod(fileOf('settings'), 0o000);
      try {
        await loadUserSettings();
        expect(getUserSettingsSnapshot().settings).toMatchObject({ record: {}, needsImport: false, persistBlocked: true });
        const r = await updateUserSettings('settings', { 'general.theme': 'light' }, []);
        expect(r.record).toEqual({ 'general.theme': 'light' });
        // 迁移也不接受(文件存在、内容未知)
        const imported = await importUserSettings('settings', { 'editor.fontSize': 12 });
        expect(imported.record).toEqual({ 'general.theme': 'light' });
      } finally {
        await chmod(fileOf('settings'), 0o600);
      }
      expect(await readFile(fileOf('settings'), 'utf8')).toBe(original);
    },
  );
});

describe('修改:立即原子写盘', () => {
  it('update 返回时文件已是新内容(之后进程被强杀也不丢);删 key 同样立即写盘', async () => {
    await loadUserSettings();
    const r1 = await updateUserSettings('settings', { 'editor.fontSize': 18 }, []);
    expect(await readJson('settings')).toEqual({ 'editor.fontSize': 18 });
    expect(r1.record).toEqual({ 'editor.fontSize': 18 });
    await updateUserSettings('settings', { 'general.theme': 'light' }, ['editor.fontSize']);
    expect(await readJson('settings')).toEqual({ 'general.theme': 'light' });
    // 不留临时文件
    expect((await readdir(h.dir)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('无变化 → 不写盘、不升版本、不通知', async () => {
    await loadUserSettings();
    await updateUserSettings('settings', { a: 1 }, []);
    const v = getUserSettingsSnapshot().settings.version;
    const listener = vi.fn();
    onUserSettingsChanged(listener);
    const before = await stat(fileOf('settings'));
    const r = await updateUserSettings('settings', { a: 1 }, ['missing']);
    expect(r.version).toBe(v);
    expect(listener).not.toHaveBeenCalled();
    expect((await stat(fileOf('settings'))).mtimeMs).toBe(before.mtimeMs);
    expect(await readJson('settings')).toEqual({ a: 1 });
  });

  it('并发的增量修改(多个窗口改不同 key)串行合并,一个都不丢;版本单调,每次提交通知一次', async () => {
    await loadUserSettings();
    const seen: number[] = [];
    onUserSettingsChanged((scope, s) => {
      if (scope === 'settings') seen.push(s.version);
    });
    await Promise.all([
      updateUserSettings('settings', { a: 1 }, []),
      updateUserSettings('settings', { b: 2 }, []),
      updateUserSettings('settings', { c: 3 }, []),
    ]);
    expect(await readJson('settings')).toEqual({ a: 1, b: 2, c: 3 });
    expect(seen).toHaveLength(3);
    expect([...seen].sort((x, y) => x - y)).toEqual(seen);
  });

  it('两类记录互不影响', async () => {
    await loadUserSettings();
    await updateUserSettings('keybindings', { 'editor.save': 'mod+shift+s' }, []);
    expect(await readJson('keybindings')).toEqual({ 'editor.save': 'mod+shift+s' });
    await expect(readFile(fileOf('settings'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('`__proto__` 键写成自有属性并原样落盘', async () => {
    await loadUserSettings();
    const r = await updateUserSettings('settings', JSON.parse('{"__proto__":"x"}') as Record<string, string>, []);
    expect(Object.hasOwn(r.record, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(r.record)).toBe(Object.prototype);
    expect(await readFile(fileOf('settings'), 'utf8')).toContain('"__proto__": "x"');
  });

  it('超条目上限 → 拒写(PAYLOAD_TOO_LARGE),记录与文件不变', async () => {
    const full: Record<string, number> = {};
    for (let i = 0; i < USER_SETTINGS_ENTRIES_MAX; i++) full[`k${i}`] = i;
    await writeFile(fileOf('settings'), JSON.stringify(full));
    await loadUserSettings();
    await expect(updateUserSettings('settings', { extra: 1 }, [])).rejects.toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
    expect(Object.keys(getUserSettingsSnapshot().settings.record)).toHaveLength(USER_SETTINGS_ENTRIES_MAX);
  });

  it('超文件字节上限 → 拒写(PAYLOAD_TOO_LARGE),记录与文件不变', async () => {
    await loadUserSettings();
    await updateUserSettings('settings', { keep: 1 }, []);
    const big: Record<string, string> = {};
    for (let i = 0; i < 40; i++) big[`t${i}`] = 'y'.repeat(60 * 1024);
    await expect(updateUserSettings('settings', big, [])).rejects.toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
    expect(getUserSettingsSnapshot().settings.record).toEqual({ keep: 1 });
    expect(await readJson('settings')).toEqual({ keep: 1 });
  });

  // chmod 0o500 在 Windows 上不阻止在目录里建文件(只控制只读属性),root 下同样无效:造不出写盘失败
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('写盘失败 → 抛错,记录不变(renderer 回滚)', async () => {
    await loadUserSettings();
    await updateUserSettings('settings', { keep: 1 }, []);
    // 目录不可写:临时文件建不出来
    await chmod(h.dir, 0o500);
    try {
      await expect(updateUserSettings('settings', { other: 2 }, [])).rejects.toBeTruthy();
    } finally {
      await chmod(h.dir, 0o700);
    }
    expect(getUserSettingsSnapshot().settings.record).toEqual({ keep: 1 });
    expect(await readJson('settings')).toEqual({ keep: 1 });
  });
});

describe('一次性迁移(IMPORT)', () => {
  it('文件原本不存在 → 迁入并立即写盘;之后不再需要迁移', async () => {
    await loadUserSettings();
    await importUserSettings('settings', { 'editor.fontSize': 16 });
    expect(await readJson('settings')).toEqual({ 'editor.fontSize': 16 });
    expect(getUserSettingsSnapshot().settings.needsImport).toBe(false);
  });

  it('第二个窗口再迁入 / 文件已存在 / 迁入前已有修改 → 不接受,只认文件', async () => {
    await loadUserSettings();
    await importUserSettings('settings', { a: 1 });
    const r = await importUserSettings('settings', { a: 2, b: 3 });
    expect(r.record).toEqual({ a: 1 });

    await updateUserSettings('keybindings', { x: 'mod+x' }, []);
    const k = await importUserSettings('keybindings', { y: 'mod+y' });
    expect(k.record).toEqual({ x: 'mod+x' });
    expect(await readJson('keybindings')).toEqual({ x: 'mod+x' });
  });

  it('已有文件 → 不接受迁入', async () => {
    await writeFile(fileOf('settings'), JSON.stringify({ a: 1 }));
    await loadUserSettings();
    const r = await importUserSettings('settings', { a: 2 });
    expect(r.record).toEqual({ a: 1 });
  });

  it('空记录不算迁移(仍可由别的窗口迁入)', async () => {
    await loadUserSettings();
    await importUserSettings('settings', {});
    expect(getUserSettingsSnapshot().settings.needsImport).toBe(true);
  });
});

// 语言两处存储(main settings.json 的 locale、user-settings.json 的 general.language)只改了一边时较新者胜。
describe('语言:settings.json 与 general.language 不一致时较新者胜', () => {
  const localeFile = (): string => path.join(h.dir, 'settings.json');
  beforeEach(() => _resetSettingsForTest());
  async function seed(language: string | null, locale: string, localeNewer: boolean): Promise<void> {
    await writeFile(fileOf('settings'), JSON.stringify(language === null ? { x: 1 } : { 'general.language': language, x: 1 }));
    await writeFile(localeFile(), JSON.stringify({ version: 1, locale }));
    const older = new Date(Date.now() - 60_000);
    const newer = new Date();
    await utimes(localeNewer ? fileOf('settings') : localeFile(), older, older);
    await utimes(localeNewer ? localeFile() : fileOf('settings'), newer, newer);
  }

  it('settings.json 较新(降级期间旧版本改了语言)→ general.language 跟上它', async () => {
    await seed('en', 'zh', true);
    await Promise.all([loadSettings(), loadUserSettings()]);
    await adoptNewerLocale('zh', 'en', localeFile());
    expect(await readJson('settings')).toEqual({ 'general.language': 'zh', x: 1 });
    expect(getUserSettingsSnapshot().settings.record).toEqual({ 'general.language': 'zh', x: 1 });
  });

  it('settings.json 较新且是系统默认语言 → 删掉 general.language(= 默认)', async () => {
    await seed('ko', 'en', true);
    await Promise.all([loadSettings(), loadUserSettings()]);
    await adoptNewerLocale('en', 'en', localeFile());
    expect(await readJson('settings')).toEqual({ x: 1 });
  });

  it('user-settings.json 较新、有显式覆盖 → 不动(renderer 把 general.language 推给 main)', async () => {
    await seed('ko', 'zh', false);
    await Promise.all([loadSettings(), loadUserSettings()]);
    expect(await adoptNewerLocale('zh', 'en', localeFile())).toBeNull();
    expect(await readJson('settings')).toEqual({ 'general.language': 'ko', x: 1 });
  });

  // 边界审计第 277 / 279 轮:恢复默认后没来得及推 main 就退出(或关着应用时手删覆盖)→ 建窗前 main 改用系统语言,不交给窗口挂载时
  // 按可能过时的快照推(会盖掉别的窗口随后选的语言)
  it('user-settings.json 较新、没有覆盖而 main ≠ 系统语言 → 返回系统语言(main 建窗前改用),文件不动', async () => {
    await seed(null, 'ko', false);
    await Promise.all([loadSettings(), loadUserSettings()]);
    expect(await adoptNewerLocale('ko', 'en', localeFile())).toBe('en');
    expect(await readJson('settings')).toEqual({ x: 1 });
  });

  it('一致 / 文件不存在(首次迁入还没做)→ 不动', async () => {
    await seed(null, 'en', true);
    await Promise.all([loadSettings(), loadUserSettings()]);
    await adoptNewerLocale('en', 'en', localeFile());
    expect(await readJson('settings')).toEqual({ x: 1 });

    _resetUserSettingsForTest();
    _resetSettingsForTest();
    h.dir = await tmp.make('ui196-user-settings-');
    await writeFile(localeFile(), JSON.stringify({ version: 1, locale: 'zh' }));
    await Promise.all([loadSettings(), loadUserSettings()]);
    await adoptNewerLocale('zh', 'en', localeFile());
    expect(getUserSettingsSnapshot().settings.needsImport).toBe(true);
  });
});
