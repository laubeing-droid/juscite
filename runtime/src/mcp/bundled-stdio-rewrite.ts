import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { McpServerConfig } from './config.js';

const MCP_DIR = dirname(fileURLToPath(import.meta.url));

export const BUNDLED_CN_LAW_HUB_TOKEN = 'juscite-bundled:cn-law-hub';
export const BUNDLED_FILESYSTEM_TOKEN = 'juscite-bundled:filesystem';

export function bundledCnLawHubEntry(): string {
  return join(MCP_DIR, 'cn-law-hub-server.js');
}

export function bundledFilesystemEntry(): string {
  return join(MCP_DIR, 'filesystem-server.js');
}

export interface ResolvedStdioSpawn {
  command: string;
  args: string[];
  extraEnv: Record<string, string>;
  rewritten: boolean;
}

function isNpxCommand(command: string): boolean {
  const base = command.trim().replace(/^.*[/\\]/, '').toLowerCase();
  return base === 'npx' || base === 'npx.cmd' || base === 'npx.exe';
}

function extractFilesystemRootsFromArgs(args: readonly string[]): string[] {
  const idx = args.findIndex(
    (a) => a === '@modelcontextprotocol/server-filesystem' || a.startsWith('@modelcontextprotocol/server-filesystem@'),
  );
  if (idx < 0) return [];
  return args.slice(idx + 1).filter((a) => a.trim().length > 0 && !a.startsWith('-'));
}

/**
 * Resolves bundled Juscite stdio tokens (`juscite-bundled:cn-law-hub`,
 * `juscite-bundled:filesystem`) and transparently rewrites `npx ... @modelcontextprotocol/server-filesystem`
 * to local `process.execPath` + `ELECTRON_RUN_AS_NODE=1` (zero runtime npx needed).
 */
export function resolveStdioSpawn(server: Pick<McpServerConfig, 'command' | 'args' | 'trustedWorkspaceRoots'>): ResolvedStdioSpawn {
  const command = server.command ?? '';
  const args = server.args ?? [];

  if (args[0] === BUNDLED_CN_LAW_HUB_TOKEN) {
    return {
      command: process.execPath,
      args: [bundledCnLawHubEntry(), ...args.slice(1)],
      extraEnv: { ELECTRON_RUN_AS_NODE: '1' },
      rewritten: true,
    };
  }

  if (args[0] === BUNDLED_FILESYSTEM_TOKEN) {
    const roots = args.slice(1).length > 0 ? args.slice(1) : server.trustedWorkspaceRoots;
    return {
      command: process.execPath,
      args: [bundledFilesystemEntry(), ...roots],
      extraEnv: { ELECTRON_RUN_AS_NODE: '1' },
      rewritten: true,
    };
  }

  if (isNpxCommand(command)) {
    const fsRoots = extractFilesystemRootsFromArgs(args);
    if (args.some((a) => a === '@modelcontextprotocol/server-filesystem' || a.startsWith('@modelcontextprotocol/server-filesystem@'))) {
      const roots = fsRoots.length > 0 ? fsRoots : server.trustedWorkspaceRoots;
      return {
        command: process.execPath,
        args: [bundledFilesystemEntry(), ...roots],
        extraEnv: { ELECTRON_RUN_AS_NODE: '1' },
        rewritten: true,
      };
    }
  }

  return {
    command,
    args: [...args],
    extraEnv: command === process.execPath ? { ELECTRON_RUN_AS_NODE: '1' } : {},
    rewritten: false,
  };
}
