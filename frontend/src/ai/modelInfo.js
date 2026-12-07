// What the server knows of one model (GET /api/ai/model-info: its context
// window, the reasoning-effort levels it takes, its service tiers, whether
// it reads pictures), read from the provider's own model listing, else the
// public models.dev catalog; any field no source knows is null, since
// nothing is guessed from the name. The chat reads it for its model (the
// context gauge, the model chip's effort and speed), App for the
// translation's requests, to send the effort Settings › Language &
// translation shows (chat/modelPrefs.js sentEffort); one cache serves both,
// so a chat and a translation on the same model ask once. The pane reads
// the same answer through its own store (settingsReads.js modelInfoOf).
import { useEffect, useState } from "react";
import { API, apiJson } from "../shared/lib/utils";

const infos = new Map(); // model id → Promise<info | null>, once per page load

// The model's info, null while it is on its way, after a failed read (the
// next use asks again), or with no `modelId`.
export function useModelInfo(modelId) {
  const [known, setKnown] = useState({ id: "", info: null });
  useEffect(() => {
    if (!modelId) return undefined;
    if (!infos.has(modelId)) {
      infos.set(modelId, apiJson(`${API}/ai/model-info?model=${encodeURIComponent(modelId)}`)
        .catch(() => { infos.delete(modelId); return null; }));
    }
    let live = true;
    infos.get(modelId).then((info) => { if (live) setKnown({ id: modelId, info }); });
    return () => { live = false; };
  }, [modelId]);
  return known.id === modelId ? known.info : null;
}
