import { useEffect, useState, type FormEvent } from "react";
import type { ApiConversation, ChannelAction, ChannelSettings, ChannelVisibility } from "@/lib/api/models";
import type { Department } from "@/lib/api/administration";
import { ApiError } from "@/lib/api/client";
import type { createApiWorkspace } from "@/lib/workspace/api-adapter";
import type { Conversation, Person } from "@/lib/workspace/models";
import { Modal } from "./dialogs";
import { WorkspaceStatus } from "./workspace-status";

type Adapter = ReturnType<typeof createApiWorkspace>;

export function ChannelDirectory({ mode, adapter, close, select, failure, createScopes }: {
  mode: "create" | "browse"; adapter: Adapter; close: () => void; createScopes?: {workspace:boolean; departments:Department[]};
  select: (id: string) => void; failure: (error: unknown) => void;
}) {
  const [available, setAvailable] = useState<ApiConversation[]>();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (mode !== "browse") return;
    const request = new AbortController();
    adapter.discoverChannels(request.signal).then(setAvailable, issue => {
      if (!request.signal.aborted) { setError(issue); failure(issue); }
    });
    return () => request.abort();
  }, [adapter, failure, mode]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name")).trim().replace(/^#/, "").toLowerCase();
    if (name.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
      setError(new Error("Use letters, digits, and single hyphens. Channel names can have up to 64 characters."));
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const channel = await adapter.createConversation({
        kind: "channel", name, department_id: String(data.get("department") ?? "") || undefined, description: String(data.get("description") ?? ""), visibility: data.get("visibility") as ChannelVisibility,
      });
      select(channel.id);
    } catch (issue) {
      failure(issue);
      setError(issue instanceof ApiError && issue.status === 409 ? new Error("A channel with that name already exists in this workspace.") : issue);
    } finally { setBusy(false); }
  }

  async function join(id: string) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try { await adapter.changeChannel(id, "join"); select(id); }
    catch (issue) { failure(issue); setError(issue); }
    finally { setBusy(false); }
  }

  return <Modal title={mode === "create" ? "Create channel" : "Browse public channels"} close={close}>
    {mode === "create" ? <form className="channel-form" onSubmit={create}>
      <label>Channel name<input name="name" placeholder="engineering" maxLength={65} required data-initial-focus /></label>
      <label>Description<textarea name="description" rows={2} maxLength={500} /></label>
      {createScopes && createScopes.departments.length > 0 && <label>Department<select name="department" required={!createScopes.workspace}>
        {createScopes.workspace && <option value="">Workspace</option>}
        {createScopes.departments.map(department => <option key={department.id} value={department.id}>{department.name}</option>)}
      </select></label>}
      <label>Visibility<select name="visibility" defaultValue="private">
        <option value="private">Private · invited members</option>
        <option value="public">Public · authorized workspace employees</option>
      </select></label>
      <button className="primary-button" disabled={busy}>{busy ? "Creating…" : "Create channel"}</button>
    </form> : available ? <ul className="channel-list">
      {available.map(channel => channel.kind === "channel" && <li key={channel.id}>
        <span><strong>#{channel.name}</strong>{channel.description && <small>{channel.description}</small>}</span>
        <button className="secondary-button" disabled={busy} onClick={() => void join(channel.id)}>Join channel</button>
      </li>)}
      {!available.length && <li>No public channels to join.</li>}
    </ul> : !error && <WorkspaceStatus loading="Loading public channels…" />}
    {error instanceof Error && !(error instanceof ApiError) ? <p role="alert">{error.message}</p> : Boolean(error) && <WorkspaceStatus error={error} />}
  </Modal>;
}

export function ChannelMemberControls({ id, members, adapter, changed, left, failure, archive, updateChannel, channel }: {
  id: string; members: Person[]; adapter: Adapter; changed: () => Promise<void>; left: () => void; archive?: () => Promise<void>;
  updateChannel?: (name:string,description:string)=>Promise<void>; channel:Conversation;
  failure: (error: unknown) => void;
}) {
  const [settings, setSettings] = useState<ChannelSettings>();
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    const request = new AbortController();
    adapter.channelSettings(id, request.signal).then(setSettings, issue => {
      if (!request.signal.aborted) { setError(issue); failure(issue); }
    });
    return () => request.abort();
  }, [adapter, id, failure]);

  async function change(action: ChannelAction, employee?: string) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await adapter.changeChannel(id, action, employee);
      if (action === "leave") { left(); return; }
      setTarget("");
      await Promise.all([adapter.channelSettings(id).then(setSettings), changed()]);
    } catch (issue) { setError(issue); failure(issue); }
    finally { setBusy(false); }
  }

  return <section className="channel-management" aria-label="Manage channel membership">
    {settings?.can_manage && <>
      <form className="channel-form" onSubmit={event => { event.preventDefault(); if (target) void change("add", target); }}>
        <label>Add workspace employee<select aria-label="Workspace employee" value={target} onChange={event => setTarget(event.target.value)}>
          <option value="">Choose an employee</option>
          {settings.employees.map(person => <option key={person.id} value={person.id}>{person.display_name}</option>)}
        </select></label>
        <button className="primary-button" disabled={busy || !target}>Add member</button>
      </form>
      <ul className="channel-list">{members.filter(member => member.id !== settings.creator_id).map(member =>
        <li key={member.id}><span>{member.name}</span><button type="button" className="secondary-button"
          aria-label={"Remove " + member.name} disabled={busy} onClick={() => void change("remove", member.id)}>Remove</button></li>)}</ul>
    </>}
    {updateChannel && <details><summary>Edit channel details</summary>
      <form className="channel-form" onSubmit={event=>{
        event.preventDefault();
        const data=new FormData(event.currentTarget);
        setBusy(true);setError(undefined);
        void updateChannel(String(data.get("name")),String(data.get("description"))).catch(issue=>{setError(issue);failure(issue);}).finally(()=>setBusy(false));
      }}>
        <label>Name<input name="name" defaultValue={channel.name} maxLength={64} required /></label>
        <label>Description<textarea name="description" defaultValue={channel.description} maxLength={500} /></label>
        <button className="primary-button" disabled={busy}>Save channel details</button>
      </form>
    </details>}
    {archive && <button type="button" className="secondary-button" disabled={busy} onClick={()=>{
      if(!window.confirm("Archive this channel? Message history will remain available to authorized members."))return;
      setBusy(true);
      void archive().catch(issue=>{setError(issue);failure(issue);}).finally(()=>setBusy(false));
    }}>Archive channel</button>}
    {settings?.can_leave && <button type="button" className="secondary-button" disabled={busy} onClick={() => void change("leave")}>Leave channel</button>}
    {Boolean(error) && <WorkspaceStatus error={error} />}
  </section>;
}
