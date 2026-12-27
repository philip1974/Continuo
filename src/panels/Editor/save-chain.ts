// race(R21):同一 tab 的保存串行链(按 tabId)。autosave(旧内容)在途时用户编辑 + 手动保存(新内容),若二者乱序完成,旧内容会
// 最后落盘覆盖新的。按 tabId 串行保证按发起顺序写盘,最后发起者最后落盘。普通保存(editor-file-actions saveFile)与另存为选原路径 /
// 已开着的文件(save-as.ts)共用。BDD: src/__tests__/editor-save-as/
export const saveChains = new Map<string, Promise<unknown>>();
