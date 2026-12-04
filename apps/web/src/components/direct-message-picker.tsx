import { useEffect, useState } from "react";
import type { ApiConversation } from "@/lib/api/models";
import type { createApiWorkspace } from "@/lib/workspace/api-adapter";
import type { Person } from "@/lib/workspace/models";
import { Modal } from "./dialogs";
import { Avatar } from "./ui";
import { RoleBadge } from "./administration";
import { WorkspaceStatus } from "./workspace-status";

export function DirectMessagePicker({ adapter, close, select, failure }: {
  adapter: ReturnType<typeof createApiWorkspace>; close: () => void;
  select: (conversation: ApiConversation, employee: Person) => void; failure: (error: unknown) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Person[]>();
  const [searchError, setSearchError] = useState<unknown>();
  const [createError, setCreateError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      adapter.employees(query, controller.signal).then(people => {
        if (!controller.signal.aborted) setResults(people);
      }, error => {
        if (!controller.signal.aborted) { failure(error); setSearchError(error); }
      });
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [adapter, failure, query, retry]);

  async function open(person: Person) {
    if (busy) return;
    setBusy(true);
    setCreateError(undefined);
    try {
      const conversation = await adapter.createConversation({ kind: "dm", peer_id: person.id });
      select(conversation, person);
    } catch (error) { failure(error); setCreateError(error); }
    finally { setBusy(false); }
  }

  return <Modal title="New direct message" close={() => { if (!busy) close(); }}>
    <label className="search-field">
      <span className="sr-only">Search employees by name</span>
      <input data-initial-focus value={query} maxLength={100} placeholder="Search employees by name"
        onChange={event => { setQuery(event.target.value); setResults(undefined); setSearchError(undefined); setCreateError(undefined); }} />
    </label>
    {searchError !== undefined ? <WorkspaceStatus error={searchError} retry={() => {
      setSearchError(undefined); setResults(undefined); setRetry(value => value + 1);
    }} /> : !results ? <WorkspaceStatus loading="Finding employees…" /> :
      results.length ? <ul className="dm-employee-list">{results.map(person => <li key={person.id}>
        <button type="button" disabled={busy} onClick={() => void open(person)}><Avatar person={person} />{person.name}{person.roles?.slice(0,1).map(role=><RoleBadge key={role.name} {...role} />)}</button>
      </li>)}</ul> : <p role="status">No eligible employees found.</p>}
    {busy && <p role="status">Opening direct message…</p>}
    {createError !== undefined && <WorkspaceStatus error={createError} />}
  </Modal>;
}
