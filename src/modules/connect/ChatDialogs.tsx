import React, { useEffect, useMemo, useState } from "react";
import { Drawer, Dropdown, Modal, Switch, message as toast } from "antd";
import {
  CheckOutlined,
  CrownOutlined,
  EditOutlined,
  EllipsisOutlined,
  LogoutOutlined,
  MessageOutlined,
  SearchOutlined,
  TeamOutlined,
  UserAddOutlined,
  UserDeleteOutlined,
} from "@ant-design/icons";
import { type ChatDetail, type ChatPerson, apiError, chatApi } from "./api";
import { Avatar, PRESENCE_TEXT } from "./ChatBits";
import { useLive } from "./live";

const matchPerson = (p: { name: string; designation?: string | null; department?: string | null; email?: string }, q: string) =>
  !q || [p.name, p.designation, p.department, p.email].some((v) => v && v.toLowerCase().includes(q.toLowerCase()));

/** A searchable list of colleagues, single or multiple choice. */
const PeoplePicker: React.FC<{
  people: ChatPerson[];
  selected?: Set<number>;
  onPick: (p: ChatPerson) => void;
  exclude?: Set<number>;
  autoFocus?: boolean;
}> = ({ people, selected, onPick, exclude, autoFocus }) => {
  const live = useLive();
  const [q, setQ] = useState("");
  const list = people.filter((p) => !p.is_me && !exclude?.has(p.id) && matchPerson(p, q));
  return (
    <div className="cx-pick">
      <label className="cx-search">
        <SearchOutlined />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, role or department" autoFocus={autoFocus} aria-label="Search people" />
      </label>
      <ul className="cx-pick-list">
        {list.map((p) => {
          const on = selected?.has(p.id);
          const pres = live.presenceOf(p.id);
          return (
            <li key={p.id}>
              <button type="button" className={on ? "on" : undefined} onClick={() => onPick(p)} aria-pressed={selected ? !!on : undefined}>
                <Avatar name={p.name} id={p.id} presence={pres} />
                <span className="cx-pick-text">
                  <b>{p.name}</b>
                  <em>{[p.designation, p.department].filter(Boolean).join(" · ") || p.email}</em>
                </span>
                {selected ? <span className={`cx-check${on ? " on" : ""}`}>{on && <CheckOutlined />}</span> : <span className={`cx-pres ${pres}`}>{PRESENCE_TEXT[pres]}</span>}
              </button>
            </li>
          );
        })}
        {!list.length && <li className="cx-pick-empty">{people.length <= 1 ? "You're the only one in your company so far. Add colleagues under Users, and they can chat straight away." : "No one matches that search."}</li>}
      </ul>
    </div>
  );
};

/** Start a 1-to-1 chat or make a group. */
export const NewChatModal: React.FC<{
  open: boolean;
  mode: "person" | "group";
  people: ChatPerson[];
  onClose: () => void;
  onOpened: (c: ChatDetail) => void;
  /** An Admin's setting may keep groups to some roles. */
  allowGroups?: boolean;
}> = ({ open, mode: wantedMode, people, onClose, onOpened, allowGroups = true }) => {
  const startMode = allowGroups ? wantedMode : "person";
  const [mode, setMode] = useState(startMode);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setMode(startMode);
      setTitle("");
      setDescription("");
      setChosen(new Set());
    }
  }, [open, startMode]);

  const openWith = async (p: ChatPerson) => {
    setBusy(true);
    try {
      onOpened(await chatApi.openDirect(p.id));
    } catch (e) {
      toast.error(apiError(e, "Couldn't open that chat"));
    } finally {
      setBusy(false);
    }
  };
  const create = async () => {
    if (!title.trim()) return toast.error("Give the group a name");
    if (!chosen.size) return toast.error("Pick at least one person");
    setBusy(true);
    try {
      onOpened(await chatApi.createGroup({ title: title.trim(), description: description.trim() || undefined, member_ids: [...chosen] }));
      toast.success("Group created");
    } catch (e) {
      toast.error(apiError(e, "Couldn't create the group"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onCancel={onClose} footer={null} width={520} destroyOnHidden title={null} rootClassName="cx-portal cx-modal" centered>
      <div className="cx-modal-head">
        <span className="cx-modal-icon">{mode === "group" ? <TeamOutlined /> : <MessageOutlined />}</span>
        <div>
          <h2>{mode === "group" ? "New group" : "New chat"}</h2>
          <p>{mode === "group" ? "Chat with several colleagues at once." : "Pick a colleague to chat with."}</p>
        </div>
      </div>
      {allowGroups && (
        <div className="cx-seg" role="tablist">
          <button type="button" role="tab" aria-selected={mode === "person"} className={mode === "person" ? "on" : undefined} onClick={() => setMode("person")}>
            <MessageOutlined /> Person
          </button>
          <button type="button" role="tab" aria-selected={mode === "group"} className={mode === "group" ? "on" : undefined} onClick={() => setMode("group")}>
            <TeamOutlined /> Group
          </button>
        </div>
      )}
      {mode === "person" ? (
        <PeoplePicker people={people} onPick={(p) => !busy && openWith(p)} autoFocus />
      ) : (
        <div className="cx-group-form">
          <label className="cx-field">
            <span>Group name</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="e.g. Sales team, Pune warehouse" autoFocus />
          </label>
          <label className="cx-field">
            <span>
              What it's for <em>(optional)</em>
            </span>
            <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} placeholder="e.g. Rates, stock and delivery questions" />
          </label>
          <div className="cx-field">
            <span>
              People <em>{chosen.size ? `${chosen.size} picked` : ""}</em>
            </span>
            <PeoplePicker
              people={people}
              selected={chosen}
              onPick={(p) =>
                setChosen((cur) => {
                  const next = new Set(cur);
                  if (next.has(p.id)) next.delete(p.id);
                  else next.add(p.id);
                  return next;
                })
              }
            />
          </div>
          <div className="cx-modal-foot">
            <button type="button" className="cx-btn" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="cx-btn primary" onClick={create} disabled={busy || !title.trim() || !chosen.size}>
              <TeamOutlined /> Create group
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
};

const ROLE_TEXT: Record<string, string> = { OWNER: "Owner", ADMIN: "Group admin", MEMBER: "" };

/** Who's in the chat, and (for groups) rename, add, remove, admins and leave. */
export const ChatInfoDrawer: React.FC<{
  open: boolean;
  conv: ChatDetail | null;
  people: ChatPerson[];
  onClose: () => void;
  onChanged: (c: ChatDetail) => void;
  onLeft: (id: number) => void;
  onMessage: (userId: number) => void;
}> = ({ open, conv, people, onClose, onChanged, onLeft, onMessage }) => {
  const live = useLive();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setEditing(false);
    setAdding(false);
    setChosen(new Set());
    setTitle(conv?.title || "");
    setDescription(conv?.description || "");
  }, [conv?.id, open, conv?.title, conv?.description]);
  const inGroup = useMemo(() => new Set(conv?.members.map((m) => m.user_id) || []), [conv?.members]);
  if (!conv) return null;
  const group = conv.kind === "GROUP";

  const run = async (fn: () => Promise<any>, ok?: string) => {
    setBusy(true);
    try {
      const r = await fn();
      if (r && typeof r === "object" && "id" in r) onChanged(r as ChatDetail);
      if (ok) toast.success(ok);
      return true;
    } catch (e) {
      toast.error(apiError(e, "Couldn't do that"));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const leave = () =>
    Modal.confirm({
      title: `Leave ${conv.title}?`,
      content: "You'll stop getting its messages and it leaves your chats list. Someone in the group can add you back.",
      okText: "Leave group",
      okButtonProps: { danger: true },
      onOk: async () => {
        const me = conv.members.find((m) => m.is_me);
        if (!me) return;
        try {
          await chatApi.removeMember(conv.id, me.user_id);
          toast.success("You left the group");
          onLeft(conv.id);
        } catch (e) {
          toast.error(apiError(e, "Couldn't leave the group"));
        }
      },
    });

  const pref = (key: "pinned" | "muted", value: boolean) =>
    run(async () => {
      const p = await chatApi.setPrefs(conv.id, { [key]: value });
      onChanged({ ...conv, ...p });
    });

  const other = conv.other;
  const otherPres = other ? live.presenceOf(other.id) : "offline";

  return (
    <Drawer open={open} onClose={onClose} size="min(420px, 100vw)" title={null} rootClassName="cx-portal cx-drawer" destroyOnHidden>
      <div className="cx-info">
        <div className="cx-info-head">
          <Avatar name={conv.title} id={other?.id} group={group} color={conv.color} presence={other ? otherPres : null} size="lg" />
          {editing ? (
            <form
              className="cx-info-edit"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await run(() => chatApi.updateGroup(conv.id, { title: title.trim(), description: description.trim() }), "Saved")) setEditing(false);
              }}
            >
              <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} aria-label="Group name" autoFocus />
              <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} placeholder="What it's for" aria-label="Group description" />
              <div>
                <button type="button" className="cx-btn sm" onClick={() => setEditing(false)}>
                  Cancel
                </button>
                <button type="submit" className="cx-btn primary sm" disabled={busy || !title.trim()}>
                  Save
                </button>
              </div>
            </form>
          ) : (
            <>
              <h2>
                {conv.title}
                {group && conv.can.run_group && (
                  <button type="button" className="cx-icon-btn sm" onClick={() => setEditing(true)} aria-label="Rename group">
                    <EditOutlined />
                  </button>
                )}
              </h2>
              <p>{group ? conv.description || `${conv.members.length} people` : [other?.designation, PRESENCE_TEXT[otherPres]].filter(Boolean).join(" · ")}</p>
            </>
          )}
        </div>

        {conv.as_admin && <div className="cx-note">You're reading this chat as an Admin. You're not in it, so you can't write here.</div>}

        {!conv.as_admin && (
          <div className="cx-info-card">
            <label className="cx-info-row">
              <span>
                <b>Pin to top</b>
                <em>Keep this chat at the top of your list</em>
              </span>
              <Switch checked={conv.pinned} onChange={(v) => pref("pinned", v)} disabled={busy} />
            </label>
            <label className="cx-info-row">
              <span>
                <b>Mute</b>
                <em>No sound, pop-up or badge for this chat</em>
              </span>
              <Switch checked={conv.muted} onChange={(v) => pref("muted", v)} disabled={busy} />
            </label>
          </div>
        )}

        {group && (
          <div className="cx-info-block">
            <div className="cx-info-block-head">
              <h3>{conv.members.length} people</h3>
              {conv.can.run_group && !adding && (
                <button type="button" className="cx-btn sm" onClick={() => setAdding(true)}>
                  <UserAddOutlined /> Add people
                </button>
              )}
            </div>
            {adding ? (
              <>
                <PeoplePicker
                  people={people}
                  exclude={inGroup}
                  selected={chosen}
                  onPick={(p) =>
                    setChosen((cur) => {
                      const next = new Set(cur);
                      if (next.has(p.id)) next.delete(p.id);
                      else next.add(p.id);
                      return next;
                    })
                  }
                  autoFocus
                />
                <div className="cx-modal-foot">
                  <button type="button" className="cx-btn sm" onClick={() => (setAdding(false), setChosen(new Set()))}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="cx-btn primary sm"
                    disabled={busy || !chosen.size}
                    onClick={async () => {
                      if (await run(() => chatApi.addMembers(conv.id, [...chosen]), "Added")) {
                        setAdding(false);
                        setChosen(new Set());
                      }
                    }}
                  >
                    Add {chosen.size || ""}
                  </button>
                </div>
              </>
            ) : (
              <ul className="cx-members">
                {conv.members.map((m) => {
                  const pres = live.presenceOf(m.user_id);
                  const items = [
                    !m.is_me ? { key: "msg", icon: <MessageOutlined />, label: "Message", onClick: () => onMessage(m.user_id) } : null,
                    conv.can.run_group && !m.is_me && m.role === "MEMBER" ? { key: "admin", icon: <CrownOutlined />, label: "Make group admin", onClick: () => run(() => chatApi.setRole(conv.id, m.user_id, "ADMIN"), "Done") } : null,
                    conv.can.run_group && !m.is_me && m.role === "ADMIN" ? { key: "member", icon: <CrownOutlined />, label: "Remove as admin", onClick: () => run(() => chatApi.setRole(conv.id, m.user_id, "MEMBER"), "Done") } : null,
                    conv.can.run_group && !m.is_me && (m.role !== "OWNER" || conv.can.delete_any)
                      ? {
                          key: "remove",
                          icon: <UserDeleteOutlined />,
                          label: "Remove from group",
                          danger: true,
                          onClick: () =>
                            Modal.confirm({
                              title: `Remove ${m.name}?`,
                              content: "They'll stop getting this group's messages.",
                              okText: "Remove",
                              okButtonProps: { danger: true },
                              onOk: () => run(() => chatApi.removeMember(conv.id, m.user_id), "Removed"),
                            }),
                        }
                      : null,
                  ].filter(Boolean) as any[];
                  return (
                    <li key={m.user_id}>
                      <Avatar name={m.name} id={m.user_id} presence={pres} />
                      <span className="cx-pick-text">
                        <b>
                          {m.name}
                          {m.is_me ? " (you)" : ""}
                        </b>
                        <em>{[ROLE_TEXT[m.role], m.designation, m.active ? PRESENCE_TEXT[pres] : "Account switched off"].filter(Boolean).join(" · ")}</em>
                      </span>
                      {items.length > 0 && (
                        <Dropdown trigger={["click"]} menu={{ items }} placement="bottomRight">
                          <button type="button" className="cx-icon-btn sm" aria-label={`Options for ${m.name}`}>
                            <EllipsisOutlined />
                          </button>
                        </Dropdown>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {group && conv.can.leave && (
          <button type="button" className="cx-btn danger block" onClick={leave}>
            <LogoutOutlined /> Leave group
          </button>
        )}
      </div>
    </Drawer>
  );
};
