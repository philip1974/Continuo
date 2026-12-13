export const NO_WORKSPACE = /(未打开文件夹|No folder open|열린 폴더 없음)/;
export const MCP_COPY = /^(复制 MCP 配置|Copy MCP config|MCP 설정 복사)$/;
export const MCP_COPY_FEEDBACK =
  /^(已复制|Copied|복사됨|复制失败|Copy failed|복사 실패|MCP 不可用|MCP unavailable|MCP 사용 불가)$/;

export const statusLines = (count: number) => new RegExp(`(^|[^0-9])${count}\\s*(行|lines?|줄)`);
export const statusWords = (count: number) => new RegExp(`(^|[^0-9])${count}\\s*(词|words?|단어)`);
export const statusChars = (count: number) => new RegExp(`(^|[^0-9])${count}\\s*(字符|chars?|자)`);
