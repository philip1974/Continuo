import { createElement } from 'react';
import type { IDockviewPanelProps } from 'dockview-react';
import { Plugin } from '@/plugins/Plugin';
import { Output } from '@/panels/Output';

export default class OutputPlugin extends Plugin {
  onload(): void {
    this.registerPanel({
      type: 'output',
      title: 'Output',
      titleKey: 'panels.output.title',
      multiInstance: true,
      // 面板 api 只用于读可见性(隐藏期间换通道,见 Output)
      factory: (props) => createElement(Output, { panelApi: (props as Partial<IDockviewPanelProps> | undefined)?.api }),
    });
  }
}
