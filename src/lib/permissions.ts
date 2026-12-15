/**
 * Org-level permission helpers (2026-12-15).
 *
 * Client-org roles, highest first:
 *   client_admin — the organisation's owner. One per org.
 *   sub_admin    — chosen by the Client Admin. Same powers as the Client Admin
 *                  (shareholder data, registers, events, voting control, team),
 *                  except it can't manage the Client Admin or other Sub Admins.
 *   admin, event_manager, viewer, judge, kyc_officer — unchanged.
 *
 * Use these helpers instead of `role === "client_admin"` so Sub Admin is
 * picked up everywhere the owner's powers apply.
 */

export const normaliseRoleToken = (role: unknown) =>
  String(role ?? "").trim().toLowerCase().replace(/[-\s]+/g, "_");

/** Client Admin or Sub Admin: the owner's powers. */
export const OWNER_LEVEL_ROLES: ReadonlySet<string> = new Set(["client_admin", "sub_admin"]);

export function isOwnerLevel(role: unknown): boolean {
  return OWNER_LEVEL_ROLES.has(normaliseRoleToken(role));
}

/** Only the Client Admin can appoint or remove Sub Admins. */
export function canManageSubAdmins(role: unknown): boolean {
  return normaliseRoleToken(role) === "client_admin";
}

/**
 * May `actorRole` revoke / reactivate a member whose role is `targetRole`?
 *  - Client Admin: anyone but themselves.
 *  - Sub Admin: anyone except the Client Admin, other Sub Admins, and themselves.
 *  - Everyone else: no one.
 */
export function canManageMember(actorRole: unknown, targetRole: unknown, isSelf: boolean): boolean {
  if (isSelf) return false;
  const actor = normaliseRoleToken(actorRole);
  const target = normaliseRoleToken(targetRole);
  if (target === "client_admin") return false;
  if (actor === "client_admin") return true;
  if (actor === "sub_admin") return target !== "sub_admin";
  return false;
}
