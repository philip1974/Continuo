// e2e 不在用户系统剪贴板里留下测试数据:CONTINUO_E2E 下主进程启动时快照剪贴板、退出时被改过就写回。
// 守护:启动 → 读剪贴板 → 主进程写 + 原生 ⌘C 写入随机内容 → 关闭 → 再启动读回,与启动前一致。
// BDD: src/__tests__/e2e-clipboard-guard/
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import { createMacClipboardStore } from '../../electron/main/e2e-clipboard-mac';
import { captureMainProcessLog, closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo, REPO_ROOT } from './helpers/launch';

/** 剪贴板全部条目的 类型 → 内容(Blob 转 base64)。 */
const read = (app: ElectronApplication) =>
  app.evaluate(async ({ clipboard }) => {
    const out: Record<string, string>[] = [];
    for (const item of await clipboard.read()) {
      const entry: Record<string, string> = {};
      for (const type of item.types) {
        const v = await item.getType(type).catch(() => undefined);
        entry[type] = v instanceof Blob ? Buffer.from(await v.arrayBuffer()).toString('base64') : JSON.stringify(v);
      }
      out.push(entry);
    }
    return out;
  });

test('e2e 改写系统剪贴板(主进程写 + 原生 ⌘C)后退出:剪贴板回到启动前', async () => {
  const testInfo = test.info();
  test.setTimeout(90_000);
  const dirs = [mkdtempSync(path.join(tmpdir(), 'continuo-e2e-clip-a-')), mkdtempSync(path.join(tmpdir(), 'continuo-e2e-clip-b-'))];
  try {
    const a = await launchContinuo(dirs[0]!);
    captureMainProcessLog(a, testInfo.outputDir);
    const before = await read(a);
    const sentinel = `e2e-clipboard-${Date.now()}-${Math.random()}`;
    const win = await a.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    await a.evaluate(
      ({ clipboard, ClipboardItem }, s) => clipboard.write([new ClipboardItem({ 'text/plain': `${s}-main`, 'text/html': `<b>${s}</b>` })]),
      sentinel,
    );
    expect(await a.evaluate(({ clipboard }) => clipboard.readText())).toBe(`${sentinel}-main`);
    await win.evaluate((s) => {
      const ta = document.createElement('textarea');
      ta.id = 'e2e-clip-src';
      ta.value = `${s}-native`;
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
    }, sentinel);
    await win.keyboard.press('ControlOrMeta+KeyC');
    await expect.poll(() => a.evaluate(({ clipboard }) => clipboard.readText())).toBe(`${sentinel}-native`);
    await closeDiscardingUnsaved(a);

    const b = await launchContinuo(dirs[1]!);
    captureMainProcessLog(b, testInfo.outputDir);
    try {
      await (await b.firstWindow()).waitForLoadState('domcontentloaded');
      expect(await read(b)).toEqual(before);
    } finally {
      await closeDiscardingUnsaved(b);
    }
  } finally {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  }
});

// 第三百二十八轮审计:macOS 上经 Electron 写回会改变条目 / 类型(单张 PNG 变成两条两张图、HTML 被加 <meta charset>、
// 文本 + 文件 + PNG 的图片丢失),而 Electron clipboard.read() 只返回第一条 → 这里在平台层(NSPasteboard)比较。
const jxa = (src: string, ...args: string[]) =>
  execFileSync('osascript', ['-l', 'JavaScript', '-e', src, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).trim();

/** NSPasteboard 每个条目:「类型 字节摘要」(没数据、由系统按需换算的类型记 nil),类型排序。 */
function pasteboard(): string[][] {
  const items = JSON.parse(
    jxa(String.raw`ObjC.import('AppKit');
function run() {
  const items = $.NSPasteboard.generalPasteboard.pasteboardItems, out = [];
  for (let i = 0; i < (items.isNil() ? 0 : items.count); i++) {
    const it = items.objectAtIndex(i), row = {};
    for (let j = 0; j < it.types.count; j++) {
      const t = ObjC.unwrap(it.types.objectAtIndex(j)), d = it.dataForType(t);
      row[t] = d.isNil() ? null : ObjC.unwrap(d.base64EncodedStringWithOptions(0));
    }
    out.push(row);
  }
  return JSON.stringify(out);
}`),
  ) as Record<string, string | null>[];
  return items.map((row) =>
    Object.entries(row)
      .map(([t, b]) => `${t} ${b === null ? 'nil' : createHash('sha256').update(b).digest('hex').slice(0, 16)}`)
      .sort(),
  );
}

/** 用 AppKit 构造常见组合(与 Finder / 浏览器 / 预览等写入的形态一致)。参数:组合 PNG 文件 文件A 文件B。 */
const SET_COMBO = String.raw`ObjC.import('AppKit');
function run(argv) {
  const [combo, pngPath, fileA, fileB] = argv;
  const pb = $.NSPasteboard.generalPasteboard;
  pb.clearContents;
  const data = (s) => $(s).dataUsingEncoding($.NSUTF8StringEncoding);
  const png = $.NSData.dataWithContentsOfFile(pngPath);
  const url = (p) => ObjC.unwrap($.NSURL.fileURLWithPath(p).absoluteString);
  const item = (pairs) => {
    const it = $.NSPasteboardItem.alloc.init;
    for (const [t, v] of pairs) typeof v === 'string' ? it.setStringForType($(v), t) : it.setDataForType(v, t);
    return it;
  };
  const write = (objs) => { if (!pb.writeObjects($(objs))) throw new Error('writeObjects failed'); };
  if (combo === 'text') write([item([['public.utf8-plain-text', 'plain text']])]);
  else if (combo === 'rich-text') write([item([['public.utf8-plain-text', 'hello rich'], ['public.rtf', data('{\\rtf1\\ansi hello {\\b rich}}')], ['public.html', data('<b>hello</b> rich')]])]);
  else if (combo === 'finder-file') {
    pb.declareTypesOwner($(['NSFilenamesPboardType', 'public.file-url', 'public.utf8-plain-text']), $());
    pb.setPropertyListForType($([fileA]), 'NSFilenamesPboardType');
    pb.setStringForType($(url(fileA)), 'public.file-url');
    pb.setStringForType($('fa.txt'), 'public.utf8-plain-text');
  } else if (combo === 'file') write([$.NSURL.fileURLWithPath(fileA)]);
  else if (combo === 'two-files') write([$.NSURL.fileURLWithPath(fileA), $.NSURL.fileURLWithPath(fileB)]);
  else if (combo === 'png') write([item([['public.png', png]])]);
  else if (combo === 'tiff') write([$.NSImage.alloc.initWithData(png)]);
  else if (combo === 'html-png') write([item([['public.utf8-plain-text', 'pic'], ['public.html', data('<img src="x.png">')], ['public.png', png]])]);
  else if (combo === 'text-file-png') write([item([['public.utf8-plain-text', 'fa.txt'], ['public.file-url', url(fileA)], ['public.png', png]])]);
  else if (combo === 'all') write([item([['public.utf8-plain-text', 'all text'], ['public.rtf', data('{\\rtf1\\ansi all}')], ['public.html', data('<i>all</i>')], ['public.file-url', url(fileA)], ['public.png', png]])]);
  else throw new Error('unknown combo ' + combo);
  // 写完在本进程里读回一次再退出:不读就退出时,多个条目(两个文件)约四分之一只剩第一条(本机实测 11/15 → 读回后 15/15)
  return pb.pasteboardItems.count;
}`;

test.describe('macOS:常见剪贴板组合经 e2e 还原后条目 / 类型 / 字节不变', () => {
  test.skip(process.platform !== 'darwin', '在 NSPasteboard 层比较');
  const TEXT = 'public.utf8-plain-text';
  const FILE = 'public.file-url';
  const PNG = 'public.png';
  /** 各组合每个条目至少应有的类型。 */
  const COMBOS: Record<string, string[][]> = {
    text: [[TEXT]],
    'rich-text': [[TEXT, 'public.rtf', 'public.html']],
    'finder-file': [[TEXT, FILE]],
    file: [[FILE]],
    'two-files': [[FILE], [FILE]],
    png: [[PNG]],
    tiff: [['public.tiff']],
    'html-png': [[TEXT, 'public.html', PNG]],
    'text-file-png': [[TEXT, FILE, PNG]],
    all: [[TEXT, 'public.rtf', 'public.html', FILE, PNG]],
  };
  /**
   * macOS 写入偶发丢 public.file-url(另一进程读回时少一个条目 / 类型,直接用 AppKit 写也一样;两个文件最常见;构造脚本退出前
   * 已读回一次压低了概率)→ 构造后隔一会儿再读回(读回不全时再等几次),仍不全就重写;都构造不出 → null(夹具问题,不是被测
   * 行为:调用方跳过,不判失败)。
   */
  const setCombo = async (combo: string, files = fx): Promise<string[][] | null> => {
    const want = COMBOS[combo]!;
    const complete = (got: string[][]) =>
      got.length === want.length && want.every((types, k) => types.every((t) => got[k]!.some((row) => row.startsWith(`${t} `))));
    for (let i = 0; i < 6; i++) {
      jxa(SET_COMBO, combo, path.join(REPO_ROOT, 'build/icon.png'), path.join(files, 'fa.txt'), path.join(files, 'fb.txt'));
      for (let j = 0; j < 4; j++) {
        await new Promise((r) => setTimeout(r, 150 * (j + 1)));
        const got = pasteboard();
        if (complete(got)) return got;
      }
    }
    return null;
  };
  let fx = '';
  // 用例会改写开发者本人的剪贴板:先原样保存,全部跑完原样还原
  let user: ReturnType<typeof createMacClipboardStore> | null = null;
  let userText = Buffer.alloc(0);

  test.beforeAll(() => {
    userText = execFileSync('pbpaste');
    user = createMacClipboardStore(tmpdir()); // afterAll 里 dispose
    user.save();
    fx = mkdtempSync(path.join(tmpdir(), 'continuo-e2e-clip-fx-'));
    writeFileSync(path.join(fx, 'fa.txt'), 'a');
    writeFileSync(path.join(fx, 'fb.txt'), 'b');
  });
  test.afterAll(async () => {
    rmSync(fx, { recursive: true, force: true });
    if (!user) return;
    try {
      // 与守护一样:写后读回不同就再写
      for (let i = 0; i < 5 && !(await user.same()); i++) await user.restore();
      expect(await user.same()).toBe(true);
      expect(execFileSync('pbpaste').equals(userText)).toBe(true);
    } finally {
      user.dispose();
    }
  });

  for (const combo of Object.keys(COMBOS)) {
    test(combo, async () => {
      test.setTimeout(60_000);
      const before = await setCombo(combo);
      test.skip(before === null, `本机构造不出剪贴板组合 ${combo}(macOS 读回少 public.file-url,夹具问题,非还原缺陷)`);
      const dir = mkdtempSync(path.join(tmpdir(), 'continuo-e2e-clip-'));
      try {
        const app = await launchContinuo(dir);
        captureMainProcessLog(app, test.info().outputDir);
        await (await app.firstWindow()).waitForLoadState('domcontentloaded');
        await app.evaluate(({ clipboard, ClipboardItem }) =>
          clipboard.write([new ClipboardItem({ 'text/plain': 'e2e-sentinel', 'text/html': '<b>e2e</b>' })]),
        );
        expect(pasteboard()).not.toEqual(before);
        await closeDiscardingUnsaved(app);
        expect(pasteboard()).toEqual(before);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  // 第一百零四轮审计:剪贴板里的文件引用指向已删除的文件 → 写回后系统读回时丢掉,此前守护 5 次比对都不同、最后剪贴板为空
  for (const combo of ['file', 'two-files', 'text-file-png']) {
    test(`文件引用指向已删除的文件(${combo})→ 跳过它、保留其余类型 / 引用路径文本,不清空剪贴板`, async () => {
      test.setTimeout(60_000);
      const gone = mkdtempSync(path.join(tmpdir(), 'continuo-e2e-clip-gone-'));
      writeFileSync(path.join(gone, 'fa.txt'), 'a');
      writeFileSync(path.join(gone, 'fb.txt'), 'b');
      const built = await setCombo(combo, gone);
      rmSync(gone, { recursive: true, force: true });
      test.skip(built === null, `本机构造不出剪贴板组合 ${combo}(夹具问题,非还原缺陷)`);
      const dir = mkdtempSync(path.join(tmpdir(), 'continuo-e2e-clip-'));
      try {
        const app = await launchContinuo(dir);
        captureMainProcessLog(app, test.info().outputDir);
        await (await app.firstWindow()).waitForLoadState('domcontentloaded');
        await app.evaluate(({ clipboard, ClipboardItem }) =>
          clipboard.write([new ClipboardItem({ 'text/plain': 'e2e-sentinel', 'text/html': '<b>e2e</b>' })]),
        );
        await closeDiscardingUnsaved(app);
        const after = pasteboard();
        // 条目数不变;文件 URL 跳过,其余类型原样(只剩文件 URL 的条目留下它的路径文本)
        expect(after).toHaveLength(built!.length);
        const expected = built!.map((row) => {
          const kept = row.filter((r) => !r.startsWith(`${FILE} `));
          return kept.length > 0 ? kept : null;
        });
        after.forEach((row, k) => {
          expect(row.some((r) => r.startsWith(`${FILE} `))).toBe(false);
          if (expected[k]) expect(row).toEqual(expected[k]);
          else expect(row.map((r) => r.split(' ')[0])).toEqual([TEXT]);
        });
        const text = execFileSync('pbpaste', { encoding: 'utf8' });
        expect(text).not.toBe('e2e-sentinel');
        if (combo !== 'text-file-png') expect(text).toContain(path.join(gone, 'fa.txt'));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});
