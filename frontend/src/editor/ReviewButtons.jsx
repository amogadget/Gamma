// The buttons of a change where it is drawn (chat/noteReview.js; the diff
// itself is editor/mdDiff.js's in a note, markup/ReviewLayer.jsx's frame on
// a page): small icon buttons grouped in one pill at the right edge of its
// row or its frame, apart from the row's own tools, as Overleaf's
// suggestion card has them.
//
// - A suggestion (a person's edit made while they review, or an AI's): ✓
//   Accept and ✗ Reject, their tooltips naming who made it (a person by
//   username, the viewer as "you", an agent as the app names one; every
//   author of a block's steps) and when. When the note no longer says what
//   was written (`changedSince`: someone typed in it), the tooltips say so;
//   Reject then merges, as ever. Where the viewer may not decide it
//   (`decide` false: a page they set to Reading), the pill says who made it
//   instead, with no buttons.
// - The change a press on its row in the chat shows: Hide alone (an eye
//   struck through); its Undo stays on the chat's row.
//
// A Reject that stops says why in a small card under the buttons, with what
// rejecting anyway would write and the button that does it where it can be
// forced; an Accept that fails says why too. Both are the store's
// (`useRefusal`), so every place that draws the block, its row in the notes
// and its frame on a page, says it alike.
import React, { useState } from "react";
import { T, fmtMoment, t } from "../shared/i18n/i18n.js";
import { CheckIcon, EyeOffIcon, XIcon } from "../shared/ui/Icons";
import { changeKind, noteReview, useRefusal } from "../chat/noteReview.js";
import { namedAuthors } from "../chat/agents.js";
import { WordDiff } from "../chat/ApprovalShell";
import { refusalCopy, revertRefusal } from "../chat/aiRevert.js";

// How a Reject that stopped reads by the buttons: the chat row's words, and
// the diff of what rejecting anyway would write.
export const refusedOnBar = (err) => {
  const refusal = revertRefusal(err);
  const copy = refusalCopy(refusal, false);
  return { text: copy.text, force: copy.force || "", diff: refusal.preview?.diff || null };
};

// What a change did, each in three sentences: by others, by the viewer
// alone, by others and the viewer.
const DID = {
  edit: [T("Edited by {agent}"), T("Edited by you"), T("Edited by {agent} and you")],
  move: [T("Moved by {agent}"), T("Moved by you"), T("Moved by {agent} and you")],
  delete: [T("Deleted by {agent}"), T("Deleted by you"), T("Deleted by {agent} and you")],
  add: [T("Added by {agent}"), T("Added by you"), T("Added by {agent} and you")],
  // a placed block's properties: moved on its page, resized, restyled, redrawn
  changed: [T("Changed by {agent}"), T("Changed by you"), T("Changed by {agent} and you")],
  since: [T("Changed by {agent}, and edited since"), T("Changed by you, and edited since"),
    T("Changed by {agent} and you, and edited since")],
};

// A change's sentence of `did` (DID's), naming its authors.
function worded([others, yours, both], change) {
  const { you, others: agent } = namedAuthors(change.authors);
  return t(!you ? others : agent ? both : yours, { agent });
}

// Who made a change, by its kind (chat/noteReview.js noteChanges' type; a
// placed block's is "added" when one of its steps made it, else "changed").
export function changedBy(change) {
  switch (change.type) {
    case "edit": return worded(DID.edit, change);
    case "move": return worded(DID.move, change);
    case "delete": return worded(DID.delete, change);
    case "object": return worded(change.steps?.some((s) => changeKind(s) === "create") ? DID.add : DID.changed, change);
    default: return worded(DID.add, change);
  }
}

// The buttons' presses are not the row's or the page's, which would open an
// editor, start a drag or a stroke, or hide the shown change.
const stop = (e) => e.stopPropagation();

// `change`: chat/noteReview.js useNoteChange's; `blockId` the block it is
// drawn on (its own by default); `decide` whether the viewer may accept or
// reject it here.
export function ReviewButtons({ change, blockId = change.blockId, changedSince = false, decide = true }) {
  const [busy, setBusy] = useState(false);
  const refusal = useRefusal(blockId);
  // Accept and Reject resolve with why they stopped, which the store holds
  // and the card then shows (`refusal`); neither throws.
  const run = async (fn) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const reject = (force = false) => run(() => noteReview.rejectBlock(blockId, { force, refused: refusedOnBar }));
  const what = changedSince ? worded(DID.since, change) : changedBy(change);
  const who = [what, change.at ? fmtMoment(change.at) : ""].filter(Boolean).join(" · ");
  if (!decide && !change.shown) {
    return (
      <div className="reviewBtns reviewWho" role="note" aria-label={t("Suggestion")} title={who}
        onMouseDown={stop} onPointerDown={stop} onClick={stop} onDoubleClick={stop}>
        {what}
      </div>
    );
  }
  return (
    <div className="reviewBtns" role="group" aria-label={change.shown ? t("Change") : t("Suggestion")}
      data-guide="notes.review" onMouseDown={stop} onPointerDown={stop} onClick={stop} onDoubleClick={stop}>
      {change.shown ? (
        <button type="button" className="ctlBtn" title={t("Hide the change: {change}", { change: who })}
          aria-label={t("Hide the change")} onClick={() => noteReview.hide()}>
          <EyeOffIcon size={14} />
        </button>
      ) : <>
        <button type="button" className="ctlBtn reviewAccept" disabled={busy} title={t("Accept: {change}", { change: who })}
          aria-label={t("Accept")} onClick={() => run(() => noteReview.acceptBlock(blockId))}>
          <CheckIcon size={14} />
        </button>
        <button type="button" className="ctlBtn danger" disabled={busy} title={t("Reject: {change}", { change: who })}
          aria-label={t("Reject")} onClick={() => reject()}>
          <XIcon size={14} />
        </button>
      </>}
      {refusal ? (
        <div className="reviewRefusal" role="alert">
          <span>{refusal.text}</span>
          {refusal.diff?.length ? <WordDiff diff={refusal.diff} /> : null}
          <span className="reviewRefusalActions">
            {refusal.force ? (
              <button type="button" className="uiBtn sm" disabled={busy} onClick={() => reject(true)}>{refusal.force}</button>
            ) : null}
            <button type="button" className="uiBtn sm ghost" onClick={() => noteReview.clearRefusal(blockId)}>
              {refusal.force ? t("Keep it") : t("Dismiss")}
            </button>
          </span>
        </div>
      ) : null}
    </div>
  );
}
