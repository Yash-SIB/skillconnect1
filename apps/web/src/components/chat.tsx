import { messagePlainText } from "@/lib/rich-message";
import { Fragment, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";
 import { conversationLabel, type Conversation, type Message, type Panel } from "@/lib/workspace/models";
import { Icon, type IconName } from "./icon";
import { MessageContent } from "./message-content";
import { Avatar, IconButton } from "./ui";

import { HugeiconsIcon } from "@hugeicons/react";
import StarIcon from "@hugeicons/core-free-icons/StarIcon";

export function ChatHeader({ conversation, favorite = false, toggleFavorite, open, search, showMembers, titleRef, callControls, memberCount, openProfile, star }: {
  conversation: Conversation; favorite?: boolean; toggleFavorite?: () => void; open?: (panel: Panel) => void; search?: () => void;
  showMembers?: () => void;
  titleRef: React.Ref<HTMLHeadingElement>;
  callControls?: React.ReactNode;
  memberCount?: number;
  star?: { selected: boolean; disabled: boolean; toggle: () => void };
  openProfile?: (source: HTMLElement) => void;
}) {
  return (
    <header className="chat-header">
      <div className="chat-titlebar">
        <div className="chat-title">{conversation.person ? openProfile
          ? <button type="button" className="employee-author-link" aria-label={"View profile for " + conversation.name} onClick={event => openProfile(event.currentTarget)}><Avatar person={conversation.person} /></button>
          : <Avatar person={conversation.person} status={Boolean(open)} /> : <Icon name={conversation.private ? "lock" : "hash"} />}<h1 ref={titleRef} tabIndex={-1} title={conversation.name}>{conversation.name}</h1></div>
        {star && <button type="button" className={star.selected ? "icon-button favorite" : "icon-button"} title={star.selected ? "Unstar conversation" : "Star conversation"}
          aria-label="Star conversation" aria-pressed={star.selected} disabled={star.disabled} onClick={star.toggle}><HugeiconsIcon icon={StarIcon} size={20} aria-hidden /></button>}
        {toggleFavorite && <IconButton icon="star" label="Favorite conversation" aria-pressed={favorite} className={favorite ? "favorite" : ""} onClick={toggleFavorite} />}
        <div className="chat-actions">
          {callControls}
          {memberCount !== undefined && <span className="channel-member-count">{memberCount} {memberCount === 1 ? "member" : "members"}</span>}
          {showMembers && <IconButton icon="users" label="Conversation members" onClick={showMembers} />}
          {open && <>
            <IconButton icon="users" label="Conversation details" onClick={() => open("details")} />
            <IconButton icon="bell" label="Notifications" onClick={() => open("notifications")} />
          </>}
          {search && <IconButton icon="search" label="Search this conversation" onClick={search} />}
          {open && <IconButton icon="more" className="chat-more" label="More conversation details" onClick={() => open("details")} />}
        </div>
      </div>
      <div className="chat-tabs"><span><Icon name="chat" />Messages</span></div>
    </header>
  );
}

const cards: { panel: Panel; icon: IconName; title: string; detail: string; theme: string }[] = [
  { panel: "handbook", icon: "book", title: "Add company handbook", detail: "Give your team a place to start.", theme: "blue" },
  { panel: "welcome", icon: "chat", title: "Personalize welcome message", detail: "Say hello in your own words.", theme: "orange" },
  { panel: "invite", icon: "userPlus", title: "Invite teammates", detail: "Bring the team together.", theme: "yellow" },
];

function ChannelWelcome({ conversation, empty, open }: { conversation: Conversation; empty: boolean; open?: (panel: Panel) => void }) {
  return (
    <section className="welcome" aria-labelledby="welcome-title">
      <div className="welcome-banner">
        <div className="welcome-copy">
          <h2 id="welcome-title">Welcome to <span>{conversationLabel(conversation)}</span></h2>
          <p>{conversation.description || (!open && (conversation.private ? "Private channel for members of this conversation." : "Channel for sharing updates and having conversations."))}</p>
          {empty && <p className="welcome-prompt">Send the first message to start the conversation.</p>}
        </div>
        <div className="welcome-art" aria-hidden="true">
          <div className="orbit orbit-one" /><div className="orbit orbit-two" />
          <div className="art-tile art-blue"><Icon name="hash" /></div>
          <div className="art-tile art-orange"><Icon name="chat" /></div>
          <div className="art-tile art-yellow"><Icon name="spark" /></div>
          <i className="art-dot art-dot-one" /><i className="art-dot art-dot-two" />
        </div>
      </div>
      {open && <div className="welcome-cards">
        {cards.map(({ panel, icon, title, detail, theme }) => (
          <button type="button" key={panel} className={`welcome-card ${theme}`} onClick={() => open(panel)}>
            <span className="card-icon"><Icon name={icon} /></span>
            <Icon name="arrow" className="card-arrow" />
            <strong>{title}</strong>
            <small>{detail}</small>
          </button>
        ))}
      </div>}
    </section>
  );
}

export function MessageList({ conversation, messages, open, target, historyControl, live, visible = true, captureScroll, showBeginning, sentId, actions, edit, jump, unreadId, openProfile }: {
  conversation: Conversation; messages: Message[]; open?: (panel: Panel) => void; target?: { id: string }; historyControl?: React.ReactNode;
  live?: boolean; visible?: boolean; showBeginning?: boolean; sentId?: string;
  captureScroll?: React.Ref<() => void>;
  actions?: (message: Message) => React.ReactNode;
  edit?: (message: Message) => React.ReactNode;
  jump?: (id: string) => void;
  unreadId?: string;
  openProfile?: (id: string, source: HTMLElement) => void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const latest = messages.at(-1);
  const latestId = latest?.id;
  const lastFromProfile = latest?.author.id === "you";
  const firstId = messages[0]?.id;
  const follow = useRef(true);
  const lastScroll = useRef(0);
  const wasHidden = useRef(false);
  const previous = useRef<{ firstId?: string; latestId?: string; firstTop: number; sentId?: string }>(null);
  const empty = messages.length === 0;
  const byId = new Map(messages.map(message => [message.id, message]));
  const showWelcome = !conversation.person && (live ? showBeginning : open && (conversation.id === "general" || empty));

  useImperativeHandle(captureScroll, () => () => {
    const container = scroll.current;
    if (!container?.clientHeight) return;
    lastScroll.current = container.scrollTop;
    follow.current = container.scrollHeight - container.clientHeight - container.scrollTop < 64;
  }, []);

  useEffect(() => {
    const container = scroll.current;
    if (!container || live) return;

    const result = target && document.getElementById("message-" + target.id);
    if (result) {
      const offset = result.getBoundingClientRect().top - container.getBoundingClientRect().top;
      container.scrollTop += offset - (container.clientHeight - result.offsetHeight) / 2;
    } else if (latestId && (lastFromProfile || conversation.id !== "general")) {
      container.scrollTop = container.scrollHeight;
    }
  }, [conversation.id, latestId, lastFromProfile, live, target]);

  const targetPresent = target !== undefined && byId.has(target.id);
  useEffect(() => {
    const container = scroll.current;
    if (!live || !container || !container.clientHeight || !target || !targetPresent) return;
    const row = document.getElementById("message-" + target.id);
    if (!row || !container.contains(row)) return;
    follow.current = false;
    container.scrollTop += row.getBoundingClientRect().top - container.getBoundingClientRect().top
      - (container.clientHeight - row.offsetHeight) / 2;
  }, [live, target, targetPresent]);

  useLayoutEffect(() => {
    const container = scroll.current;
    if (!live || !container) return;
    if (!visible || !container.clientHeight) { wasHidden.current = true; return; }
    const restoring = wasHidden.current;
    if (restoring) {
      container.scrollTop = lastScroll.current;
      wasHidden.current = false;
    }

    const top = (id: string) => {
      const row = document.getElementById("message-" + id);
      return row && container.contains(row)
        ? row.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop
        : undefined;
    };
    const old = previous.current;
    const unchanged = restoring && old?.firstId === firstId && old?.latestId === latestId && old?.sentId === sentId;
    if (!unchanged && (follow.current || (sentId && sentId !== old?.sentId))) {
      container.scrollTop = container.scrollHeight;
      follow.current = true;
    } else if (!unchanged && old?.firstId) {
      const anchor = top(old.firstId);
      if (anchor !== undefined) container.scrollTop += anchor - old.firstTop;
    }
    previous.current = { firstId, latestId, firstTop: firstId ? (top(firstId) ?? 0) : 0, sentId };
    lastScroll.current = container.scrollTop;
  }, [firstId, latestId, live, sentId, showBeginning, visible]);

  return (
    <div className="timeline" ref={scroll} role="region" aria-label="Conversation history" tabIndex={0} onScroll={live ? (event) => {
      const { scrollHeight, clientHeight, scrollTop } = event.currentTarget;
      if (!clientHeight) return;
      lastScroll.current = scrollTop;
      follow.current = scrollHeight - clientHeight - scrollTop < 64;
    } : undefined}>
      <div className={`timeline-content ${empty ? "timeline-empty" : ""}`}>
        {showWelcome && <ChannelWelcome conversation={conversation} empty={empty} open={open} />}
        {!showWelcome && empty && (
          <section className="conversation-intro">
            {conversation.person && <Avatar person={conversation.person} />}
            <h2>{conversationLabel(conversation)}</h2>
            <p>{conversation.description ? conversation.description + " " : ""}Send a message to get started.</p>
          </section>
        )}
        <div className="message-stream">
          {historyControl}
          {!empty && open && <div className="date-line"><span>Today</span></div>}
          <div role="log" aria-label="Messages" className="message-log">
            {messages.map((message, index) => (
              <Fragment key={message.id}>
              {message.createdAt && dateLabel(message.createdAt) !== dateLabel(messages[index - 1]?.createdAt) &&
                <div className="date-line"><span>{dateLabel(message.createdAt)}</span></div>}
              {unreadId === message.id && <div className="date-line unread-line"><span>Unread from here</span></div>}
              <article id={"message-" + message.id} className={target?.id === message.id ? "message message-target" : "message"}>
                {openProfile && message.author.initials !== "?" ? <button type="button" className="employee-author-link"
                  aria-label={"View profile for " + message.author.name} onClick={event => openProfile(message.author.id, event.currentTarget)}><Avatar person={message.author} /></button>
                  : <Avatar person={message.author} />}
                <div className="message-body">
                  <div className="message-heading"><strong>{message.author.name}</strong>{message.createdAt
                    ? <time dateTime={message.createdAt}>{message.time}</time> : <span>{message.time}</span>}
                    {message.edited && !message.deleted && <small>Edited</small>}</div>
                  {message.deleted ? <p className="message-deleted">Message deleted</p> : <>
                    {message.parentId && jump && <button className="message-reference" type="button" onClick={() => jump(message.parentId!)}>
                      {(() => {
                        const parent = byId.get(message.parentId);
                        return !parent ? "View original message" : parent.deleted ? "Reply to a deleted message" : parent.author.name + " · " + messagePlainText(parent.text).slice(0, 100);
                      })()}
                    </button>}
                    {message.forwardedAuthor && <p className="message-forwarded">Forwarded from {message.forwardedAuthor}</p>}
                    {edit?.(message) ?? (message.text && <MessageContent text={message.text} />)}
                  </>}
                  {!!message.attachments?.length && (
                    <ul className="sent-attachments" aria-label="Attachment previews">
                      {message.attachments.map((name) => <li key={name}><Icon name="files" /><span>{name}<small>File name preview</small></span></li>)}
                    </ul>
                  )}
                  {actions?.(message)}
                </div>
              </article>
              </Fragment>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function dateLabel(iso?: string) {
  return iso ? new Date(iso).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : undefined;
}
