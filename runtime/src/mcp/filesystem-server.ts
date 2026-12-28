#!/usr/bin/env node
/**
 * S2-C8: Clean-room local Filesystem MCP server built on the official
 * @modelcontextprotocol/sdk (stdio transport, offline-capable, zero npx).
 *
 * Security invariants:
 *  - Every path is canonicalized with realpath/parent-realpath and strictly
 *    contained inside explicitly allowed workspace roots (blocks `..`, sibling
 *    prefix tricks, and symlink escapes).
 *  - Read-only tools carry readOnlyHint:true, openWorldHint:false, destructiveHint:false (-> auto).
 *  - Mutating tools carry readOnlyHint:false, openWorldHint:false, destructiveHint:true (-> on-request).
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const READ_ONLY = { readOnlyHint: true, openWorldHint: false, destructiveHint: false } as const;
const MUTATING = { readOnlyHint: false, openWorldHint: false, destructiveHint: true } as const;

function isInsideRoot(candidate: string, root: string): boolean {
  const normCand = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
  const normRoot = process.platform === 'win32' ? root.toLowerCase() : root;
  if (normCand === normRoot) return true;
  const prefix = normRoot.endsWith(sep) ? normRoot : `${normRoot}${sep}`;
  return normCand.startsWith(prefix);
}

async function canonicalizeRoots(rawRoots: readonly string[]): Promise<string[]> {
  const roots: string[] = [];
  for (const r of rawRoots) {
    const trimmed = r.trim();
    if (!trimmed) continue;
    try {
      roots.push(await realpath(resolve(trimmed)));
    } catch {
      roots.push(resolve(trimmed));
    }
  }
  return roots;
}

async function resolveSafePath(target: string, roots: readonly string[], allowMissingLeaf = false): Promise<string> {
  if (roots.length === 0) throw new Error('access_denied: no allowed workspace roots configured');
  const candidate = isAbsolute(target) ? resolve(target) : resolve(roots[0]!, target);
  let canonical: string;
  try {
    canonical = await realpath(candidate);
  } catch (err: any) {
    if (!allowMissingLeaf || err?.code !== 'ENOENT') throw err;
    const parentReal = await realpath(dirname(candidate));
    canonical = join(parentReal, candidate.slice(dirname(candidate).length).replace(/^[/\\]+/, ''));
  }
  if (!roots.some((root) => isInsideRoot(canonical, root))) {
    throw new Error(`access_denied: path escapes allowed roots: ${target}`);
  }
  return canonical;
}

function textResult(payload: unknown): { content: { type: 'text'; text: string }[] } {
  return { content: [{ type: 'text', text: typeof payload === 'string' ? payload : JSON.stringify(payload) }] };
}

async function walkTree(dir: string, depth: number, maxDepth: number): Promise<unknown[]> {
  if (depth > maxDepth) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const out: unknown[] = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push({ name: entry.name, type: 'directory', children: await walkTree(full, depth + 1, maxDepth) });
    } else {
      out.push({ name: entry.name, type: 'file' });
    }
  }
  return out;
}

async function searchMatches(dir: string, pattern: string, roots: readonly string[], acc: string[], limit = 100): Promise<void> {
  if (acc.length >= limit) return;
  const entries = await readdir(dir, { withFileTypes: true });
  const needle = pattern.toLowerCase();
  for (const entry of entries) {
    if (acc.length >= limit || entry.isSymbolicLink()) continue;
    const full = join(dir, entry.name);
    if (!roots.some((r) => isInsideRoot(full, r))) continue;
    if (entry.name.toLowerCase().includes(needle)) acc.push(relative(roots[0]!, full) || entry.name);
    if (entry.isDirectory()) await searchMatches(full, pattern, roots, acc, limit);
  }
}

function registerReadTools(server: McpServer, roots: readonly string[]): void {
  server.registerTool('read_file', {
    description: 'Read UTF-8 file contents within allowed workspace roots',
    inputSchema: { path: z.string().min(1) },
    annotations: READ_ONLY,
  }, async ({ path }) => textResult(await readFile(await resolveSafePath(path, roots), 'utf8')));

  server.registerTool('list_directory', {
    description: 'List entries in a directory within allowed workspace roots',
    inputSchema: { path: z.string().min(1) },
    annotations: READ_ONLY,
  }, async ({ path }) => {
    const entries = await readdir(await resolveSafePath(path, roots), { withFileTypes: true });
    return textResult(entries.map((e) => ({ name: e.name, type: e.isDirectory() ? 'directory' : 'file' })));
  });

  server.registerTool('search_files', {
    description: 'Search files by substring within allowed workspace roots',
    inputSchema: { path: z.string().min(1), pattern: z.string().min(1) },
    annotations: READ_ONLY,
  }, async ({ path, pattern }) => {
    const matches: string[] = [];
    await searchMatches(await resolveSafePath(path, roots), pattern, roots, matches);
    return textResult({ matches });
  });

  server.registerTool('get_file_info', {
    description: 'Get metadata for a file or directory within allowed workspace roots',
    inputSchema: { path: z.string().min(1) },
    annotations: READ_ONLY,
  }, async ({ path }) => {
    const info = await stat(await resolveSafePath(path, roots));
    return textResult({ size: info.size, isFile: info.isFile(), isDirectory: info.isDirectory(), mtimeMs: info.mtimeMs });
  });

  server.registerTool('directory_tree', {
    description: 'Return recursive JSON directory tree within allowed workspace roots',
    inputSchema: { path: z.string().min(1), maxDepth: z.number().int().min(1).max(8).optional() },
    annotations: READ_ONLY,
  }, async ({ path, maxDepth = 4 }) => textResult(await walkTree(await resolveSafePath(path, roots), 1, maxDepth)));
}

function registerWriteTools(server: McpServer, roots: readonly string[]): void {
  server.registerTool('write_file', {
    description: 'Create or overwrite a UTF-8 file within allowed workspace roots',
    inputSchema: { path: z.string().min(1), content: z.string() },
    annotations: MUTATING,
  }, async ({ path, content }) => {
    const safe = await resolveSafePath(path, roots, true);
    await writeFile(safe, content, 'utf8');
    return textResult({ written: true, path: safe });
  });

  server.registerTool('edit_file', {
    description: 'Replace an exact substring in a UTF-8 file within allowed workspace roots',
    inputSchema: { path: z.string().min(1), oldText: z.string().min(1), newText: z.string() },
    annotations: MUTATING,
  }, async ({ path, oldText, newText }) => {
    const safe = await resolveSafePath(path, roots);
    const current = await readFile(safe, 'utf8');
    if (!current.includes(oldText)) throw new Error('edit_target_not_found');
    await writeFile(safe, current.replace(oldText, newText), 'utf8');
    return textResult({ edited: true });
  });

  server.registerTool('create_directory', {
    description: 'Create a directory within allowed workspace roots',
    inputSchema: { path: z.string().min(1) },
    annotations: MUTATING,
  }, async ({ path }) => {
    const safe = await resolveSafePath(path, roots, true);
    await mkdir(safe, { recursive: true });
    return textResult({ created: true, path: safe });
  });

  server.registerTool('move_file', {
    description: 'Move or rename a file within allowed workspace roots',
    inputSchema: { source: z.string().min(1), destination: z.string().min(1) },
    annotations: MUTATING,
  }, async ({ source, destination }) => {
    await rename(await resolveSafePath(source, roots), await resolveSafePath(destination, roots, true));
    return textResult({ moved: true });
  });
}

export async function createFilesystemMcpServer(rawRoots: readonly string[]): Promise<McpServer> {
  const roots = await canonicalizeRoots(rawRoots);
  const server = new McpServer({ name: 'juscite-filesystem', version: '1.0.0' });
  registerReadTools(server, roots);
  registerWriteTools(server, roots);
  return server;
}

const isEntrypoint = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isEntrypoint) {
  const roots = process.argv.slice(2);
  const server = await createFilesystemMcpServer(roots);
  await server.connect(new StdioServerTransport());
}
