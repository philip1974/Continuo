// BDD:popout 恢复前改写布局。① 位置重启不漂移:dockview 6 把 popout 序列化成屏幕绝对坐标,恢复时 addPopoutGroup 又加一次
// 主窗原点(window.screenX + box.left);fromJSON 前换算成相对主窗原点,加回后即原值。② 子窗 url 换成当前构建的 popout url:
// 存盘的绝对 url 在应用路径变化后会被主进程拒绝(popout 被并回主窗)。见同目录 README 第 2 条。
import { describe, expect, it } from 'vitest';
import { popoutsForRestore } from '@/shell/dock/popout-restore-position';

const grid = { root: { type: 'branch', data: [] }, width: 1, height: 1, orientation: 'HORIZONTAL' };
const URL_NOW = 'file:///Applications/Continuo.app/Contents/Resources/app.asar/out/renderer/index.html?popout=1';

describe('popoutsForRestore', () => {
  it('每个 popout 的 left/top 减去主窗原点,width/height 与其它字段不变', () => {
    const layout = {
      grid,
      panels: {},
      popoutGroups: [
        { data: { id: '2' }, gridReferenceGroup: '1', position: { left: 1700, top: 300, width: 640, height: 480 }, url: URL_NOW },
        { data: { id: '3' }, position: { left: -500, top: 40, width: 500, height: 400 } },
      ],
    };
    const out = popoutsForRestore(layout, 200, 100, URL_NOW);
    expect(out.popoutGroups).toEqual([
      { data: { id: '2' }, gridReferenceGroup: '1', position: { left: 1500, top: 200, width: 640, height: 480 }, url: URL_NOW },
      { data: { id: '3' }, position: { left: -700, top: -60, width: 500, height: 400 }, url: URL_NOW },
    ]);
    // 输入不被原地修改(sanitize 结果可能还被别处引用)
    expect(layout.popoutGroups[0]!.position.left).toBe(1700);
  });

  it('dockview 恢复时加回主窗原点 → 等于保存时的屏幕坐标(多次重启不漂移)', () => {
    const saved = { left: 1700, top: 300, width: 640, height: 480 };
    const origin = { x: 200, y: 100 };
    let position = saved;
    for (let restart = 0; restart < 3; restart += 1) {
      const out = popoutsForRestore({ grid, panels: {}, popoutGroups: [{ data: {}, position }] }, origin.x, origin.y, URL_NOW);
      const rel = out.popoutGroups[0]!.position;
      // dockview addPopoutGroup:left = window.screenX + box.left
      position = { ...rel, left: origin.x + rel.left, top: origin.y + rel.top };
    }
    expect(position).toEqual(saved);
  });

  it('存盘的 url 来自另一个应用路径(移动 .app / App Translocation / dev 端口变化)→ 换成当前构建的 popout url', () => {
    const layout = {
      grid,
      panels: {},
      popoutGroups: [
        { data: { id: '2' }, position: { left: 10, top: 10, width: 640, height: 480 }, url: 'file:///Users/me/Downloads/Continuo.app/Contents/Resources/app.asar/out/renderer/index.html?popout=1' },
        { data: { id: '3' }, url: 'http://localhost:5173/?popout=1' },
        { data: { id: '4' } },
      ],
    };
    const out = popoutsForRestore(layout, 0, 0, URL_NOW);
    expect(out.popoutGroups.map((g) => g.url)).toEqual([URL_NOW, URL_NOW, URL_NOW]);
    expect(layout.popoutGroups[0]!.url).not.toBe(URL_NOW);
  });

  it('没有 popout → 原样返回同一对象;畸形组原样保留', () => {
    const noPopout = { grid, panels: {} };
    expect(popoutsForRestore(noPopout, 10, 10, URL_NOW)).toBe(noPopout);
    const malformed = { grid, panels: {}, popoutGroups: [null, 3] };
    expect(popoutsForRestore(malformed, 10, 10, URL_NOW)).toEqual(malformed);
  });
});
