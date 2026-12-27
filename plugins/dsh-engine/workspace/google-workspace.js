/**
 * Google Drive / Workspace (Gmail & Calendar) native integration module.
 *
 * Provenance / License:
 *   Adapted from mike (MIT License):
 *     backend/src/lib/integrations/googleWorkspaceAuth.ts
 *     backend/src/lib/integrations/googleWorkspace.ts
 *     backend/src/lib/integrations/googleWorkspaceApi.ts
 *     backend/src/lib/integrations/googleDrive.ts
 *     backend/src/lib/integrations/googleDriveWrites.ts
 *     backend/src/modules/user/user.routes.ts:848-1115 (source reference)
 *   Adaptations:
 *     - Storage moved to cloud-drives.sqlite (shared workspace DB).
 *     - Token/field encryption key managed strictly via ctx.keychain (AES-256-GCM).
 *     - Anonymous GET /oauth2/callback only captures one-time pending code bound
 *       to stateHash; token exchange requires authenticated finishOAuth.
 *     - Model exposure is a single multi-action tool `google_workspace` per
 *       review decision 2026-12-14; writes require explicit approval ID bound
 *       to grant_id, account_email, and etag/version.
 *     - Write timeouts/network failures after request departure return
 *       `uncertain` with NO automatic retry.
 */
import { DEFAULT_TIMEOUT_MS } from './lib/shared.js'
import { createCloudRouteRegistrar } from './infra/cloud/route-helpers.js'
import {
  DEFAULT_ENDPOINTS, GOOGLE_PROVIDERS, DRIVE_WRITE_TOOLS, WORKSPACE_TOOLS,
  GoogleWorkspaceError, GoogleWriteUncertainError,
  isWorkspaceProviderAvailable, googleWorkspaceEnv, requestedScopes, encryptFields, decryptFields,
  workspaceRequest, workspaceToolList, parseDriveWrite, isSupportedReplaceMime,
  openGoogleDb, workspaceConnectorStatus, buildGoogleWorkspaceTools, startOAuth, publicHandler,
  finishOAuth, disconnectGrant, withdrawPrincipal, updateToolSettings, refreshGrant,
} from './infra/cloud/google-oauth.js'
import {
  prepareDriveWrite, executeDriveWrite, importFromPicker,
  planGoogleWorkspaceCall, executeGoogleWorkspaceToolCall, executeApprovedGoogleWorkspaceCall,
} from './infra/cloud/google-ops.js'

export {
  GOOGLE_PROVIDERS, DRIVE_WRITE_TOOLS, WORKSPACE_TOOLS,
  GoogleWorkspaceError, GoogleWriteUncertainError,
  isWorkspaceProviderAvailable, googleWorkspaceEnv, requestedScopes, encryptFields, decryptFields,
  workspaceRequest, workspaceToolList, parseDriveWrite, isSupportedReplaceMime,
}

export function createGoogleWorkspaceService({
  dataDir, keychain, assertOutbound, fetchFn = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS,
  endpoints: customEndpoints = {}, oauthConfig = null, registerMaterial = null, readXlsxAllSheets = null, now = () => Date.now(),
}) {
  const db = openGoogleDb(dataDir)
  const st = {
    db, keychain, assertOutbound, fetchFn, timeoutMs, oauthConfig, registerMaterial, readXlsxAllSheets, now,
    ep: { ...DEFAULT_ENDPOINTS, ...customEndpoints },
    reqOpts: { fetchFn, assertOutbound, timeoutMs },
  }
  return {
    db,
    workspaceRequest: (url, init) => workspaceRequest(url, init, st.reqOpts),
    workspaceConnectorStatus: opts => workspaceConnectorStatus(st, opts),
    buildGoogleWorkspaceTools: opts => buildGoogleWorkspaceTools(st, opts),
    startOAuth: opts => startOAuth(st, opts),
    publicHandler: req => publicHandler(st, req),
    finishOAuth: opts => finishOAuth(st, opts),
    disconnect: opts => disconnectGrant(st, opts),
    withdrawPrincipal: id => withdrawPrincipal(st, id),
    updateToolSettings: opts => updateToolSettings(st, opts),
    refreshGrant: opts => refreshGrant(st, opts),
    prepareDriveWrite: (name, args, token) => prepareDriveWrite(st, name, args, token),
    executeDriveWrite: (action, token) => executeDriveWrite(st, action, token),
    importFromPicker: opts => importFromPicker(st, opts),
    planGoogleWorkspaceCall: opts => planGoogleWorkspaceCall(st, opts),
    executeGoogleWorkspaceToolCall: opts => executeGoogleWorkspaceToolCall(st, opts),
    executeApprovedGoogleWorkspaceCall: opts => executeApprovedGoogleWorkspaceCall(st, opts),
    close() { db.close() },
  }
}

export function mountGoogleRoutes(ctx, { service, authorize, defineTool }) {
  const route = createCloudRouteRegistrar(ctx, '/api/juscite-workspace/google', authorize, error => ({
    status: error.googleError || error.integrationError ? error.status : 503,
    body: {
      ok: false,
      error: error.googleError ? error.code : error.integrationError ? error.message : 'google_workspace_unavailable',
      ...(error.uncertain ? { uncertain: true, retryable: false } : {}),
    },
  }))
  route('status', ['GET'], (q, a) => service.workspaceConnectorStatus({ principalId: a.principalId, scope: a.scope, provider: q.provider || 'google-drive' }))
  route('tools', ['GET'], (_q, a) => service.buildGoogleWorkspaceTools({ principalId: a.principalId, scope: a.scope }))
  route('oauth/start', ['POST'], (input, a) => service.startOAuth({ ...input, principalId: a.principalId, scope: a.scope }))
  route('oauth/finish', ['POST'], (input, a) => service.finishOAuth({ ...input, principalId: a.principalId, scope: a.scope }))
  route('oauth/disconnect', ['POST'], (input, a) => service.disconnect({ ...input, principalId: a.principalId, scope: a.scope }))
  route('tools/settings', ['POST'], (input, a) => service.updateToolSettings({ ...input, principalId: a.principalId, scope: a.scope }))
  route('picker/import', ['POST'], (input, a) => service.importFromPicker({ ...input, principalId: a.principalId, scope: a.scope }))
  route('call', ['POST'], (input, a) => service.planGoogleWorkspaceCall({ ...input, principalId: a.principalId, scope: a.scope }))
  route('execute', ['POST'], (input, a) => service.executeGoogleWorkspaceToolCall({ ...input, principalId: a.principalId, scope: a.scope }))
  route('execute-approved', ['POST'], (input, a) => service.executeApprovedGoogleWorkspaceCall({ ...input, principalId: a.principalId, scope: a.scope }))

  // Single multi-action model tool per review decision 2026-12-14.
  if (defineTool && ctx.tools?.register) {
    ctx.effect(() => ctx.tools.register(defineTool({
      name: 'google_workspace',
      policy: 'on-request',
      description: 'Single multi-action Google Drive/Gmail/Calendar connector tool. Writes require an explicit approved approvalId; OAuth tokens are never returned.',
      parameters: {
        action: { type: 'string', required: true, description: 'Workspace tool action name (e.g. gmail_read_thread, google_drive_read_file, google_drive_replace_file_content).' },
        args: { type: 'object', additionalProperties: true, description: 'Action arguments.' },
        approvalId: { type: 'string', description: 'Required explicit approval ID for write actions.' },
      },
      async execute(input) {
        if (input.approvalId) return await service.executeApprovedGoogleWorkspaceCall({ approvalId: input.approvalId })
        return await service.executeGoogleWorkspaceToolCall({ toolName: input.action, args: input.args || {} })
      },
    })))
  }
}
