"use client";
import { useState } from "react";
import { UserAvatar } from "@/components/custom/user-avatar";
import {
  useOrganisationTeam,
  useInviteTeamMember,
  useRevokeTeamMember,
  useReactivateTeamMember,
  useChangeTeamMemberRole,
  type TeamMember,
  type TeamMemberRole,
} from "@/api/client-organisation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Loader } from "@/components/ui/Loader";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { UserPlus, Users2, RotateCcw, ShieldOff } from "lucide-react";
import { formatDate, resolveRole } from "@/lib/utils";
import { isOwnerLevel, canManageSubAdmins, canManageMember } from "@/lib/permissions";
import { popup } from "@/lib/popup-store";
import { useGetMe } from "@/api/auth/hooks";

// ─── Style maps ──────────────────────────────────────────────────────────────

const ROLE_STYLE: Record<string, { bg: string; color: string; label: string; desc: string }> = {
  SUB_ADMIN:     { bg: "#dcfce7", color: "#15803d", label: "Sub Admin",     desc: "Everything the Client Admin can do, including shareholder data and the team, except managing Sub Admins." },
  ADMIN:         { bg: "#e0e7ff", color: "#4338ca", label: "Admin",         desc: "Full event access. Shareholder data is read-only and they can't manage the team." },
  EVENT_MANAGER: { bg: "#dbeafe", color: "#1d4ed8", label: "Event Manager", desc: "Create and run events, the live room and check-in." },
  VIEWER:        { bg: "#f3f4f6", color: "#6b7280", label: "Viewer",        desc: "Read-only access." },
  JUDGE:         { bg: "#faf5ff", color: "#7c22c9", label: "Judge",         desc: "Scores innovation challenge entries only." },
};
const CHANGEABLE_ROLES: TeamMemberRole[] = ["SUB_ADMIN", "ADMIN", "EVENT_MANAGER", "VIEWER"];

const STATUS_STYLE: Record<string, { bg: string; color: string; label: string }> = {
  ACTIVE:  { bg: "#dcfce7", color: "#16a34a", label: "Active" },
  INVITED: { bg: "#fef9c3", color: "#b45309", label: "Invited" },
  REVOKED: { bg: "#fee2e2", color: "#dc2626", label: "Revoked" },
};

function RoleBadge({ role }: { role: string }) {
  const s = ROLE_STYLE[role] ?? { bg: "#f3f4f6", color: "#6b7280", label: role };
  return (
    <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold"
      style={{ backgroundColor: s.bg, color: s.color }}>
      {s.label}
    </span>
  );
}

function StatusBadge({ status }: { status: string }) {
  const key = status?.toUpperCase();
  const s = STATUS_STYLE[key] ?? { bg: "#f3f4f6", color: "#6b7280", label: status };
  return (
    <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
      style={{ backgroundColor: s.bg, color: s.color }}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: s.color }} />
      {s.label}
    </span>
  );
}

function Avatar({ member, role }: { member: TeamMember; role: string }) {
  const s = ROLE_STYLE[role] ?? { bg: "#f3f4f6", color: "#6b7280" };
  const initials = member.fullName.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase();
  return (
    <UserAvatar
      src={(member as { avatarUrl?: string | null }).avatarUrl}
      initials={initials}
      bg={s.bg}
      fg={s.color}
      size={32}
    />
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function TeamPage() {
  const { data, isLoading, isError } = useOrganisationTeam("", "", 0, 50);
  const inviteMutation     = useInviteTeamMember();
  const revokeMutation     = useRevokeTeamMember();
  const reactivateMutation = useReactivateTeamMember();
  const roleMutation       = useChangeTeamMemberRole();

  // Client Admin and Sub Admins manage the team. Sub Admins can invite and
  // revoke anyone except the Client Admin and other Sub Admins; only the
  // Client Admin appoints or removes Sub Admins. Everyone else views the list.
  const { data: userResponse } = useGetMe();
  const myRole        = resolveRole(userResponse?.data);
  const myEmail       = String((userResponse?.data as any)?.email ?? "").toLowerCase();
  const isClientAdmin = isOwnerLevel(myRole);      // can invite / manage (name kept for the JSX below)
  const canAppointSub = canManageSubAdmins(myRole);
  const isMe          = (m: TeamMember) => !!myEmail && m.email?.toLowerCase() === myEmail;
  // The backend sends canRevoke / canChangeRole per row for the signed-in user (2026-12-15); local rules are the fallback.
  const canManage       = (m: TeamMember) => m.canRevoke ?? canManageMember(myRole, m.role, isMe(m));
  const canChangeRoleOf = (m: TeamMember) => m.role !== "JUDGE" && (m.canChangeRole ?? (canAppointSub && !isMe(m)));

  function changeRole(m: TeamMember, role: TeamMemberRole) {
    if (role === m.role) return;
    const from = ROLE_STYLE[m.role]?.label ?? m.role;
    const to   = ROLE_STYLE[role]?.label ?? role;
    const what = role === "SUB_ADMIN"
      ? "They'll have the same access as you: shareholder data, registers, events, voting and the team, except Sub Admins and you."
      : `${to}: ${ROLE_STYLE[role]?.desc ?? ""}`;
    popup.confirm(
      `Change ${m.fullName} from ${from} to ${to}?`,
      `${what} The change applies straight away and they'll get an email.`,
      () => roleMutation.mutate({ id: m.id, role }),
      undefined, `Make ${to}`, "Cancel",
    );
  }


  const [inviteOpen,    setInviteOpen]    = useState(false);
  const [firstName,     setFirstName]     = useState("");
  const [lastName,      setLastName]      = useState("");
  const [inviteEmail,   setInviteEmail]   = useState("");
  const [inviteRole,    setInviteRole]    = useState<TeamMemberRole>("VIEWER");
  const [confirmId,     setConfirmId]     = useState<string | null>(null);

  const members = data?.members ?? [];
  const active  = members.filter((m) => m.status?.toUpperCase() !== "REVOKED");
  const revoked = members.filter((m) => m.status?.toUpperCase() === "REVOKED");

  function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteEmail || !firstName || !lastName) return;
    inviteMutation.mutate(
      { firstName, lastName, email: inviteEmail, role: inviteRole },
      {
        onSuccess: () => {
          setInviteOpen(false);
          setFirstName(""); setLastName(""); setInviteEmail(""); setInviteRole("VIEWER");
        },
      }
    );
  }

  function handleRevoke(id: string) {
    revokeMutation.mutate(id, { onSuccess: () => setConfirmId(null) });
  }

  function MemberRow({ member, revoked: isRevoked }: { member: TeamMember; revoked?: boolean }) {
    return (
      <tr key={member.id} className={`group attend-table-row${isRevoked ? " opacity-60" : ""}`}>
        <td className="px-5 py-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <Avatar member={member} role={member.role} />
            <div className="min-w-0">
              <p
                className={`text-sm font-semibold text-[hsl(var(--foreground))] truncate${isRevoked ? " line-through" : ""}`}
                title={member.fullName}
              >
                {member.fullName}
                {isMe(member) && <span className="ml-1.5 text-xs font-normal text-[hsl(var(--muted-foreground))]">(you)</span>}
              </p>
              <p className="text-xs text-[hsl(var(--muted-foreground))] truncate" title={member.email}>{member.email}</p>
            </div>
          </div>
        </td>
        <td className="px-5 py-3.5">
          {!isRevoked && canChangeRoleOf(member) ? (
            <Select value={member.role} onValueChange={(v) => changeRole(member, v as TeamMemberRole)} disabled={roleMutation.isPending}>
              <SelectTrigger
                className="h-7 w-auto gap-1.5 rounded-full border-0 px-3 text-xs font-semibold shadow-none focus:ring-2 focus:ring-offset-0 [&>svg]:h-3.5 [&>svg]:w-3.5 [&>svg]:opacity-70"
                style={{ backgroundColor: (ROLE_STYLE[member.role] ?? ROLE_STYLE.VIEWER).bg, color: (ROLE_STYLE[member.role] ?? ROLE_STYLE.VIEWER).color }}
                title="Change role"
              >
                <SelectValue>{(ROLE_STYLE[member.role] ?? { label: member.role }).label}</SelectValue>
              </SelectTrigger>
              <SelectContent className="w-[300px]">
                {CHANGEABLE_ROLES.map((r) => (
                  <SelectItem key={r} value={r} className="py-2">
                    <span className="block text-sm font-medium">{ROLE_STYLE[r].label}</span>
                    <span className="block text-xs text-[hsl(var(--muted-foreground))] whitespace-normal">{ROLE_STYLE[r].desc}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <RoleBadge role={member.role} />
          )}
        </td>
        {!isRevoked && <td className="px-5 py-3.5"><StatusBadge status={member.status} /></td>}
        {!isRevoked && (
          <td className="px-5 py-3.5 text-sm text-[hsl(var(--muted-foreground))] whitespace-nowrap">
            {member.joinedAt
              ? formatDate(member.joinedAt)
              : member.invitedAt
              ? `Invited ${formatDate(member.invitedAt)}`
              : "—"}
          </td>
        )}
        <td className="px-5 py-3.5 text-right whitespace-nowrap">
          {isRevoked ? (
            canManage(member) && (
              <Button
                size="sm" variant="outline"
                className="h-8 gap-1.5 text-green-700 border-green-300 hover:bg-green-50"
                disabled={reactivateMutation.isPending}
                onClick={() => reactivateMutation.mutate(member.id)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {reactivateMutation.isPending ? "Restoring…" : "Reactivate"}
              </Button>
            )
          ) : !canManage(member) ? null : confirmId === member.id ? (
            <div className="inline-flex items-center gap-2">
              <span className="text-xs text-[hsl(var(--muted-foreground))]">Remove {member.firstName || "their"} access?</span>
              <Button size="sm" variant="destructive" className="h-8" disabled={revokeMutation.isPending} onClick={() => handleRevoke(member.id)}>
                {revokeMutation.isPending ? "Revoking…" : "Revoke"}
              </Button>
              <Button size="sm" variant="ghost" className="h-8" onClick={() => setConfirmId(null)}>Cancel</Button>
            </div>
          ) : (
            <Button
              size="sm" variant="ghost"
              className="h-8 w-8 p-0 text-[hsl(var(--muted-foreground))] opacity-60 group-hover:opacity-100 hover:text-red-600 hover:bg-red-50"
              onClick={() => setConfirmId(member.id)}
              title={`Revoke ${member.fullName}'s access`}
              aria-label={`Revoke ${member.fullName}'s access`}
            >
              <ShieldOff className="h-4 w-4" />
            </Button>
          )}
        </td>
      </tr>
    );
  }

  if (isLoading) return <Loader variant="page" text="Loading Team…" />;
  if (isError)   return <p className="text-center py-12 text-red-500">Failed to load team members.</p>;

  return (
    <div className="space-y-6">

      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold text-[hsl(var(--foreground))]">Team Members</h1>
          <p className="text-sm text-[hsl(var(--muted-foreground))] mt-1">
            {active.length} active · {revoked.length} revoked
          </p>
        </div>

        {isClientAdmin && (
        <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
          <DialogTrigger asChild>
            <Button className="gap-2"><UserPlus className="h-4 w-4" /> Invite Member</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Invite Team Member</DialogTitle></DialogHeader>
            <form onSubmit={handleInvite} className="space-y-4 pt-1">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="mb-2 block">First Name</Label>
                  <Input placeholder="Jane" value={firstName} onChange={(e) => setFirstName(e.target.value)} required />
                </div>
                <div>
                  <Label className="mb-2 block">Last Name</Label>
                  <Input placeholder="Smith" value={lastName} onChange={(e) => setLastName(e.target.value)} required />
                </div>
              </div>
              <div>
                <Label className="mb-2 block">Email Address</Label>
                <Input type="email" placeholder="jane@organisation.com" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} required />
              </div>
              <div>
                <Label className="mb-2 block">Role</Label>
                <Select value={inviteRole} onValueChange={(v) => setInviteRole(v as TeamMemberRole)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {canAppointSub && <SelectItem value="SUB_ADMIN">Sub Admin — Same access as the Client Admin, including shareholder data and team</SelectItem>}
                    <SelectItem value="ADMIN">Admin — Full event access</SelectItem>
                    <SelectItem value="EVENT_MANAGER">Event Manager — Create &amp; manage events</SelectItem>
                    <SelectItem value="VIEWER">Viewer — Read-only access</SelectItem>
                    <SelectItem value="JUDGE">Judge — Score innovation challenges</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setInviteOpen(false)}>Cancel</Button>
                <Button type="submit" disabled={inviteMutation.isPending}>
                  {inviteMutation.isPending ? "Sending…" : "Send Invitation"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
        )}
      </div>

      {/* Active members */}
      <Card className="attend-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[hsl(var(--border))] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-[hsl(var(--foreground))]">Active Members</h2>
            {canAppointSub && (
              <p className="text-xs text-[hsl(var(--muted-foreground))] mt-0.5">Click a role to change it.</p>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(active.reduce<Record<string, number>>((a, m) => ({ ...a, [m.role]: (a[m.role] ?? 0) + 1 }), {}))
              .sort((a, b) => Object.keys(ROLE_STYLE).indexOf(a[0]) - Object.keys(ROLE_STYLE).indexOf(b[0]))
              .map(([r, n]) => (
                <span key={r} className="text-xs text-[hsl(var(--muted-foreground))] rounded-full border border-[hsl(var(--border))] px-2.5 py-0.5">
                  {n} {ROLE_STYLE[r]?.label ?? r}{n === 1 ? "" : "s"}
                </span>
              ))}
          </div>
        </div>
        <table className="w-full table-fixed">
          <thead>
            <tr className="attend-table-header">
              <th className="px-5 py-3 text-left w-[38%]">Member</th>
              <th className="px-5 py-3 text-left w-[20%]">Role</th>
              <th className="px-5 py-3 text-left w-[16%]">Status</th>
              <th className="px-5 py-3 text-left w-[16%]">Joined</th>
              <th className="px-5 py-3 text-right w-[10%]"></th>
            </tr>
          </thead>
          <tbody>
            {active.length === 0 ? (
              <tr><td colSpan={5} className="px-5 py-14 text-center">
                <Users2 className="h-10 w-10 mx-auto mb-3 text-[hsl(var(--muted-foreground))] opacity-30" />
                <p className="text-sm font-medium text-[hsl(var(--foreground))] mb-1">No active members</p>
                <p className="text-xs text-[hsl(var(--muted-foreground))] mb-3">Invite colleagues to manage the platform together.</p>
                {isClientAdmin && (
                  <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setInviteOpen(true)}>
                    <UserPlus className="h-3.5 w-3.5" /> Invite someone
                  </Button>
                )}
              </td></tr>
            ) : (
              active.map((m) => <MemberRow key={m.id} member={m} />)
            )}
          </tbody>
        </table>
      </Card>

      {/* Revoked members */}
      {revoked.length > 0 && (
        <Card className="attend-card overflow-hidden">
          <div className="px-5 py-4 border-b border-[hsl(var(--border))]">
            <h2 className="font-semibold text-[hsl(var(--foreground))]">Revoked Members</h2>
            <p className="text-xs text-[hsl(var(--muted-foreground))] mt-0.5">These members no longer have access. You can reactivate them at any time.</p>
          </div>
          <table className="w-full table-fixed">
            <thead>
              <tr className="attend-table-header">
                <th className="px-5 py-3 text-left w-[38%]">Member</th>
                <th className="px-5 py-3 text-left w-[20%]">Role</th>
                <th className="px-5 py-3 text-right"></th>
              </tr>
            </thead>
            <tbody>
              {revoked.map((m) => <MemberRow key={m.id} member={m} revoked />)}
            </tbody>
          </table>
        </Card>
      )}
      {/* What each role can do */}
      <Card className="attend-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[hsl(var(--border))]">
          <h2 className="font-semibold text-[hsl(var(--foreground))]">What each role can do</h2>
        </div>
        <ul className="divide-y divide-[hsl(var(--border))]">
          <li className="flex items-center gap-4 px-5 py-3">
            <span className="w-32 shrink-0">
              <span className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold bg-[hsl(var(--foreground))] text-[hsl(var(--background))]">Client Admin</span>
            </span>
            <p className="text-sm text-[hsl(var(--muted-foreground))]">The organisation&apos;s owner. Everything, including appointing and managing Sub Admins.</p>
          </li>
          {Object.keys(ROLE_STYLE).map((r) => (
            <li key={r} className="flex items-center gap-4 px-5 py-3">
              <span className="w-32 shrink-0"><RoleBadge role={r} /></span>
              <p className="text-sm text-[hsl(var(--muted-foreground))]">{ROLE_STYLE[r].desc}</p>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
