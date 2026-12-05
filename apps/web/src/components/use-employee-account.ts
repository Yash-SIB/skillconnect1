import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "@/lib/api/client";
import { createProfileClient, type Availability, type EmployeeProfile, type ProfileUpdate } from "@/lib/api/profile";
import { requestMessage } from "@/lib/workspace/resource";
import type { createWorkspaceSocket, SocketStatus } from "@/lib/workspace/socket";
import { activePause } from "@/lib/workspace/profile-time";

export function profileError(error: unknown) {
  return error instanceof ApiError && error.status === 400 && error.detail ? error.detail : requestMessage(error);
}

export function useEmployeeAccount(workspace: string, connection: SocketStatus, socket: ReturnType<typeof createWorkspaceSocket>, expired: boolean,
  onError: (error: unknown) => void, refreshRooms: () => void) {
  const api = useMemo(() => createProfileClient(workspace), [workspace]);
  const [profile, setProfile] = useState<EmployeeProfile>();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [clock, setClock] = useState(0);
  const updating = useRef(false);
  const mutation = useRef(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => socket.watchProfile(() => { refresh(); refreshRooms(); }, refreshRooms), [refresh, refreshRooms, socket]);
  useEffect(() => {
    if (expired) return;
    function visible() { if (!document.hidden) refresh(); }
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, [expired, refresh]);

  useEffect(() => {
    if (expired) return;
    const request = new AbortController();
    const generation = mutation.current;
    api.own(request.signal).then(value => {
      if (!request.signal.aborted && generation === mutation.current && !updating.current) {
        setProfile(value); setProblem("");
      }
    }, error => {
      if (request.signal.aborted || generation !== mutation.current) return;
      if (error instanceof ApiError && (error.status === 403 || error.status === 404)) setProfile(undefined);
      setProblem(profileError(error)); onError(error);
    });
    return () => request.abort();
  }, [api, connection, expired, onError, revision]);

  const until = profile?.notifications.paused_until;
  useEffect(() => {
    const tick = () => setClock(Date.now());
    const initial = setTimeout(tick, 0);
    const interval = setInterval(tick, 15_000);
    const expiry = until ? Date.parse(until) - Date.now() : 0;
    const end = expiry > 0 && expiry < 2_147_483_647 ? setTimeout(tick, expiry + 20) : undefined;
    return () => { clearTimeout(initial); clearTimeout(end); clearInterval(interval); };
  }, [until]);
  const now = clock;

  async function commit<T>(operation: () => Promise<T>, apply: (value: T) => void) {
    if (updating.current) throw new Error("Another account change is in progress.");
    updating.current = true;
    mutation.current++;
    setBusy(true); setProblem("");
    let succeeded = false;
    try {
      apply(await operation());
      succeeded = true;
    } catch (error) {
      onError(error); setProblem(profileError(error));
      if (error instanceof ApiError && error.status === 403) setProfile(undefined);
      throw error;
    } finally {
      updating.current = false;
      setBusy(false);
      if (succeeded) refresh();
    }
  }

  const setNotifications = (notifications: EmployeeProfile["notifications"]) =>
    setProfile(current => current && { ...current, notifications });
  return {
    api, profile, error: problem, retry: refresh, busy, now, revision,
    paused: Boolean(activePause(until, now)),
    save: (input: ProfileUpdate) => commit(() => api.update(input), setProfile),
    availability: (value: Availability) => commit(() => api.availability(value), setProfile),
    pause: (end: string) => commit(() => api.pause(end), setNotifications),
    resume: () => commit(api.resume, setNotifications),
  };
}
