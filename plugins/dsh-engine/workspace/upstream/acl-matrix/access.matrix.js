/**
 * Source: DocClauseOS (AGPL-3.0)
 * Commit: fdb81bc0e66b3a8cfbe4437eab07287b769def8a
 * Original path: backend/src/modules/access/access.matrix.ts
 * License: AGPL-3.0 — see LICENSE.txt in this directory. Do NOT relabel as MIT.
 * Modifications (mechanical TS->JS adaptation only):
 *   1. Removed TypeScript type annotations and type-only import from ./access.types.js; added JSDoc.
 *   2. Kept every role set, action set, lifecycle lock set, condition, and export name verbatim.
 */

const writeRoles = new Set(["owner", "admin", "editor"]);
const manageRoles = new Set(["owner", "admin"]);

const documentReadActions = new Set([
  "list_documents",
  "read_document",
  "find_in_document",
  "get_document_version",
  "extract_placeholders",
  "compare_documents",
  "extract_clauses",
  "get_approval_status",
  "send_mention_email",
]);

const documentEditorActions = new Set([
  ...documentReadActions,
  "generate_docx",
  "edit_document",
  "suggest_edit",
  "revert_to_version",
  "set_placeholder_value",
  "fill_placeholders",
  "add_comment",
  "resolve_comment",
  "create_approval_request",
  "export_document",
  "set_cell_value",
  "send_review",
  "send_approval",
]);

const documentReviewerActions = new Set([
  ...documentReadActions,
  "add_comment",
  "resolve_comment",
  "acl_ref_risk_scan",
  "acl_ref_missing_clauses",
  "acl_ref_benchmark",
  "acl_ref_jurisdiction_check",
  "acl_ref_obligation_map",
]);

const documentApproverActions = new Set([
  ...documentReviewerActions,
  "approve_document",
  "reject_document",
  "finalize_document",
  "export_document",
  "request_clarification",
]);

const documentOwnerActions = new Set([
  ...documentEditorActions,
  ...documentReviewerActions,
  ...documentApproverActions,
  "update_document",
  "get_audit_trail",
  "assign_document_role",
  "delete_document",
  "list_change_requests",
  "review_change_request",
]);

const strictDocumentOwnerActions = new Set([
  "update_document",
  "list_change_requests",
  "review_change_request",
]);

const finalizedLocks = new Set([
  "update_document",
  "generate_docx",
  "edit_document",
  "suggest_edit",
  "revert_to_version",
  "set_placeholder_value",
  "fill_placeholders",
  "create_approval_request",
  "approve_document",
  "reject_document",
  "finalize_document",
  "set_cell_value",
  "assign_document_role",
  "delete_document",
  "send_review",
  "send_approval",
  "request_clarification",
]);

const pendingApprovalLocks = new Set([
  "generate_docx",
  "edit_document",
  "suggest_edit",
  "revert_to_version",
  "set_placeholder_value",
  "fill_placeholders",
  "create_approval_request",
  "set_cell_value",
  "send_review",
  "send_approval",
]);

function documentRoleActions(role) {
  if (role === "DRAFTER") return documentEditorActions;
  if (role === "REVIEWER") return documentReviewerActions;
  if (role === "APPROVER") return documentApproverActions;
  return new Set();
}

function documentAllows(grant, action) {
  if (grant.documentLifecycle === "FINALIZED" && finalizedLocks.has(action)) return false;
  if (grant.documentLifecycle === "PENDING_APPROVAL" && pendingApprovalLocks.has(action)) {
    return false;
  }
  if (strictDocumentOwnerActions.has(action)) return grant.role === "owner";
  if (manageRoles.has(grant.role)) return documentOwnerActions.has(action);
  if (grant.source !== "member") {
    if (grant.role === "editor") return documentEditorActions.has(action);
    if (grant.role === "viewer") {
      return (
        documentReadActions.has(action) || action === "export_document" || action === "add_comment"
      );
    }
  }
  if (grant.documentRole) return documentRoleActions(grant.documentRole).has(action);
  if (grant.role === "editor") return documentEditorActions.has(action);
  return (
    documentReadActions.has(action) || action === "export_document" || action === "add_comment"
  );
}

/**
 * Check whether an access grant allows the requested document action.
 * @param {{ role: string, source?: string, documentRole?: string | null, documentLifecycle?: string | null }} grant
 * @param {string} action
 * @returns {boolean}
 */
export function documentAccessAllows(grant, action) {
  return documentAllows(grant, action);
}

/**
 * Return the human-readable minimum role required for a document action.
 * @param {string} action
 * @returns {string}
 */
export function documentRequiredRole(action) {
  if (strictDocumentOwnerActions.has(action)) return "Owner";
  if (
    documentOwnerActions.has(action) &&
    !documentEditorActions.has(action) &&
    !documentReviewerActions.has(action) &&
    !documentApproverActions.has(action)
  ) {
    return "Owner/Admin";
  }
  if (
    documentApproverActions.has(action) &&
    !documentEditorActions.has(action) &&
    !documentReviewerActions.has(action)
  ) {
    return "Approver";
  }
  if (documentReviewerActions.has(action) && !documentEditorActions.has(action)) {
    return "Reviewer or Approver";
  }
  if (documentEditorActions.has(action)) return "Drafter";
  return "Authorized";
}

/**
 * Evaluate resource access across project, workspace, document, review, chat, workflow, template, and invitation kinds.
 * @param {{ role: string, source?: string, documentRole?: string | null, documentLifecycle?: string | null }} grant
 * @param {{ resource: { kind: string }, action: string }} request
 * @returns {boolean}
 */
export function accessAllows(grant, request) {
  switch (request.resource.kind) {
    case "project":
      if (request.action === "read") return true;
      if (request.action === "write") return writeRoles.has(grant.role);
      return manageRoles.has(grant.role);
    case "workspace":
      if (request.action === "read") return true;
      if (request.action === "write") return writeRoles.has(grant.role);
      if (request.action === "manage") return manageRoles.has(grant.role);
      return grant.role === "owner";
    case "document":
      return documentAllows(grant, request.action);
    case "tabular-review":
      if (request.action === "read" || request.action === "use-chat") return true;
      if (
        request.action === "edit-review" ||
        request.action === "edit-cells" ||
        request.action === "generate" ||
        request.action === "regenerate"
      ) {
        return writeRoles.has(grant.role);
      }
      return manageRoles.has(grant.role);
    case "compliance-review":
      if (request.action === "read") return true;
      return documentAllows(grant, "edit_document");
    case "chat":
      if (request.action === "read") return true;
      return grant.role === "owner";
    case "workflow":
      if (request.action === "read") return true;
      if (grant.source === "system") return false;
      if (request.action === "edit") return writeRoles.has(grant.role);
      return grant.role === "owner";
    case "template":
      if (request.action === "read" || request.action === "clone") return true;
      return grant.source !== "system" && grant.role === "owner";
    case "invitation":
      return grant.source === "invitation";
  }
}

/**
 * Return the denial reason ("not-found" for strict owner-only update_document to prevent enumeration, else "forbidden").
 * @param {{ role: string }} grant
 * @param {{ resource: { kind: string }, action: string }} request
 * @returns {"not-found" | "forbidden"}
 */
export function accessDenialReason(grant, request) {
  if (
    request.resource.kind === "document" &&
    request.action === "update_document" &&
    grant.role !== "owner"
  ) {
    return "not-found";
  }
  return "forbidden";
}

export {
  writeRoles,
  manageRoles,
  documentReadActions,
  documentEditorActions,
  documentReviewerActions,
  documentApproverActions,
  documentOwnerActions,
  strictDocumentOwnerActions,
  finalizedLocks,
  pendingApprovalLocks,
};
