// @vitest-environment jsdom
// BDD:菜单开着时右键另一处(另一行 / tab)再打开新菜单 —— 模态菜单令 body pointer-events:none,按下不移动焦点,打开前的焦点
// 是旧菜单的项(随之卸载)或 body;新菜单关闭后焦点还原到那里就掉到 body。打开前把焦点给右键处的可聚焦元素(VSCode:右键
// 行 / tab 焦点移到该处,菜单关闭后回到它)。见同目录 README「焦点」、explorer-tree README。e2e: context-menu-reopen-focus
import { afterEach, describe, expect, it } from 'vitest';
import { focusContextMenuTargetIfLost } from '../../lib/menu-surface';

afterEach(() => {
  document.body.innerHTML = '';
});

function setup() {
  document.body.innerHTML = `
    <div id="trigger" style="display: contents">
      <div id="tab" role="tab" tabindex="-1"><span id="label">a.ts</span></div>
    </div>
    <div id="other" tabindex="0"></div>
    <div role="menu" tabindex="-1"><div id="item" role="menuitem" tabindex="-1">Copy</div></div>`;
  const $ = (id: string) => document.getElementById(id)!;
  const fire = () => focusContextMenuTargetIfLost({ target: $('label'), currentTarget: $('trigger') });
  return { $, fire };
}

describe('右键打开菜单前的焦点', () => {
  it('焦点在另一个菜单里 → 移到右键处最近的可聚焦元素', () => {
    const { $, fire } = setup();
    $('item').focus();
    fire();
    expect(document.activeElement).toBe($('tab'));
  });
  it('焦点已丢失(body)→ 同上', () => {
    const { $, fire } = setup();
    fire();
    expect(document.activeElement).toBe($('tab'));
  });
  it('焦点在别处(编辑器等)→ 不动(右键按下已决定焦点,同既有行为)', () => {
    const { $, fire } = setup();
    $('other').focus();
    fire();
    expect(document.activeElement).toBe($('other'));
  });
  it('右键处在触发区内没有可聚焦元素 → 不动', () => {
    document.body.innerHTML = '<div tabindex="0" id="outer"><div id="trigger"><span id="label">x</span></div></div>';
    focusContextMenuTargetIfLost({ target: document.getElementById('label')!, currentTarget: document.getElementById('trigger')! });
    expect(document.activeElement).toBe(document.body);
  });
});
