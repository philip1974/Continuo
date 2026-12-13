// jsdom 下模拟一个已登记的 dockview popout 子窗(trackPopoutDocuments 据组的 location 登记子窗文档),
// 供「任一应用窗口获焦」(onAnyAppWindowFocus)类行为的测试:focus() 只在子窗上派发 focus,主窗收不到。
import type { DockviewApi } from 'dockview-react';
import { trackPopoutDocuments } from '../../shell/dock/popout-documents';
import { makeChildDocument } from './child-document';

export interface PopoutWindow {
  readonly win: Window;
  /** 子窗获焦(从别的应用直接切回子窗)。 */
  readonly focus: () => void;
  /** 子窗关闭:停止登记(之后的 focus 不再被监听)。 */
  readonly close: () => void;
  readonly dispose: () => void;
}

export function openPopoutWindow(): PopoutWindow {
  const child = makeChildDocument();
  const group = {
    api: { location: { type: 'popout', getWindow: () => child.win }, onDidLocationChange: () => ({ dispose: () => {} }) },
  };
  const noop = () => ({ dispose: () => {} });
  const tracking = trackPopoutDocuments({ groups: [group], onDidAddGroup: noop, onDidRemoveGroup: noop } as unknown as DockviewApi);
  return {
    win: child.win,
    focus: () => {
      child.win.dispatchEvent(new (child.win as Window & typeof globalThis).Event('focus'));
    },
    close: () => tracking.dispose(),
    dispose: () => {
      tracking.dispose();
      child.dispose();
    },
  };
}
