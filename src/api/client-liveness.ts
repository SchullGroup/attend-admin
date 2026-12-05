"use client";

/**
 * client-liveness.ts — per-event liveness switch + liveness help desk (backend 2026-12-04)
 *
 * Event switch (AGM/EGM only; CLIENT_ADMIN / ADMIN write, everyone reads it on event detail):
 *   PATCH /api/v1/client/events/{eventId}/settings/liveness   { livenessRequired, reason }
 *     400 REASON_REQUIRED (off needs 10–500 chars) · 409 NOT_AN_AGM · 409 EVENT_CLOSED
 *
 * Liveness support — SUPER ADMIN only (decision 2026-12-05). Users aren't tied to
 * a client until they've done KYC, so a client desk can't be scoped properly, and
 * the real problem is people at home failing the selfie days before an AGM (AGM-day
 * problems are handled as walk-in shareholders). Requested from backend:
 *   GET    /api/v1/admin/liveness/queue?status=&page=&size=      people who need help
 *   GET    /api/v1/admin/participants/search?q=                  every user
 *   GET    /api/v1/admin/participants/{userId}/liveness
 *   POST   /api/v1/admin/participants/{userId}/liveness/verify   (video call / in person)
 *   POST   /api/v1/admin/participants/{userId}/liveness/reset-attempts
 *   DELETE /api/v1/admin/participants/{userId}/liveness/verify   { reason }
 * A super-admin verification counts platform-wide and never sets FULL_KYC.
 * The client desk endpoints (/api/v1/client/participants/…) are retired.
 * 5 failed selfies in a row lock the account; a pass or a staff reset clears it.
 * Attend stores no ID number or image — only the ID type sighted and a note.
 */

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";
import { clientEventKeys } from "@/api/client-events";

export type LivenessStatus = "VERIFIED" | "FAILED" | "NOT_STARTED" | "LOCKED";
export type LivenessMethod = "SELFIE" | "STAFF";
export type CheckMethod = "VIDEO_CALL" | "IN_PERSON";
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
  kycStatus?:        string | null;
  liveness:          LivenessStatus;
  livenessMethod?:   LivenessMethod | null;
  attemptsRemaining?: number | null;
}

export interface LivenessAttempt {
  at:           string;
  result:       "PASSED" | "FAILED" | "ERROR" | "RESET";
  reason?:      string | null;
  reasonLabel?: string | null;
  message?:     string | null;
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
  nameMatchesBvn: boolean;
  note:          string;
  verifiedBy:    string;
  verifiedAt:    string;
  active:        boolean;
  revokedAt?:    string | null;
  revokedBy?:    string | null;
  revokeReason?: string | null;
}

export interface LivenessDetail {
  userId:        string;
  fullName:      string;
  email?:        string | null;
  phone?:        string | null;
  bvn?:          string | null;
  bvnVerified:   boolean;
  kycStatus?:    string | null;
  status:        LivenessStatus;
  method?:       LivenessMethod | null;
  verifiedAt?:   string | null;
  verifiedBy?:   string | null;
  verifiedByOrg?: string | null;
  idTypeSighted?: IdTypeSighted | null;
  /** How support checked the ID (method STAFF only). */
  checkMethod?:  CheckMethod | null;
  /** Open "Get help" request from the app, with the participant's message. */
  openHelpRequest?: { requestedAt: string; eventId?: string | null; eventTitle?: string | null; message?: string | null } | null;
  attempts:      LivenessAttempt[];
  attemptsRemaining?: number | null;
  maxAttempts?:  number | null;
  staffVerifications: StaffVerification[];
}

const unwrap = (res: any) => res?.data?.data ?? res?.data;

const ADMIN = "/api/v1/admin";

export const livenessKeys = {
  queue:  (status: string, page: number) => ["liveness", "queue", status, page] as const,
  search: (q: string)      => ["liveness", "search", q] as const,
  detail: (userId: string) => ["liveness", "detail", userId] as const,
};

export interface LivenessQueueItem extends LivenessSearchResult {
  /** Why they're in the queue. */
  reason:        "LOCKED" | "FAILING" | "HELP_REQUESTED";
  lastAttemptAt?: string | null;
  lastFailureLabel?: string | null;
  /** The AGM they were trying to register for, if known. */
  eventTitle?:   string | null;
  requestedAt?:  string | null;
}

// ── Event switch ───────────────────────────────────────────────────────────

export function useSetEventLiveness() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ eventId, livenessRequired, reason }: { eventId: string; livenessRequired: boolean; reason?: string }) => {
      const res = await apiClient.patch(`/api/v1/client/events/${eventId}/settings/liveness`, {
        livenessRequired,
        ...(reason?.trim() ? { reason: reason.trim() } : {}),
      });
      return unwrap(res) as {
        eventId: string; livenessRequired: boolean; livenessChangedAt?: string; livenessChangedBy?: string;
        registrationsWhileOff?: number | null;
      };
    },
    onSuccess: (_d, { eventId }) => {
      qc.invalidateQueries({ queryKey: clientEventKeys.detail(eventId) });
    },
  });
}

// ── Liveness support (super admin) ─────────────────────────────────────────

/** People who need help: locked, failing, or who asked for help from the app. */
export function useLivenessQueue(status = "", page = 0, size = 20) {
  return useQuery({
    queryKey: livenessKeys.queue(status, page),
    queryFn: async () => {
      const res = await apiClient.get(`${ADMIN}/liveness/queue`, { params: { page, size, ...(status ? { status } : {}) } });
      const d = unwrap(res);
      const items: LivenessQueueItem[] = d?.items ?? d?.content ?? d?.results ?? [];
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

export function useLivenessDetail(userId: string | null | undefined) {
  return useQuery({
    queryKey: livenessKeys.detail(userId ?? ""),
    queryFn: async () => {
      const res = await apiClient.get(`${ADMIN}/participants/${userId}/liveness`);
      const d = unwrap(res);
      return { ...d, attempts: d?.attempts ?? [], staffVerifications: d?.staffVerifications ?? [] } as LivenessDetail;
    },
    enabled: !!userId,
  });
}

function afterChange(qc: ReturnType<typeof useQueryClient>, userId: string, data?: LivenessDetail) {
  if (data) qc.setQueryData(livenessKeys.detail(userId), { ...data, attempts: data.attempts ?? [], staffVerifications: data.staffVerifications ?? [] });
  qc.invalidateQueries({ queryKey: ["liveness", "search"] });
  qc.invalidateQueries({ queryKey: ["liveness", "queue"] });
}

export function useVerifyLiveness() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, body }: {
      userId: string;
      body: { checkMethod: CheckMethod; idTypeSighted: IdTypeSighted; note: string; nameMatchesBvn: boolean };
    }) => unwrap(await apiClient.post(`${ADMIN}/participants/${userId}/liveness/verify`, body)) as LivenessDetail,
    onSuccess: (d, { userId }) => afterChange(qc, userId, d),
  });
}

export function useResetLivenessAttempts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId }: { userId: string }) =>
      unwrap(await apiClient.post(`${ADMIN}/participants/${userId}/liveness/reset-attempts`)) as LivenessDetail,
    onSuccess: (d, { userId }) => afterChange(qc, userId, d),
  });
}

export function useRevokeLiveness() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, reason }: { userId: string; reason: string }) => {
      await apiClient.delete(`${ADMIN}/participants/${userId}/liveness/verify`, { data: { reason: reason.trim() } });
    },
    onSuccess: (_d, { userId }) => {
      qc.invalidateQueries({ queryKey: livenessKeys.detail(userId) });
      qc.invalidateQueries({ queryKey: ["liveness", "search"] });
    },
  });
}

/** `{ code, message }` from an axios error. */
export function livenessError(err: any): { status?: number; code?: string; message?: string } {
  const r = err?.response;
  return { status: r?.status, code: r?.data?.code, message: r?.data?.message ?? r?.data?.error };
}
