"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon, TRASH_PATH } from "@/components/Icon";

export function DeleteCampaign({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function del() {
    if (!confirm("Ștergi campania? Pozele artistului rămân salvate.")) return;
    setBusy(true);
    const res = await fetch(`/api/campaigns/${id}`, { method: "DELETE" });
    if (res.ok) {
      router.push("/campaigns");
      router.refresh();
    } else {
      setBusy(false);
      alert((await res.json().catch(() => null))?.error ?? "Ștergerea a eșuat");
    }
  }
  return (
    <button type="button" className="btn btn-sm btn-ghost-danger" onClick={del} disabled={busy}>
      <Icon d={TRASH_PATH} size={15} /> {busy ? "Se șterge…" : "Șterge"}
    </button>
  );
}
