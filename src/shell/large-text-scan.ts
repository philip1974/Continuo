// 状态栏的行 / 词 / 字符统计与行尾项对大文件不在按键路径上整篇扫描(第一百三十二轮 B 组:47 MB 文件每键约 200 ms 耗在这里)。
// VSCode 状态栏不做全文统计(只有光标位置 / 选区);这里保留统计,但超过 LARGE_TEXT_SCAN_CHARS 的内容改为:输入停顿
// LARGE_TEXT_SCAN_IDLE_MS 后在空闲时分片扫描(每片 ≤ SLICE_MS,让出主线程),扫完再更新;期间显示上一次的结果(同一 tab)。
// 小文件不经这里(StatusBar 仍按 useDeferredValue 同步算,显示不变)。BDD: src/__tests__/statusbar-large-file-stats/
import { useEffect, useRef, useState } from 'react';
import { startTextScan, type TextScan, type TextScanResult } from '@/lib/text-stats';

/** 超过这么多 UTF-16 code unit 的内容按大文件处理(同步整篇扫描约 8–10 ms,已接近一帧)。 */
export const LARGE_TEXT_SCAN_CHARS = 2 * 1024 * 1024;
/** 输入停顿多久后重新统计。 */
export const LARGE_TEXT_SCAN_IDLE_MS = 300;
/** 每片最长占用主线程的时间;每扫 SLICE_UNITS 个 code unit 看一次表。 */
const SLICE_MS = 8;
const SLICE_UNITS = 256 * 1024;

export function isLargeText(content: string | undefined): content is string {
  return content !== undefined && content.length > LARGE_TEXT_SCAN_CHARS;
}

interface Job {
  readonly content: string;
  readonly scan: TextScan;
  result: TextScanResult | null;
  readonly listeners: Set<(r: TextScanResult) => void>;
  timer: ReturnType<typeof setTimeout> | null;
}

// 状态栏的统计与行尾项扫的是同一份内容:共用一个扫描(按字符串身份),没人订阅即取消、释放内容引用。
let job: Job | null = null;

function runSlice(j: Job): void {
  j.timer = null;
  if (job !== j) return;
  const start = performance.now();
  let r: TextScanResult | null = null;
  do r = j.scan.step(SLICE_UNITS);
  while (r === null && performance.now() - start < SLICE_MS);
  if (r === null) {
    j.timer = setTimeout(() => runSlice(j), 0);
    return;
  }
  j.result = r;
  for (const l of [...j.listeners]) l(r);
}

/** 订阅 content 的统计结果(已扫完 → 立即回调);返回取消订阅。 */
function subscribe(content: string, onResult: (r: TextScanResult) => void): () => void {
  if (job?.content !== content) {
    if (job?.timer != null) clearTimeout(job.timer);
    const j: Job = { content, scan: startTextScan(content), result: null, listeners: new Set(), timer: null };
    j.timer = setTimeout(() => runSlice(j), 0);
    job = j;
  }
  const j = job;
  j.listeners.add(onResult);
  if (j.result) onResult(j.result);
  return () => {
    j.listeners.delete(onResult);
    if (j.listeners.size > 0 || job !== j) return;
    if (j.timer !== null) clearTimeout(j.timer);
    job = null;
  };
}

/**
 * 大文件(isLargeText)的统计与行尾:内容变化后停顿 LARGE_TEXT_SCAN_IDLE_MS 再分片扫描(换了 tab 立即开始);扫完之前返回同一 tab 上一次的
 * 结果,该 tab 还没有结果 → null。content 不是大文件 → null(调用方走同步路径)。
 */
export function useLargeTextScan(tabId: string | null, content: string | undefined): TextScanResult | null {
  const [shown, setShown] = useState<{ readonly tabId: string; readonly result: TextScanResult } | null>(null);
  const shownTabRef = useRef<string | null>(null);
  const large = isLargeText(content);
  useEffect(() => {
    if (!isLargeText(content) || tabId === null) return;
    let unsubscribe: (() => void) | null = null;
    const timer = setTimeout(
      () => {
        unsubscribe = subscribe(content, (result) => {
          shownTabRef.current = tabId;
          setShown({ tabId, result });
        });
      },
      shownTabRef.current === tabId ? LARGE_TEXT_SCAN_IDLE_MS : 0,
    );
    return () => {
      clearTimeout(timer);
      unsubscribe?.();
    };
  }, [tabId, content]);
  return large && shown !== null && shown.tabId === tabId ? shown.result : null;
}
