import { useEffect, useRef, useState } from "react";
import type { createApiWorkspace } from "@/lib/workspace/api-adapter";
import { requestMessage } from "@/lib/workspace/resource";

export function useWorkspaceStars(adapter: ReturnType<typeof createApiWorkspace>, revision: number, expired: boolean, onError: (error: unknown) => void) {
  const [ids, setIds] = useState<string[]>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const changing = useRef(false);
  const version = useRef(0);

  useEffect(() => {
    if (expired) return;
    const request = new AbortController();
    const generation = version.current;
    adapter.starred(request.signal).then(value => {
      if (!request.signal.aborted && version.current === generation && !changing.current) { setIds(value); setLoadError(""); }
    }, issue => {
      if (!request.signal.aborted && version.current === generation) { setLoadError(requestMessage(issue)); onError(issue); }
    });
    return () => request.abort();
  }, [adapter, expired, onError, refresh, revision]);

  async function toggle(id: string) {
    if (!ids || changing.current) return;
    const previous = ids;
    const starred = !previous.includes(id);
    changing.current = true;
    version.current++;
    setBusy(id); setError("");
    setIds(starred ? [id, ...previous] : previous.filter(candidate => candidate !== id));
    try { await adapter.setStar(id, starred); }
    catch (issue) { setIds(previous); setError(requestMessage(issue)); onError(issue); }
    finally {
      changing.current = false;
      setBusy("");
      setRefresh(value => value + 1);
    }
  }
  return { ids, busy, error: error || loadError, toggle, retry: () => { setError(""); setRefresh(value => value + 1); } };
}

