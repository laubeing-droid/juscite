// 最小 semver 类型面（批5-01）：本仓只消费 satisfies/valid（DSH 生态
// plugin-compatibility 件同面）；@types/semver 未入 devDeps，零新 dev 依赖。
declare module 'semver' {
  export function satisfies(version: string, range: string, options?: { includePrerelease?: boolean }): boolean;
  export function valid(version: string): string | null;
}
