// Minimal Node typings for tests: the project has no @types/node, and the
// structural CSS tests read styles.css from disk with node:fs (vitest runs
// with css:false, so a ?raw import of a .css file resolves to an empty
// string and cannot be used here).
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string
}
declare module 'node:path' {
  export function join(...paths: string[]): string
}
declare const process: { cwd(): string }
