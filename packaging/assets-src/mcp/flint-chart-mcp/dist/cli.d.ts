interface CompileIo {
    readStdin(): string;
    stdout(data: string | Buffer): void;
    stderr(line: string): void;
}
declare function runCompile(argv: string[], io?: CompileIo): Promise<number>;

export { type CompileIo, runCompile };
