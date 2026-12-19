import api from "@/api/axios";

export interface ProfileSession {
  id: number;
  last_active: string;
  expires_at: string;
  current: boolean;
}

const data = <T = any>(p: Promise<any>): Promise<T> => p.then((r) => r.data?.data as T);

export const profileService = {
  getProfile: () => api.get("/profile/me"),

  updateProfile: (payload: any) => api.post("/profile/update", payload),

  changePassword: (p: { current_password: string; new_password: string; sign_out_others?: boolean }) =>
    api.post("/profile/password", p).then((r) => r.data as { message: string; data?: { ended: number } }),

  sessions: () => data<{ sessions: ProfileSession[]; known_current: boolean }>(api.get("/profile/sessions")),

  endSession: (id: number) => api.post(`/profile/sessions/${id}/end`).then((r) => r.data as { message: string }),

  endOtherSessions: () => api.post("/profile/sessions/end-others").then((r) => r.data as { message: string }),
};

/** The server's sentence for a failed call, else a fallback. */
export const profileError = (e: any, fallback = "That didn't work — please try again") =>
  e?.response?.data?.message || e?.message || fallback;
