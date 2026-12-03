// 打开对话框(打开文件… / 打开文件夹…)的默认位置。renderer 按 VSCode abstractFileDialogService.defaultFilePath /
// defaultFolderPath 按窗口算好随请求传来(最近活动文件所在目录 / 工作区根 / 其上级目录;见 src/lib/dialog-default-path.ts);
// main 只认存在的绝对路径(VSCode dialogMainService.showOpenDialog 同样丢掉不存在的 defaultPath),否则用主目录(VSCode
// preferredHome)。刻意差异:VSCode 丢掉后交给系统默认位置;Electron 43 起未给 defaultPath 时固定从「下载」打开,这里给主目录。
// 纯工厂,不 import electron。
import fs from 'node:fs';
import path from 'node:path';

const pathExists = (p: string): Promise<boolean> => fs.promises.access(p).then(
  () => true,
  () => false,
);

export async function resolveOpenDialogDefaultPath(
  candidate: string | undefined,
  homeDir: string,
  exists: (p: string) => Promise<boolean> = pathExists,
): Promise<string> {
  if (candidate !== undefined && path.isAbsolute(candidate) && (await exists(candidate))) return candidate;
  return homeDir;
}
