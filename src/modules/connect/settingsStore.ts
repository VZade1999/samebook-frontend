import { useEffect, useSyncExternalStore } from "react";
import { type ConnectAccess, settingsApi } from "./api";

/**
 * May I create groups / schedule meetings (an Admin's setting)? Loaded once
 * and shared by the Chat and Meetings pages; refreshed when a page opens if
 * it's over a minute old. Until it loads, buttons show (the server refuses
 * anyway, with a plain message).
 */
let access: ConnectAccess | null = null;
let loadedAt = 0;
let loading: Promise<void> | null = null;
const ears = new Set<() => void>();
const tell = () => ears.forEach((fn) => fn());

export const setConnectAccess = (next: ConnectAccess) => {
  access = next;
  loadedAt = Date.now();
  tell();
};

export const loadConnectAccess = (force = false): Promise<void> => {
  if (!force && access && Date.now() - loadedAt < 60_000) return Promise.resolve();
  return (loading ||= settingsApi
    .get()
    .then(setConnectAccess)
    .catch(() => undefined)
    .finally(() => {
      loading = null;
    }));
};

const subscribe = (fn: () => void) => {
  ears.add(fn);
  return () => {
    ears.delete(fn);
  };
};

export const useConnectAccess = () => {
  const a = useSyncExternalStore(subscribe, () => access);
  useEffect(() => {
    void loadConnectAccess();
  }, []);
  return {
    canGroups: a ? a.can.groups : true,
    canMeetings: a ? a.can.meetings : true,
    manage: !!a?.manage,
    access: a,
  };
};
