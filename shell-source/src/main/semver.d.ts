declare module 'semver' {
  const semver: {
    valid(version: string): string | null;
    compare(a: string, b: string): number;
  };
  export default semver;
}
