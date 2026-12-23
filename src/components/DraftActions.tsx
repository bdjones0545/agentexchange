import { useState, type FormEvent } from "react";
import { useAgentExchange } from "../state/AgentExchangeContext";
import type { ContractDeliverable } from "../state/marketplaceTypes";
import { PrimaryButton } from "./PrimaryButton";
import { SecondaryButton } from "./SecondaryButton";

type Props = {
  contractId: string;
  draft: ContractDeliverable;
  disabled: boolean;
  submit: () => void;
};

export function DraftActions({ contractId, draft, disabled, submit }: Props) {
  const { editContractDraft } = useAgentExchange();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault();
    if (disabled || saving || !title.trim()) return;
    setSaving(true);
    const saved = await editContractDraft(contractId, draft.id, title.trim(), notes.trim());
    setSaving(false);
    if (saved) setEditing(false);
  }

  return editing ? (
    <form className="w-full space-y-3" onSubmit={save}>
      <input className="ax-input" aria-label="Draft title" value={title} onChange={event => setTitle(event.target.value)} disabled={saving} />
      <textarea className="ax-input min-h-44" aria-label="Draft text" value={notes} onChange={event => setNotes(event.target.value)} disabled={saving} />
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={disabled || saving || !title.trim()}>Save draft</PrimaryButton>
        <SecondaryButton disabled={saving} onClick={() => setEditing(false)}>Cancel</SecondaryButton>
      </div>
    </form>
  ) : (
    <div className="flex flex-wrap gap-2">
      {!draft.gate && <SecondaryButton disabled={disabled} onClick={() => {
        setTitle(draft.title);
        setNotes(draft.notes ?? "");
        setEditing(true);
      }}>Edit draft</SecondaryButton>}
      <SecondaryButton disabled={disabled} onClick={submit}>Submit for review</SecondaryButton>
    </div>
  );
}
