// 原生复选框的键盘焦点环与其它控件同为 --md-focus-ring 实线(VSCode focusBorder),不落回系统强调色(Chromium outline: auto)。
// BDD: src/__tests__/design-system/(原生按钮键盘焦点环)
import { test, expect } from './fixtures/electron-app';
import { waitForTestHooks } from './helpers/app-ready';

test('权限对话框的复选框:Tab 聚焦后轮廓为 1px solid --md-focus-ring', async ({ window }) => {
  await waitForTestHooks(window);
  await window.evaluate(() => {
    void globalThis.__continuoTest!.requestPermissions('com.focus.ring', ['fs', 'network']);
  });
  const modal = window.locator('.wm-modal-content');
  await expect(modal).toBeVisible();
  const box = modal.locator('input[type=checkbox]').first();
  // 键盘走到第一个复选框(真实 Tab 序列,:focus-visible 生效)
  for (let i = 0; i < 12 && !(await box.evaluate((el) => el === document.activeElement)); i++) {
    await window.keyboard.press('Shift+Tab');
  }
  await expect(box).toBeFocused();
  const ring = await box.evaluate((el) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--md-focus-ring)';
    document.body.appendChild(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    const cs = getComputedStyle(el);
    return { focusVisible: el.matches(':focus-visible'), style: cs.outlineStyle, width: cs.outlineWidth, color: cs.outlineColor, expected };
  });
  expect(ring).toEqual({ focusVisible: true, style: 'solid', width: '1px', color: ring.expected, expected: ring.expected });
  await window.keyboard.press('Escape');
});

// 实心填充控件(已勾选复选框 = accent 填充、主按钮 = primary 填充)的焦点环画在控件外侧:HC 下 focusBorder 叠在填充上
// 只有 1.24:1 / 1.64:1,环在外侧才落在背景上。四主题:环在外侧(offset ≥ 1px)、环色对外侧背景 ≥ 3:1、不被祖先 overflow 裁掉。
// BDD: src/__tests__/high-contrast-theme/(README「4. HC 专有边框」)
test('四主题:已勾选复选框与主按钮(对话框 / toast)的键盘焦点环画在外侧、对背景 ≥ 3:1、不被裁掉', async ({ window }) => {
  test.setTimeout(90_000);
  await waitForTestHooks(window);
  const probe = (el: Element) => {
    const parse = (c: string) => {
      const m = c.match(/[\d.]+/g)!.map(Number);
      return { r: m[0]!, g: m[1]!, b: m[2]!, a: m.length > 3 ? m[3]! : 1 };
    };
    const lin = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    const lum = (c: { r: number; g: number; b: number }) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
    const cs = getComputedStyle(el);
    // 外侧环落在父级背景上
    let bg = 'rgb(0, 0, 0)';
    for (let e = el.parentElement; e; e = e.parentElement) {
      const c = getComputedStyle(e).backgroundColor;
      if (parse(c).a > 0.99) {
        bg = c;
        break;
      }
    }
    const [x, y] = [lum(parse(cs.outlineColor)), lum(parse(bg))];
    const w = parseFloat(cs.outlineWidth);
    const off = parseFloat(cs.outlineOffset);
    const b = el.getBoundingClientRect();
    const ring = { l: b.left - off - w, t: b.top - off - w, r: b.right + off + w, b: b.bottom + off + w };
    const clipped: string[] = [];
    for (let e = el.parentElement; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const c = e.getBoundingClientRect();
      if (ring.l < c.left - 0.1 || ring.t < c.top - 0.1 || ring.r > c.right + 0.1 || ring.b > c.bottom + 0.1) clipped.push(e.className.toString());
    }
    return {
      focusVisible: el.matches(':focus-visible'),
      style: cs.outlineStyle,
      offset: off,
      contrast: (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05),
      clipped,
    };
  };
  const expectOutside = (r: ReturnType<typeof probe>, what: string) => {
    expect(r.focusVisible, what).toBe(true);
    expect(r.style, what).toBe('solid');
    expect(r.offset, what).toBeGreaterThanOrEqual(1);
    expect(r.contrast, what).toBeGreaterThanOrEqual(3);
    expect(r.clipped, what).toEqual([]);
  };

  for (const theme of ['dark', 'light', 'hcDark', 'hcLight'] as const) {
    await window.evaluate((t) => globalThis.__continuoTest!.setSettingValue('general.theme', t), theme);
    await window.evaluate(() => {
      void globalThis.__continuoTest!.requestPermissions('com.focus.ring', ['fs', 'network']);
    });
    const modal = window.locator('.wm-modal-content');
    await expect(modal).toBeVisible();
    const box = modal.locator('input[type=checkbox]').first();
    await expect(box).toBeChecked();
    for (let i = 0; i < 12 && !(await box.evaluate((el) => el === document.activeElement)); i++) {
      await window.keyboard.press('Shift+Tab');
    }
    await expect(box).toBeFocused();
    expectOutside(await box.evaluate(probe), `${theme} 已勾选复选框`);

    const primary = modal.locator('.wm-button[data-variant="primary"]');
    for (let i = 0; i < 12 && !(await primary.evaluate((el) => el === document.activeElement)); i++) {
      await window.keyboard.press('Tab');
    }
    await expect(primary).toBeFocused();
    const p = await primary.evaluate(probe);
    expectOutside(p, `${theme} 对话框主按钮`);
    expect(p.offset, `${theme} 对话框主按钮`).toBeGreaterThanOrEqual(2);
    await window.keyboard.press('Escape');
    await expect(modal).toBeHidden();

    // toast 操作按钮行里的主按钮(真实 toast 样式类;toast 内焦点环色为等级色,HC 下为 focusBorder)
    await window.evaluate(() => {
      const vp = document.createElement('div');
      vp.className = 'toast-viewport';
      vp.id = 'e2e-toast-focus';
      vp.innerHTML =
        '<div class="toast toast--info"><span class="toast__icon"></span><div class="toast__main"><div class="toast__body">' +
        '<span class="toast__message">m</span></div><div class="toast__actions">' +
        '<button class="wm-button" data-variant="primary" data-size="sm">P</button></div></div></div>';
      document.body.appendChild(vp);
    });
    const toastBtn = window.locator('#e2e-toast-focus .wm-button');
    await window.keyboard.press('Shift');
    await toastBtn.focus();
    const tp = await toastBtn.evaluate(probe);
    expectOutside(tp, `${theme} toast 主按钮`);
    expect(tp.offset, `${theme} toast 主按钮`).toBeGreaterThanOrEqual(2);
    await window.evaluate(() => document.getElementById('e2e-toast-focus')?.remove());
  }
});
