import type { AdminRole } from "./auth";

export type AdminAction =
  | "view"
  | "create"
  | "import"
  | "ai_generate"
  | "edit_own_draft"
  | "edit_any"
  | "publish"
  | "unpublish"
  | "archive"
  | "manage_admins"
  | "view_audit";

export interface PermissionContext {
  createdBy?: string | null;
  publishStatus?: string | null;
  adminUserId?: string;
}

export interface AdminPermissionsSummary {
  view: boolean;
  create: boolean;
  import: boolean;
  aiGenerate: boolean;
  editOwnDraft: boolean;
  editAny: boolean;
  publish: boolean;
  unpublish: boolean;
  archive: boolean;
  manageAdmins: boolean;
  viewAudit: boolean;
}

/**
 * Pure server-side permission evaluator.
 * - ADMIN_FULL: permitted for all actions.
 * - ADMIN_ADD_ONLY: permitted for view, create, import, ai_generate, and edit_own_draft
 *   ONLY when ctx.createdBy matches ctx.adminUserId and ctx.publishStatus === "DRAFT".
 */
export function can(
  role: AdminRole,
  action: AdminAction,
  ctx?: PermissionContext
): boolean {
  if (role === "ADMIN_FULL") {
    return true;
  }

  if (role !== "ADMIN_ADD_ONLY") {
    return false;
  }

  switch (action) {
    case "view":
    case "create":
    case "import":
    case "ai_generate":
      return true;
    case "edit_own_draft":
      return Boolean(
        ctx?.adminUserId &&
          ctx?.createdBy &&
          ctx.createdBy === ctx.adminUserId &&
          ctx?.publishStatus === "DRAFT"
      );
    case "edit_any":
    case "publish":
    case "unpublish":
    case "archive":
    case "manage_admins":
    case "view_audit":
      return false;
    default:
      return false;
  }
}

/**
 * UI convenience summary used only to hide/show controls in the Admin Shell.
 * IMPORTANT: UI checks are convenience only — every API route and service function
 * re-checks permissions on the server via requireAdminApi() and can().
 */
export function getPermissionsSummary(role: AdminRole): AdminPermissionsSummary {
  return {
    view: can(role, "view"),
    create: can(role, "create"),
    import: can(role, "import"),
    aiGenerate: can(role, "ai_generate"),
    editOwnDraft: role === "ADMIN_ADD_ONLY" || role === "ADMIN_FULL",
    editAny: can(role, "edit_any"),
    publish: can(role, "publish"),
    unpublish: can(role, "unpublish"),
    archive: can(role, "archive"),
    manageAdmins: can(role, "manage_admins"),
    viewAudit: can(role, "view_audit"),
  };
}
