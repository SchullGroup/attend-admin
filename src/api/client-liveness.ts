"use client";

/**
 * client-liveness.ts — selfie checks: BVN liveness (AGMs) and NIN selfie
 * (Innovation Challenge / Product Launch). Backend 2026-12-04 → 2026-12-07.
 *
 * Per-event switches (CLIENT_ADMIN / ADMIN write; everyone reads them on event detail):
 *   PATCH /api/v1/client/events/{eventId}/settings/liveness    { livenessRequired, reason }
 *   PATCH /api/v1/client/events/{eventId}/settings/nin-selfie  { ninSelfieRequired, reason }
 *     reason required (10–500) when switching off · 409 once ENDED / CANCELLED
 *
 * Liveness support — SUPER ADMIN only (decision 2026-12-05). Users aren't tied to
 * a client until they've done KYC, so a client desk can't be scoped properly, and
 * the real problem is people at home failing the selfie days before an event.
 *   GET    /api/v1/admin/liveness/queue?check=&status=&page=&size=
 *   GET    /api/v1/admin/participants/search?q=
 *   GET    /api/v1/admin/participants/{userId}/liveness        → { …person, bvnLiveness, ninSelfie }
 *   POST   /api/v1/admin/participants/{userId}/liveness/verify          { check, checkMethod, idTypeSighted, note, nameMatchesBvn }
 *   POST   /api/v1/admin/participants/{userId}/liveness/reset-attempts  { check }
 *   DELETE /api/v1/admin/participants/{userId}/liveness/verify          { check, reason }
 * `check` is BVN_LIVENESS | NIN_SELFIE; it's sent in the body AND as a query param,
 * since the NIN handoff hasn't said which it reads.
 *
 * Attend stores no ID number or image — only the ID type sighted and a note.
 */

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";
import { clientEventKeys } from "@/api/client-events";

export type LivenessCheck  = "BVN_LIVENESS" | "NIN_SELFIE";
export type LivenessStatus = "VERIFIED" | "FAILED" | "NOT_STARTED" | "LOCKED";
export type LivenessMethod = "SELFIE" | "STAFF" | "SUPPORT";
export type CheckMethod    = "VIDEO_CALL" | "IN_PERSON";

/** How each check is described on screen. */
export const CHECKS: Record<LivenessCheck, { label: string; short: string; id: "BVN" | "NIN"; selfie: string }> = {
  BVN_LIVENESS: { label: "BVN liveness", short: "BVN", id: "BVN", selfie: "liveness selfie" },
  NIN_SELFIE:   { label: "NIN selfie",   short: "NIN", id: "NIN", selfie: "NIN selfie" },
};

export const CHECK_METHODS: { value: CheckMethod; label: string }[] = [
  { value: "VIDEO_CALL", label: "Video call (ID held up to the camera)" },
  { value: "IN_PERSON",  label: "In person" },
];
export type IdTypeSighted = "NIN_SLIP" | "NATIONAL_ID" | "DRIVERS_LICENCE" | "PASSPORT" | "VOTERS_CARD" | "OTHER";

export const ID_TYPES: { value: IdTypeSighted; label: string }[] = [
  { value: "NATIONAL_ID",     label: "National ID card" },
  { value: "NIN_SLIP",        label: "NIN slip" },
  { value: "DRIVERS_LICENCE", label: "Driver's licence" },
  { value: "PASSPORT",        label: "International passport" },
  { value: "VOTERS_CARD",     label: "Voter's card" },
  { value: "OTHER",           label: "Other photo ID" },
];

export interface LivenessSearchResult {
  userId:            string;
  fullName:          string;
  email?:            string | null;
  phone?:            string | null;
  bvn?:              string | null;       // masked
  nin?:              string | null;       // masked
  kycStatus?:        string | null;
  liveness:          LivenessStatus;
  livenessMethod?:   LivenessMethod | null;
  attemptsRemaining?: number | null;
}

export interface LivenessAttempt {
  at:           string;
  /** CANCELLED (user backed out on the phone) is recorded but never counted. */
  result:       "PASSED" | "FAILED" | "ERROR" | "RESET" | "CANCELLED";
  reason?:      string | null;
  reasonLabel?: string | null;
  message?:     string | null;
  /** "DEVICE" = reported by the phone, the SDK failed before anything was uploaded. */
  provider?:    string | null;
  providerRef?: string | null;
  appVersion?:  string | null;
  actor?:       string | null;
}

export interface StaffVerification {
  id:            string;
  checkMethod?:  CheckMethod | null;
  organisation:  string;
  eventId?:      string | null;
  eventTitle?:   string | null;
  idTypeSighted: IdTypeSighted;
  nameMatchesBvn?: boolean;
  nameMatchesNin?: boolean;
  note:          string;
  verifiedBy:    string;
  verifiedAt:    string;
  active:        boolean;
  revokedAt?:    string | null;
  revokedBy?:    string | null;
  revokeReason?: string | null;
}

export interface HelpRequest { requestedAt: string; eventId?: string | null; eventTitle?: string | null; message?: string | null }

/** One check (BVN liveness or NIN selfie) for one person, flattened with the person's own fields. */
export interface LivenessDetail {
  check:         LivenessCheck;
  userId:        string;
  fullName:      string;
  email?:        string | null;
  phone?:        string | null;
  kycStatus?:    string | null;
  /** How FULL_KYC was reached: SELFIE | SUPPORT (null for KYC officer / legacy). */
  kycMethod?:    string | null;
  /** NIN check: how the NIN selfie was verified (SELFIE | SUPPORT). */
  ninMethod?:    string | null;
  /** The ID this check hangs off, masked (BVN or NIN), and whether the NUMBER is verified. */
  idValue?:      string | null;
  idVerified:    boolean;
  /** Kept for callers that still read the BVN names. */
  bvn?:          string | null;
  bvnVerified?:  boolean;
  nin?:          string | null;
  ninVerified?:  boolean;
  status:        LivenessStatus;
  method?:       LivenessMethod | null;
  verifiedAt?:   string | null;
  verifiedBy?:   string | null;
  verifiedByOrg?: string | null;
  idTypeSighted?: IdTypeSighted | null;
  checkMethod?:  CheckMethod | null;
  openHelpRequest?: HelpRequest | null;
  attempts:      LivenessAttempt[];
  attemptsRemaining?: number | null;
  maxAttempts?:  number | null;
  staffVerifications: StaffVerification[];
}

/** Everything about a person's selfie checks. `nin` is null when the backend sends nothing for NIN. */
export interface LivenessPerson {
  userId:   string;
  fullName: string;
  bvn:      LivenessDetail;
  nin:      LivenessDetail | null;
}

const unwrap = (res: any) => res?.data?.data ?? res?.data;

const ADMIN = "/api/v1/admin";

export const livenessKeys = {
  queue:  (check: string, page: number) => ["liveness", "queue", check, page] as const,
  search: (q: string)      => ["liveness", "search", q] as const,
  detail: (userId: string) => ["liveness", "detail", userId] as const,
};

export interface LivenessQueueItem extends LivenessSearchResult {
  /** Which selfie check they're stuck on. Missing on pre-NIN builds = BVN_LIVENESS. */
  check?:        LivenessCheck;
  /** Why they're in the queue. */
  reason:        "LOCKED" | "FAILING" | "HELP_REQUESTED";
  lastAttemptAt?: string | null;
  lastFailureLabel?: string | null;
  /** The event they were trying to register for, if known. */
  eventTitle?:   string | null;
  requestedAt?:  string | null;
}

// ── Normalising the detail payload ─────────────────────────────────────────

function flatten(top: any, part: any, check: LivenessCheck): LivenessDetail {
  const p = part ?? {};
  const isNin = check === "NIN_SELFIE";
  const idValue = isNin ? (p.nin ?? top?.nin ?? null) : (p.bvn ?? top?.bvn ?? null);
  // NIN: `ninNumberVerified` is the NIMC number lookup (what support needs first);
  // `ninVerified` is the selfie itself. BVN: `bvnVerified` is the number.
  const idVerified = !!(isNin ? (p.ninNumberVerified ?? top?.ninNumberVerified ?? p.ninVerified) : (p.bvnVerified ?? top?.bvnVerified));
  return {
    ...top,
    ...p,
    check,
    userId:   p.userId   ?? top?.userId ?? "",
    fullName: p.fullName ?? top?.fullName ?? "",
    email:    p.email    ?? top?.email,
    phone:    p.phone    ?? top?.phone,
    kycStatus: p.kycStatus ?? top?.kycStatus,
    kycMethod: p.kycMethod ?? top?.kycMethod ?? null,
    idValue, idVerified,
    status:   (p.status ?? "NOT_STARTED") as LivenessStatus,
    openHelpRequest: p.openHelpRequest ?? (check === "BVN_LIVENESS" ? top?.openHelpRequest : null) ?? null,
    attempts: p.attempts ?? [],
    staffVerifications: p.staffVerifications ?? [],
  } as LivenessDetail;
}

/**
 * Reads both payload shapes:
 *   2026-12-07+  { userId, fullName, …, bvnLiveness: {…}, ninSelfie: {…} }
 *   2026-12-05   the BVN liveness fields at the top level (no NIN)
 */
export function normalizePerson(d: any): LivenessPerson {
  const bvnPart = d?.bvnLiveness ?? d?.BVN_LIVENESS ?? null;
  const ninPart = d?.ninSelfie ?? d?.NIN_SELFIE ?? null;
  const bvn = flatten(d, bvnPart ?? d, "BVN_LIVENESS");
  // The NIN part may omit the person's own fields; take them from the BVN part.
  const nin = ninPart ? flatten({ ...d, userId: bvn.userId, fullName: bvn.fullName, email: bvn.email, phone: bvn.phone,
    kycStatus: bvn.kycStatus, kycMethod: bvn.kycMethod }, ninPart, "NIN_SELFIE") : null;
  return { userId: bvn.userId, fullName: bvn.fullName, bvn, nin };
}

/** BVN view only, for older callers. */
export function normalizeDetail(d: any): LivenessDetail {
  return normalizePerson(d).bvn;
}

// ── Event switches ─────────────────────────────────────────────────────────

export type SwitchKind = "LIVENESS" | "NIN_SELFIE";

export function useSetEventSelfieCheck(kind: SwitchKind) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ eventId, required, reason }: { eventId: string; required: boolean; reason?: string }) => {
      const path = kind === "LIVENESS" ? "liveness" : "nin-selfie";
      const key  = kind === "LIVENESS" ? "livenessRequired" : "ninSelfieRequired";
      const res = await apiClient.patch(`/api/v1/client/events/${eventId}/settings/${path}`, {
        [key]: required,
        ...(reason?.trim() ? { reason: reason.trim() } : {}),
      });
      return unwrap(res) as { registrationsWhileOff?: number | null };
    },
    onSuccess: (_d, { eventId }) => {
      qc.invalidateQueries({ queryKey: clientEventKeys.detail(eventId) });
    },
  });
}

/** Kept for the existing liveness card. */
export function useSetEventLiveness() {
  const m = useSetEventSelfieCheck("LIVENESS");
  return {
    ...m,
    mutate: (
      { eventId, livenessRequired, reason }: { eventId: string; livenessRequired: boolean; reason?: string },
      opts?: Parameters<typeof m.mutate>[1],
    ) => m.mutate({ eventId, required: livenessRequired, reason }, opts),
  };
}

// ── Liveness support (super admin) ─────────────────────────────────────────

/** People who need help: locked, failing, or who asked for help from the app. Both checks. */
export function useLivenessQueue(check = "", page = 0, size = 50) {
  return useQuery({
    queryKey: livenessKeys.queue(check, page),
    queryFn: async () => {
      const res = await apiClient.get(`${ADMIN}/liveness/queue`, { params: { page, size, ...(check ? { check } : {}) } });
      const d = unwrap(res);
      const items: LivenessQueueItem[] = (d?.items ?? d?.content ?? d?.results ?? [])
        .map((i: any) => ({ ...i, check: (i?.check ?? "BVN_LIVENESS") as LivenessCheck }));
      return { items, total: d?.totalElements ?? d?.totalCount ?? items.length };
    },
    retry: false,
    refetchInterval: 60_000,
  });
}

export function useLivenessSearch(q: string) {
  const term = q.trim();
  return useQuery({
    queryKey: livenessKeys.search(term),
    queryFn: async () => {
      const res = await apiClient.get(`${ADMIN}/participants/search`, { params: { q: term } });
      const d = unwrap(res);
      return { results: (d?.results ?? []) as LivenessSearchResult[], truncated: !!d?.truncated };
    },
    enabled: term.length >= 2,
    staleTime: 5_000,
    placeholderData: (prev) => prev,
  });
}

export function useLivenessPerson(userId: string | null | undefined) {
  return useQuery({
    queryKey: livenessKeys.detail(userId ?? ""),
    queryFn: async () => normalizePerson(unwrap(await apiClient.get(`${ADMIN}/participants/${userId}/liveness`))),
    enabled: !!userId,
  });
}

function afterChange(qc: ReturnType<typeof useQueryClient>, userId: string) {
  qc.invalidateQueries({ queryKey: livenessKeys.detail(userId) });
  qc.invalidateQueries({ queryKey: ["liveness", "search"] });
  qc.invalidateQueries({ queryKey: ["liveness", "queue"] });
  qc.invalidateQueries({ queryKey: ["admin"] }); // participant page / KYC badges
}

export function useVerifyLiveness() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, check, body }: {
      userId: string;
      check: LivenessCheck;
      body: { checkMethod: CheckMethod; idTypeSighted: IdTypeSighted; note: string; nameMatches: boolean };
    }) => {
      const { nameMatches, ...rest } = body;
      await apiClient.post(`${ADMIN}/participants/${userId}/liveness/verify`,
        { check, ...rest, nameMatchesBvn: nameMatches, ...(check === "NIN_SELFIE" ? { nameMatchesNin: nameMatches } : {}) },
        { params: { check } });
    },
    onSuccess: (_d, { userId }) => afterChange(qc, userId),
  });
}

export function useResetLivenessAttempts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, check }: { userId: string; check: LivenessCheck }) => {
      await apiClient.post(`${ADMIN}/participants/${userId}/liveness/reset-attempts`, { check }, { params: { check } });
    },
    onSuccess: (_d, { userId }) => afterChange(qc, userId),
  });
}

export function useRevokeLiveness() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, check, reason }: { userId: string; check: LivenessCheck; reason: string }) => {
      await apiClient.delete(`${ADMIN}/participants/${userId}/liveness/verify`, {
        data: { check, reason: reason.trim() }, params: { check },
      });
    },
    onSuccess: (_d, { userId }) => afterChange(qc, userId),
  });
}

/** `{ code, message }` from an axios error. */
export function livenessError(err: any): { status?: number; code?: string; message?: string } {
  const r = err?.response;
  return { status: r?.status, code: r?.data?.code, message: r?.data?.message ?? r?.data?.error };
}
