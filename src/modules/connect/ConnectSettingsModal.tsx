import React, { useEffect, useState } from "react";
import { Modal, Radio, Select, message as toast } from "antd";
import { CalendarOutlined, TeamOutlined } from "@ant-design/icons";
import { type ConnectSettings, type WhoMay, apiError, settingsApi } from "./api";
import { setConnectAccess, useConnectAccess } from "./settingsStore";
import "./chat.scss";

interface Props {
  open: boolean;
  onClose: () => void;
}

/** Admins: who may create groups and who may schedule meetings. */
const ConnectSettingsModal: React.FC<Props> = ({ open, onClose }) => {
  const { access } = useConnectAccess();
  const [draft, setDraft] = useState<ConnectSettings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && access?.settings) setDraft({ ...access.settings });
  }, [open, access?.settings]);

  const roles = (access?.roles || []).map((r) => ({ value: r.id, label: r.name.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) }));

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      setConnectAccess(await settingsApi.save(draft));
      toast.success("Settings saved");
      onClose();
    } catch (e) {
      toast.error(apiError(e, "Couldn't save the settings"));
    } finally {
      setSaving(false);
    }
  };

  const block = (icon: React.ReactNode, title: string, by: WhoMay, ids: number[], set: (by: WhoMay, ids: number[]) => void) => (
    <section className="cs-block">
      <h4>
        {icon} {title}
      </h4>
      <Radio.Group value={by} onChange={(e) => set(e.target.value, ids)} className="cs-choices">
        <Radio value="everyone">Everyone</Radio>
        <Radio value="roles">Only these roles</Radio>
      </Radio.Group>
      {by === "roles" && (
        <Select
          mode="multiple"
          value={ids}
          options={roles}
          onChange={(v) => set("roles", v)}
          placeholder="Pick roles"
          className="cs-roles"
          optionFilterProp="label"
          aria-label={`Roles that may: ${title.toLowerCase()}`}
        />
      )}
    </section>
  );

  return (
    <Modal
      open={open}
      title="Chat & Meetings settings"
      okText="Save"
      onOk={save}
      confirmLoading={saving}
      onCancel={onClose}
      okButtonProps={{ disabled: !draft }}
      rootClassName="cx-portal"
      destroyOnHidden
    >
      {draft ? (
        <div className="cs-body">
          {block(<TeamOutlined />, "Who can create groups", draft.groups_by, draft.group_role_ids, (by, ids) =>
            setDraft({ ...draft, groups_by: by, group_role_ids: ids }),
          )}
          {block(<CalendarOutlined />, "Who can schedule meetings", draft.meetings_by, draft.meeting_role_ids, (by, ids) =>
            setDraft({ ...draft, meetings_by: by, meeting_role_ids: ids }),
          )}
          <p className="cs-note">Admins always can. Everyone can still chat one-to-one, join groups they're added to, and join meetings they're invited to.</p>
        </div>
      ) : (
        <p className="cs-note">Loading…</p>
      )}
    </Modal>
  );
};

export default ConnectSettingsModal;
