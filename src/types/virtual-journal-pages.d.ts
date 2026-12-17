declare module 'virtual:journal-pages' {
  export const AVAILABLE_JOURNAL_PNGS: string[];
}

// Minimal Node declarations so vite.config.ts type-checks cleanly without @types/node.
declare const __dirname: string;

declare module 'node:fs' {
  export interface Dirent {
    name: string;
    isFile(): boolean;
  }
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[];
}

declare module 'node:path' {
  export function resolve(...paths: string[]): string;
  export function dirname(p: string): string;
  export function basename(p: string): string;
}
