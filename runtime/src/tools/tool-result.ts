/**
 * MCP executor result vocabulary shared by the tool implementations:
 *  - ToolError: a tool-level failure (named isError result, never a protocol
 *    error);
 *  - ToolResultIsError: a structured payload that must surface as MCP
 *    isError while remaining readable to the model (original execute
 *    `{output,isError}` contract).
 */
export class ToolError extends Error {}

export class ToolResultIsError {
  constructor(readonly output: unknown) {}
}
