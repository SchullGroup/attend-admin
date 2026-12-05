"use client";

/**
 * client-liveness.ts — per-event liveness switch + liveness help desk (backend 2026-12-04)
 *
 * Event switch (AGM/EGM only; CLIENT_ADMIN / ADMIN write, everyone reads it on event detail):
 *   PATCH /api/v1/client/events/{eventId}/settings/liveness   { livenessRequired, reason }
 *     400 REASON_REQUIRED (off needs 10–500 chars) · 409 NOT_AN_AGM · 409 EVENT_CLOSED
 *
 * Help desk (CLIENT_ADMIN / ADMIN; only this organisation's people, others 404):
 *   GET    /api/v1/client/participants/search?q=
 *   GET    /api/v1/client/participants/{userId}/liveness
 *   POST   /api/v1/client/participants/{userId}/liveness/verify          (in-person check)
 *   POST   /api/v1/client/participants/{userId}/liveness/reset-attempts
 *   DELETE /api/v1/client/participants/{userId}/liveness/verify          { reason }
 *
 * A staff verification counts for THIS organisation's events only and never sets FULL_KYC.
 * 5 failed selfies in a row lock the account; a pass or a staff reset clears it.
 * Attend stores no ID number or image — only the ID type sighted and a note.
 */

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";
import { clientEventKeys } from "@/api/client-events";

export type LivenessStatus = "VERIFIED" | "FAILED" | "NOT_STARTED" | "LOCKED";
export type LivenessMethod = "SELFIE" | "STAFF";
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
  attempts:      LivenessAttempt[];
  attemptsRemaining?: number | null;
  maxAttempts?:  number | null;
  staffVerifications: StaffVerification[];
}

const unwrap = (res: any) => res?.data?.data ?? res?.data;

export const livenessKeys = {
  search: (q: string)      => ["liveness", "search", q] as const,
  detail: (userId: string) => ["liveness", "detail", userId] as const,
};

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

// ── Help desk ──────────────────────────────────────────────────────────────

export function useLivenessSearch(q: string) {
  const term = q.trim();
  return useQuery({
    queryKey: livenessKeys.search(term),
    queryFn: async () => {
      const res = await apiClient.get(`/api/v1/client/participants/search`, { params: { q: term } });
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
      const res = await apiClient.get(`/api/v1/client/participants/${userId}/liveness`);
      const d = unwrap(res);
      return { ...d, attempts: d?.attempts ?? [], staffVerifications: d?.staffVerifications ?? [] } as LivenessDetail;
    },
    enabled: !!userId,
  });
}

function afterChange(qc: ReturnType<typeof useQueryClient>, userId: string, data?: LivenessDetail) {
  if (data) qc.setQueryData(livenessKeys.detail(userId), { ...data, attempts: data.attempts ?? [], staffVerifications: data.staffVerifications ?? [] });
  qc.invalidateQueries({ queryKey: ["liveness", "search"] });
}

export function useVerifyLiveness() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, body }: {
      userId: string;
      body: { eventId?: string; idTypeSighted: IdTypeSighted; note: string; nameMatchesBvn: boolean };
    }) => unwrap(await apiClient.post(`/api/v1/client/participants/${userId}/liveness/verify`, body)) as LivenessDetail,
    onSuccess: (d, { userId }) => afterChange(qc, userId, d),
  });
}

export function useResetLivenessAttempts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId }: { userId: string }) =>
      unwrap(await apiClient.post(`/api/v1/client/participants/${userId}/liveness/reset-attempts`)) as LivenessDetail,
    onSuccess: (d, { userId }) => afterChange(qc, userId, d),
  });
}

export function useRevokeLiveness() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, reason }: { userId: string; reason: string }) => {
      await apiClient.delete(`/api/v1/client/participants/${userId}/liveness/verify`, { data: { reason: reason.trim() } });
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
