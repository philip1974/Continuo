# statusbar-large-file-stats(大文件的状态栏统计 / 行尾不卡输入)

## 背景(第一百三十二轮 B 组)

状态栏的「行 · 词 · 字符」统计(`EditorStats`)与行尾项(`EditorEncodingItems`)对 `useDeferredValue` 后的全文做 O(N) 扫描:
延后的只是渲染优先级,扫描本身仍是主线程上的一整块同步计算。47 MB 文件每次按键到下一帧 261–276 ms,其中约 200 ms 在这里。
VSCode 状态栏不做全文统计(只有光标位置 / 选区统计),不存在这个开销。

## 行为

- 内容不超过 `LARGE_TEXT_SCAN_CHARS`(2 Mi 个 UTF-16 code unit,同步扫描约一帧以内):照旧同步统计(`computeTextStats` /
  `lineEndingOf`,经 `useDeferredValue`),显示与时机不变。
- 超过它(`src/shell/large-text-scan.ts`):
  - 渲染 / 按键路径上不扫描。内容变化后停顿 `LARGE_TEXT_SCAN_IDLE_MS`(300 ms)再在定时器里分片扫描(`startTextScan`,每片
    ≤ 8 ms,让出主线程),扫完更新统计与行尾;输入期间显示同一 tab 上一次的结果(落后于最后几键)。
  - 切到大文件 tab(或刚打开)立即开始扫描;扫完之前统计与行尾项不显示(不显示别的文件或过期的数)。
  - 统计与行尾项共用同一次扫描(按内容字符串身份);没人订阅即取消扫描。
- 分片扫描与一次扫完逐项相同(分片边界落在代理对 / `\r\n` 中间也一样);行尾按多数(同 `editor-crlf-line-endings`)。

## 刻意差异

- VSCode 没有全文统计;这里保留(既有功能),只对大文件改为输入停顿后更新。

## 测试

- `large-file-stats.spec.tsx`:打开大文件渲染时不整篇扫描,定时器里扫完后显示正确的行 / 字符数与按多数的行尾,统计与行尾共用一次
  扫描;输入时不扫描、显示上一次的统计,停顿后重新统计;小文件照旧同步。
- `src/__tests__/text-stats/text-stats.spec.ts`「startTextScan:分片扫描」:任意分片大小与 `computeTextStats` 逐项相同。
- 实测(e2e 帧间隔,47 MB 文件逐键输入):见第一百三十二轮 B 组修复提交说明。
