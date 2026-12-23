export function resolveSupportedScope(inputScope) {
    if (inputScope === 'current_case') {
        return inputScope;
    }
    throw new Error(`当前仅支持 scope=current_case，收到：${inputScope}`);
}
export function resolveDegradedPaths(results) {
    const degradedPaths = [];
    if (!results.vectorSucceeded) {
        degradedPaths.push('vector');
    }
    if (!results.textSucceeded) {
        degradedPaths.push('text');
    }
    // Story 4.3：sparse 通路降级支持
    if (results.sparseSucceeded === false) {
        degradedPaths.push('sparse_vector');
    }
    return degradedPaths;
}
