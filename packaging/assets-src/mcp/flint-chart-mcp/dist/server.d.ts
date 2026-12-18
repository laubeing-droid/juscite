import * as url from 'url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

/** The three backends this server can compile, validate, and render. */
declare const SUPPORTED_BACKENDS: readonly ["vegalite", "echarts", "chartjs"];
type SupportedBackend = (typeof SUPPORTED_BACKENDS)[number];

declare const VERSION: string;

declare const AGENT_SKILL_RESOURCE_URI = "flint://agent-skill";
declare const THEME_SKILL_RESOURCE_URI = "flint://theme-skill";
declare const INTERACTION_SKILL_RESOURCE_URI = "flint://interaction-skill";
declare const BOARD_SKILL_RESOURCE_URI = "flint://board-skill";
declare const APP_SKILL_RESOURCE_URI = "flint://app-skill";
/** URI linking show to its bundled UI resource, the card that draws a chart or a board. */
declare const VIEW_RESOURCE_URI = "ui://flint-chart/view.html";
declare const SKILL_ASSETS: {
    readonly chart: url.URL;
    readonly theme: url.URL;
    readonly interaction: url.URL;
    readonly board: url.URL;
    readonly app: url.URL;
};
type SkillName = keyof typeof SKILL_ASSETS;
/**
 * One section of a skill, from its `## ` or `### ` heading up to the next heading of the same or a
 * higher level. The heading matches exactly; else as the start of one heading only, so a shortened
 * name ("Link charts") finds it; else as the one heading that holds every word asked for.
 */
declare function skillSection(text: string, heading: string): string;
interface CreateServerOptions {
    /** Restrict which backends are exposed (default: all supported). */
    enabledBackends?: SupportedBackend[];
    /**
     * When true, reject local `data.url` file references and accept only inline
     * `data.values`. When unset the server trusts the host and reads any local
     * file the agent references.
     */
    disableFileReference?: boolean;
}
/** Resolve and validate the set of enabled backends. */
declare function resolveBackends(options?: CreateServerOptions): SupportedBackend[];
/**
 * Build the Flint MCP server with chart tools, the bundled authoring skill, and
 * catalog resources. Rendering is fully in-process; no data leaves the host.
 */
declare function createServer(options?: CreateServerOptions): McpServer;

export { AGENT_SKILL_RESOURCE_URI, APP_SKILL_RESOURCE_URI, BOARD_SKILL_RESOURCE_URI, type CreateServerOptions, INTERACTION_SKILL_RESOURCE_URI, type SkillName, THEME_SKILL_RESOURCE_URI, VERSION, VIEW_RESOURCE_URI, createServer, resolveBackends, skillSection };
