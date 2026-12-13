// 配置显示语言(VSCode workbench.action.configureLocale)的 Quick Pick 状态:共享 picker 切片。BDD: src/__tests__/configure-locale/

import { create } from 'zustand';
import { createPickerSlice, type PickerSlice } from '../picker/picker-slice';

export const useLocalePickerStore = create<PickerSlice>((set) => createPickerSlice(set));
