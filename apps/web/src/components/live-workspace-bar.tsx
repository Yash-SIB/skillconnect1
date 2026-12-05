import { useState, type Ref } from "react";
import { type Conversation } from "@/lib/workspace/models";
import { Modal } from "./dialogs";
import { Icon } from "./icon";
import { Avatar, IconButton } from "./ui";

export function LiveWorkspaceBar({ conversations, choose, connection, signOut, signOutError, navigation, navigationButtonRef, callId, openPersonal, due }: {
  conversations: Conversation[];
  choose: (id: string) => void;
  connection: { label: string; active: boolean };
  signOut?: () => void;
  signOutError?: string;
  navigation: { expanded: boolean; toggle: () => void };
  navigationButtonRef: Ref<HTMLButtonElement>;
  callId?: string;
  openPersonal?: () => void;
  due?: number;
}) {
  return (
    <header className="topbar live-topbar">
      <div className="product">
        <IconButton ref={navigationButtonRef} icon="menu" className="mobile-menu" label="Toggle workspace navigation" aria-controls="workspace-sidebar" aria-expanded={navigation.expanded} onClick={navigation.toggle} />
        <strong>SkillConnect</strong>
      </div>
      <ConversationFinder key={callId} conversations={conversations} choose={choose} />
      <div className="live-account">
        <p className="workspace-connection" role="status" data-connected={connection.active}>{connection.label}</p>
        {openPersonal && <IconButton icon="book" label={due ? "My messages, " + due + " due reminders" : "My messages"}
          aria-haspopup="dialog" className={due ? "personal-due" : ""} onClick={openPersonal} />}
        {signOut && <button type="button" className="workspace-signout" onClick={signOut}>Sign out</button>}
        {signOutError && <p className="live-account-error" role="alert">{signOutError}</p>}
      </div>
    </header>
  );
}

function ConversationFinder({ conversations, choose }: { conversations: Conversation[]; choose: (id: string) => void }) {
  const [finding, setFinding] = useState(false);
  return <>
    <button type="button" className="global-search" disabled={!conversations.length} aria-haspopup="dialog" onClick={() => setFinding(true)}>
      <Icon name="search" /><span>Find a conversation</span>
    </button>
    {finding && <ConversationDirectory conversations={conversations} close={() => setFinding(false)} choose={(id) => {
      setFinding(false);
      choose(id);
    }} />}
  </>;
}

function ConversationDirectory({ conversations, choose, close }: {
  conversations: Conversation[]; choose: (id: string) => void; close: () => void;
}) {
  const [query, setQuery] = useState("");
  const term = query.trim().replace(/^#/, "").toLowerCase();
  const matches = conversations.filter(({ name }) => name.toLowerCase().includes(term));

  return <Modal title="Find a conversation" close={close}>
    <div className="search-field"><Icon name="search" />
      <input data-initial-focus type="search" placeholder="Channel name or teammate" aria-label="Filter your conversations" value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing && matches.length === 1) choose(matches[0].id);
        }} />
    </div>
    <div className="search-results">
      {matches.map((conversation) => <button key={conversation.id} type="button" onClick={() => choose(conversation.id)}>
        <span className="directory-item">
          {conversation.person ? <Avatar person={conversation.person} /> : <Icon name={conversation.private ? "lock" : "hash"} />}
          {conversation.name}
        </span>
        <Icon name="arrow" />
      </button>)}
      {!matches.length && <p role="status">No matching conversations.</p>}
    </div>
  </Modal>;
}
