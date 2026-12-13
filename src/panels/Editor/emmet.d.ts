// emmet 2.x 的类型(dist/index.d.ts)在 package.json 的 exports 下解析不到(exports 只列 import / require,没有 types):
// 这里按其 d.ts 声明用到的子集。BDD: src/__tests__/editor-emmet/
declare module 'emmet' {
  export type SyntaxType = 'markup' | 'stylesheet';

  export interface UserConfig {
    type?: SyntaxType;
    syntax?: string;
    maxRepeat?: number;
    options?: Record<string, unknown>;
  }

  export interface Config {
    readonly snippets: Record<string, string>;
  }

  export interface ExtractOptions {
    lookAhead: boolean;
    type: SyntaxType;
    prefix: string;
  }

  export interface ExtractedAbbreviation {
    abbreviation: string;
    location: number;
    start: number;
    end: number;
  }

  export default function expandAbbreviation(abbr: string, config?: UserConfig): string;
  export function extract(line: string, pos?: number, options?: Partial<ExtractOptions>): ExtractedAbbreviation | undefined;
  export function resolveConfig(config?: UserConfig): Config;
}
