// Share this page — or this folder — the popover under the page header's
// link button (the folder view's, for a folder), like the account menu: it
// hangs off its button (App wraps it in a `data-popover="share"` anchor, so
// the topbar's outside-click / Escape rules close it) and is built from the
// settings kit like the workspace Manage dialog. Top to bottom: Link (before
// a share exists, one line and a Share button; after, the address with Copy
// link and Stop sharing, confirmed inline), then — only once shared — Who has
// access (the invite box, you, the workspace's members in a shared
// workspace, the invited people) and General access; then Gamma Cloud and
// the Citation. State is the server's share settings (docs/dev/api.md
// "Shares"): every change saves at once; the link itself only changes on
// Stop. `target` says what is shared — {kind: "page", title} or {kind:
// "folder", id, name} (`name` its path) — and only the words differ: a
// folder share reaches every page filed in the folder, now and later, so its
// edit wording says so.
//
// Nothing is shared by opening the popover: Share creates the share as
// Signed in · View (NEW_SHARE), a link any account here can read — never
// anyone-with-the-link until that tile is picked.
//
// Access is pictured, not described: three tiles say who may open the link
// (Anyone / Signed in / Invited only, the same glyphs the read-only view's
// badge uses) and one View / Edit toggle says what they may do (disabled
// under Invited only, where it grants nothing); the one-line summary under
// them is the only prose. Invited people carry their own View / Edit toggle
// on top, whatever the tiles say.
//
// People with no account here (`cloudInvites`, docs/dev/api.md "Shares"): on
// a server that invites by e-mail, Who has access's This server / E-mail
// switch turns the invite box into an e-mail field. The mail's link makes
// them a Gamma Cloud account or signs them in with theirs, and only that link
// lets them in, even someone already here; until they accept, their
// invitation waits, tagged invited, with its own View / Edit toggle, a resend
// and a withdraw. These rows reach the share's managers only: nobody else's
// settings carry the addresses.
// An invitation by Gamma Cloud username, which the API still takes,
// waits tagged pending until that account's first sign-in. Someone who
// signed in from the link with nothing to admit them asked to join instead:
// their request heads the list (the manager's view only) with Approve — a
// pending invitation to view — and Decline.
//
// A page share's link opens the pages inside its page as well, so the
// summaries count them (`pages_inside`), and a page another link opens from
// around it (a page it is inside, a folder its top is filed in: the
// settings' `via`) says so under its Link row (shareReach.viaLine), shared
// itself or not.
//
// Gamma Cloud (PublishSection, docs/dev/mirror.md "Publishing"): on a server
// with cloud sign-in, a page can also be published to the share host, so its
// link works while this computer is off. Not published: one sentence and a
// Publish button (the hint counting the plan's published pages when it caps
// them; the cap's refusal links to the account page), or the reason it
// cannot be (with the link action when the account has no Gamma Cloud
// identity). Published: the cloud link — the page's pretty address on its
// page host, the token link in the hover title — with Copy and Unpublish
// (confirmed inline), the publication's state line (the sync pill's reading,
// mirrorState) with a Sync-now button, and the cloud share's access as the
// same tiles + View / Edit toggle. The pages inside a page go with its
// publication and count against the plan, which the section says before and
// in the cap's refusal (`going`); a page that goes there inside a published
// page (`carried_by`) shows that page's link opened on it, the state line and
// Leave out, and one left out (`left_out_of`) says so by its Publish button.
// Pages the plan has no room for wait, named once on the state's line
// (`status.capped`). App owns the data
// (GET/POST/DELETE /api/pages/{id}/publish) and polls it while open.
import React from "react";
import { Empty, PersonRow, Row, Section, Segmented } from "../settings/SettingsKit";
import { IconChoices } from "../settings/DialogKit";
import { AccountPicker } from "../settings/AccountPicker";
import { EmailInviteButtons, looksLikeEmail, useAccounts } from "../settings/SettingsWorkspace";
import { mirrorState } from "../collaboration/MirrorPopover";
import { viaLine } from "./shareReach.js";
import { T, t, tn } from "../shared/i18n/i18n.js";
import { nativeHost } from "../shared/lib/host.js";
import {
  AlertCircleIcon, CheckIcon, CloudIcon, CloudOffIcon, CloudUploadIcon, ExternalLinkIcon, EyeIcon, GlobeIcon,
  LinkIcon, MailIcon, PenIcon, RefreshIcon, ShareIcon, ShieldIcon, Trash2Icon, UnlinkIcon, UserIcon, UsersIcon,
  XIcon,
} from "../shared/ui/Icons";
import { Popover } from "../shared/ui/Surfaces";
import { IconSwap, MorphText, Reveal } from "../shared/ui/MotionWidgets";

const ROLE_SEGMENTS = {
  page: [
    ["view", t("View"), EyeIcon, t("Can read the page and the pages inside it")],
    ["edit", t("Edit"), PenIcon, t("Can edit the notes and highlights of this page and the pages inside it, and make pages inside it — never other pages or any page's settings")],
  ],
  folder: [
    ["view", t("View"), EyeIcon, t("Can read every page in the folder")],
    ["edit", t("Edit"), PenIcon, t("Can edit the notes and highlights of every page in this folder, now and later — never other pages or any page's settings")],
  ],
};

const AUDIENCE_TILES = [
  { value: "anyone", label: T("Anyone"), hint: T("with the link"), Icon: GlobeIcon },
  { value: "users", label: T("Signed in"), hint: T("any account here"), Icon: UsersIcon },
  { value: "list", label: T("Invited only"), hint: T("the people above"), Icon: ShieldIcon },
];

// Whom the invite box names: an account on this server, or an e-mail address
// (Who has access's switch, while this server invites by e-mail).
const INVITE_VIA = [
  ["local", t("This server"), null, t("Invite an account on this server")],
  ["email", t("E-mail"), null,
    t("Invite someone by e-mail: they need no account here, and join once they accept the mailed link")],
];

// The cloud share's tiles: the same three, their hints in the share host's terms.
const CLOUD_AUDIENCE_TILES = [
  AUDIENCE_TILES[0],
  { ...AUDIENCE_TILES[1], hint: T("any Gamma Cloud account") },
  { ...AUDIENCE_TILES[2], hint: T("people invited there") },
];

// The refusal publish.py answers for an account without a Gamma Cloud identity,
// compared against the server's text, so it stays untranslated.
const PUBLISH_SIGN_IN = T("Sign in with Gamma Cloud to publish.");

// A tile pick as a settings patch: opening a link up to everyone never
// silently makes it editable.
const audiencePatch = (audience) => (audience === "anyone" ? { audience, role: "view" } : { audience });

// What Share makes: a link any account here can read, until a tile says otherwise.
const NEW_SHARE = { audience: "users", role: "view" };

// The one sentence that says what the tiles + toggle add up to. The cloud
// share (`cloud`) has no people list here: its invitations live on the
// share host.
// A page's link opens the pages inside it too (`pages_inside`), which the
// sentence counts; one another link opens as well (`via`) is not said to
// be closed to everyone else.
function accessSummary(settings, kind, cloud = false) {
  const invited = (settings.users || []).length > 0;
  const inside = kind === "page" ? settings.pages_inside || 0 : 0;
  const who = settings.audience === "anyone" ? t("Anyone with the link") : settings.audience === "users" ? t("Anyone signed in") : null;
  if (!who && cloud) return invited ? t("Only the people invited there can open it.") : t("Nobody can open it until you invite someone.");
  if (!who) {
    if (kind === "folder") return t("Only the people above can open this folder's pages; the link does nothing for anyone else.");
    if (!cloud && settings.via?.length) return t("Only the people above can open it through this link; the other link above still opens it.");
    return inside
      ? tn("Only the people above can open this page and the {n} page inside it; the link does nothing for anyone else.",
        "Only the people above can open this page and the {n} pages inside it; the link does nothing for anyone else.", inside)
      : t("Only the people above can open this page; the link does nothing for anyone else.");
  }
  const verb = settings.role === "edit" ? t("edit") : t("read");
  const access = invited ? t("; invited people keep their own access") : "";
  if (kind === "folder") return t("{who} can {verb} every page in this folder{access}.", { who, verb, access });
  return inside
    ? tn("{who} can {verb} this page and the {n} page inside it{access}.", "{who} can {verb} this page and the {n} pages inside it{access}.",
      inside, { who, verb, access })
    : t("{who} can {verb} this page{access}.", { who, verb, access });
}

// Under the Link row: the other link that opens this page (shareReach.viaLine).
function ViaLine({ via }) {
  const line = viaLine(via);
  return line ? <div className="settingsPaneHint shareVia" data-share-via="">{line}</div> : null;
}

// That sentence under the tiles, amber when the link is editable without
// sign-in; `saving` stands in while a change is on its way.
function AccessSummary({ settings, kind, cloud = false, saving = false }) {
  const openEdit = settings.audience === "anyone" && settings.role === "edit";
  return (
    <div className={`settingsPaneHint shareSummary ${openEdit ? "shareWarn" : ""}`}>
      {openEdit ? <AlertCircleIcon size={14} /> : null}
      <span>
        {saving ? t("Saving…") : accessSummary(settings, kind, cloud)}
        {openEdit && !saving ? t(" No sign-in needed; edits are recorded under a name they choose.") : ""}
      </span>
    </div>
  );
}

function CopyLinkButton({ url, copied, onCopy, primary = false }) {
  return (
    <button type="button" className={`uiBtn sm ${copied ? "on" : primary ? "primary" : ""}`} onClick={onCopy} title={url}>
      <IconSwap swap={!!copied} from={<LinkIcon size={14} />} to={<CheckIcon size={14} />} />
      <MorphText>{copied ? t("Copied") : t("Copy link")}</MorphText>
    </button>
  );
}

// Invite, on top of the people: an account from the directory, invited to
// view (the toggle on their row changes it), additive to general access.
// Enter on a picked name invites; the box empties for the next one. `via`
// "email" makes it an e-mail field (`onInviteEmail`), invited to view as well.
function ShareInvite({ exclude, via, onInvite, onInviteEmail }) {
  const accounts = useAccounts();
  const [username, setUsername] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [round, setRound] = React.useState(0); // remounts the field empty after each invitation
  const [busy, setBusy] = React.useState(false);
  const byEmail = via === "email";
  const who = byEmail ? (looksLikeEmail(email) ? email.trim() : "") : username;
  async function submit() {
    if (!who || busy) return;
    setBusy(true);
    const ok = await (byEmail ? onInviteEmail(who) : onInvite(who, "view"));
    setBusy(false);
    if (ok !== false) { setUsername(""); setEmail(""); setRound((n) => n + 1); }
  }
  return (
    <div
      className="shareInvite"
      // the picker's own Enter picks the first match; the next Enter invites
      onKeyDown={(event) => { if (event.key === "Enter" && !event.defaultPrevented && who) { event.preventDefault(); submit(); } }}
    >
      {byEmail ? (
        <input
          key={round} className="aiKeyInput" type="email" spellCheck={false} autoComplete="off" autoCapitalize="none"
          autoCorrect="off" autoFocus placeholder="name@example.org" aria-label={t("E-mail address")}
          value={email} onChange={(event) => setEmail(event.target.value)}
        />
      ) : (
        <AccountPicker
          key={round} accounts={accounts} exclude={exclude} value={username} onChange={setUsername}
          placeholder={t("Invite people by name…")} autoFocus={round > 0} compact
        />
      )}
      <button type="button" className="uiBtn sm primary" disabled={!who || busy} onClick={submit}>{t("Invite")}</button>
    </div>
  );
}

// The Link section before a share exists: one line and the Share button,
// which makes the link as NEW_SHARE (App's createShareLink); who has access
// and general access appear with it.
function StartSharing({ kind, onCreate }) {
  const [busy, setBusy] = React.useState(false);
  async function share() {
    setBusy(true);
    await onCreate(NEW_SHARE);
    setBusy(false);
  }
  return (
    <Row icon={LinkIcon} label={t("Share link")} className="shareNoLink"
      hint={kind === "folder"
        ? t("Not shared yet. Share makes a link to every page in this folder.")
        : t("Not shared yet. Share makes a link you can send.")}
      title={kind === "folder"
        ? t("A link lets people open every page filed in this folder, including pages you file here later — read-only or editable, for anyone or only for accounts you name.")
        : t("A link lets people open this page — read-only or editable, for anyone or only for accounts you name.")}>
      <button type="button" className="uiBtn sm primary" disabled={busy} onClick={share}>
        <ShareIcon size={14} />{t("Share")}
      </button>
    </Row>
  );
}

// The Link section once shared: the address with Copy link and Stop
// sharing — the cloud link's Copy / Unpublish pair — which asks first in the
// same inline confirm, saying who loses access.
function ShareLinkRow({ url, copied, onCopy, invited, onStop }) {
  const [confirming, setConfirming] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  async function stop() {
    setBusy(true);
    await onStop();
    setBusy(false);
    setConfirming(false);
  }
  return (
    <>
      <Row icon={LinkIcon} label={t("Share link")} hint={url} title={url}>
        <span className="shareLinkBtns">
          <CopyLinkButton url={url} copied={copied} onCopy={onCopy} primary />
          <button type="button" className={`uiBtn sm iconSq danger ${confirming ? "on" : ""}`} data-guide="share.stop"
            disabled={busy} onClick={() => setConfirming((v) => !v)} aria-label={t("Stop sharing")}
            title={t("Stop sharing: the link stops working; sharing again later makes a new link.")}>
            <UnlinkIcon size={16} />
          </button>
        </span>
      </Row>
      {confirming ? (
        <div className="mirrorConfirm">
          <AlertCircleIcon size={14} />
          <span>
            {invited
              ? tn("Stop sharing? The link stops working and the {n} invited person loses access.",
                "Stop sharing? The link stops working and the {n} invited people lose access.", invited)
              : t("Stop sharing? The link stops working for everyone.")}
          </span>
          <span className="mirrorConfirmBtns">
            <button type="button" className="uiBtn sm primary danger" disabled={busy} onClick={stop}>{t("Stop sharing")}</button>
            <button type="button" className="uiBtn sm" disabled={busy} onClick={() => setConfirming(false)}>{t("Cancel")}</button>
          </span>
        </div>
      ) : null}
    </>
  );
}

// Gamma Cloud: `state` is GET /api/pages/{id}/publish (the popover holds
// the section back while it is null, loading), `busy` the action running ("publish" | "update" | "unpublish" | "sync" |
// ""), `error` the last refusal's detail (or {message, limit} when the plan's
// cap refused it), `copied` / `onCopy` the cloud link's copy, `canEdit` false
// for a workspace viewer (nothing to press), `accountUrl` the Gamma Cloud
// account page (the Settings Account row's "Visit console"), offered at the
// plan's cap except inside the apps, which may not send people to buy
// outside their store (docs/dev/android.md "Publishing on Google Play").
function PublishSection({ state, busy, error, copied, onCopy, canEdit, onPublish, onUnpublish, onSync, onLink, accountUrl }) {
  const [confirming, setConfirming] = React.useState(false);
  const published = !!state?.published;
  const carrier = !published ? state?.carried_by || null : null; // published inside that page
  const onCloud = published || !!carrier;
  React.useEffect(() => { if (!onCloud) setConfirming(false); }, [onCloud]);
  const share = state?.share;
  const mirror = state?.mirror;
  const st = mirror ? mirrorState(mirror, { busy: busy === "sync" }) : null;
  const running = busy === "sync" || !!mirror?.status?.running;
  const spinning = (what) => (busy === what ? <span className="mirrorSpin"><RefreshIcon size={14} /></span> : null);
  const capped = !!error?.limit;
  // a published page whose publication cannot run (detached, the identity gone) says why
  const problem = (capped ? error.message : error) || state?.error || (published && !state?.can_publish ? state.reason : "") || "";
  const errorLine = problem ? (
    <>
      <div className="settingsPaneHint aiKeysError" role="alert">{problem}</div>
      {capped && error.going > 1 ? (
        <div className="settingsPaneHint">
          {tn("This page and the {n} page inside it count as {total} published pages.",
            "This page and the {n} pages inside it count as {total} published pages.", error.going - 1, { total: error.going })}
        </div>
      ) : null}
      {capped && accountUrl && !nativeHost() ? (
        <div className="publishAccount">
          <a className="uiBtn sm" href={accountUrl} target="_blank" rel="noopener"
            title={t("Your Gamma Cloud account: plan, devices, sign-in methods")}>
            <ExternalLinkIcon size={14} />{t("Open account")}
          </a>
        </div>
      ) : null}
    </>
  ) : null;
  // "3 of 5 pages published" where the plan caps them (the refusal's count is the freshest)
  const limit = (capped ? error.limit : null) || state?.limit;
  const counted = limit && limit.max != null ? t("{used} of {max} pages published", { used: limit.used, max: limit.max }) : "";
  const link = state?.public_url || state?.url || "";
  const inside = state?.pages_inside || 0;
  // the publication's state line (the sync pill's reading) with Sync now
  const stateLine = st ? (
    <div className={`mirrorState ${st.tone} publishState`} data-state={st.state} title={st.title}>
      <st.Icon size={14} />
      <div className="mirrorStateBody">
        <div className="mirrorStateLine">
          <span>{st.text}</span>
          <button type="button" className={`iconBtn sm ${running ? "mirrorSpin" : ""}`} disabled={running || !!busy || !!mirror?.detached}
            onClick={onSync} aria-label={t("Sync now")}
            title={running ? t("A round is running") : mirror?.detached ? t("Detached — reattach in the sync settings") : t("Sync now")}>
            <RefreshIcon size={14} />
          </button>
        </div>
        {st.state === "outdated" ? <div className="popoverHint">{st.title}</div> : null}
      </div>
    </div>
  ) : null;
  // pages the plan has no room for wait, round after round, without an error
  const waiting = mirror?.status?.capped || {};
  const waitCount = Object.keys(waiting).length;
  const waitLine = waitCount ? (
    <div className="settingsPaneHint publishWaiting" data-publish-waiting="">
      {waiting[state?.page]
        ? t("Waiting for room on your plan: {detail}", { detail: waiting[state.page] })
        : tn("{n} page inside a published page waits for room on your plan.",
          "{n} pages inside published pages wait for room on your plan.", waitCount)}
    </div>
  ) : null;

  if (carrier) {
    const holder = carrier.title || t("Untitled");
    return (
      <Section title={t("Gamma Cloud")}>
        <Row icon={CloudIcon} label={t("Cloud link")} className="publishCarried"
          hint={link || t("Published inside “{title}”", { title: holder })}
          title={t("This page goes to Gamma Cloud inside “{title}”, which is published: its cloud link opens this page too, and edits sync both ways.", { title: holder })}>
          <span className="shareLinkBtns">
            {link ? <CopyLinkButton url={link} copied={copied} onCopy={onCopy} /> : null}
            {canEdit ? (
              <button type="button" className={`uiBtn sm iconSq danger ${confirming ? "on" : ""}`} disabled={!!busy}
                onClick={() => setConfirming((v) => !v)} aria-label={t("Leave out")}
                title={t("Leave out: this page and the pages inside it leave Gamma Cloud; “{title}” stays published without them.", { title: holder })}>
                {spinning("unpublish") || <CloudOffIcon size={16} />}
              </button>
            ) : null}
          </span>
        </Row>
        <div className="settingsPaneHint" data-publish-carried="">
          {t("Published with “{title}”, the page it is inside.", { title: holder })}
        </div>
        {confirming ? (
          <div className="mirrorConfirm">
            <AlertCircleIcon size={14} />
            <span>{t("Leave this page out? Its copy on Gamma Cloud is deleted with the pages inside it; “{title}” stays published without them, and this page stays here.", { title: holder })}</span>
            <span className="mirrorConfirmBtns">
              <button type="button" className="uiBtn sm primary danger" disabled={!!busy}
                onClick={async () => { await onUnpublish(); setConfirming(false); }}>{t("Leave out")}</button>
              <button type="button" className="uiBtn sm" disabled={!!busy} onClick={() => setConfirming(false)}>{t("Cancel")}</button>
            </span>
          </div>
        ) : null}
        {stateLine}
        {waitLine}
        {errorLine}
      </Section>
    );
  }

  if (!published) {
    return (
      <Section title={t("Gamma Cloud")}>
        <Row icon={CloudIcon} label={t("Publish")} className="publishRow"
          hint={!state.can_publish ? state.reason : counted || t("Keep this page reachable while this computer is off.")}
          title={t("Keep this page reachable while this computer is off: publishing copies it to the Gamma Cloud share host and shares it there; edits keep syncing both ways.")}>
          {state.can_publish && canEdit ? (
            <button type="button" className="uiBtn sm primary" disabled={!!busy} onClick={() => onPublish()}>
              {spinning("publish") || <CloudUploadIcon size={14} />}{t("Publish")}
            </button>
          ) : !state.can_publish && state.reason === PUBLISH_SIGN_IN ? (
            <button type="button" className="uiBtn sm" onClick={onLink}>
              <CloudIcon size={14} />{t("Link Gamma Cloud account")}
            </button>
          ) : null}
        </Row>
        {state.left_out_of ? (
          <div className="settingsPaneHint" data-publish-left-out="">
            {t("Left out of “{title}”, which is published. Publish puts it back, with a link of its own.",
              { title: state.left_out_of.title || t("Untitled") })}
          </div>
        ) : null}
        {state.can_publish && inside ? (
          <div className="settingsPaneHint" data-publish-inside="">
            {tn("The {n} page inside it goes along, and each page counts against your plan.",
              "The {n} pages inside it go along, and each page counts against your plan.", inside)}
          </div>
        ) : null}
        {errorLine}
      </Section>
    );
  }
  return (
    <Section
      title={t("Gamma Cloud")}
      action={share && share.audience !== "list" && canEdit ? (
        <Segmented
          value={share.role} options={ROLE_SEGMENTS.page} disabled={!!busy}
          onChange={(role) => { if (role !== share.role) onPublish({ role }); }}
        />
      ) : null}
    >
      <Row icon={CloudIcon} label={t("Cloud link")} hint={link || t("no link yet: the share on the share host was not made")}
        title={link && link !== state.url ? t("{link}\nAlso works: {url}", { link: link, url: state.url }) : link}>
        <span className="shareLinkBtns">
          {link ? (
            <CopyLinkButton url={link} copied={copied} onCopy={onCopy} />
          ) : canEdit && state.can_publish ? (
            // publishing failed after the page reached the share host: the same call finishes the job
            <button type="button" className="uiBtn sm primary" disabled={!!busy} onClick={() => onPublish()}
              title={t("The page is on the share host but its share was not made; publishing again makes the link.")}>
              {spinning("publish") || <CloudUploadIcon size={14} />}{t("Publish again")}
            </button>
          ) : null}
          {canEdit ? (
            <button type="button" className={`uiBtn sm iconSq danger ${confirming ? "on" : ""}`} disabled={!!busy}
              onClick={() => setConfirming((v) => !v)} aria-label={t("Unpublish")}
              title={t("Unpublish: the cloud link stops working and the copy on Gamma Cloud is deleted; this page stays here.")}>
              {spinning("unpublish") || <CloudOffIcon size={16} />}
            </button>
          ) : null}
        </span>
      </Row>
      {confirming ? (
        <div className="mirrorConfirm">
          <AlertCircleIcon size={14} />
          <span>{inside
            ? t("Unpublish? The cloud link stops working and the copies there of this page and the pages inside it are deleted; they stay here.")
            : t("Unpublish? The cloud link stops working and the copy there is deleted; this page stays here.")}</span>
          <span className="mirrorConfirmBtns">
            <button type="button" className="uiBtn sm primary danger" disabled={!!busy}
              onClick={async () => { await onUnpublish(); setConfirming(false); }}>{t("Unpublish")}</button>
            <button type="button" className="uiBtn sm" disabled={!!busy} onClick={() => setConfirming(false)}>{t("Cancel")}</button>
          </span>
        </div>
      ) : null}
      {stateLine}
      {waitLine}
      {share ? (
        <>
          <IconChoices
            label={t("Who can open the cloud link")} value={share.audience} options={CLOUD_AUDIENCE_TILES}
            onChange={(audience) => {
              if (!canEdit || busy || audience === share.audience) return;
              onPublish(audiencePatch(audience));
            }}
          />
          <AccessSummary settings={{ ...share, pages_inside: inside }} kind="page" cloud saving={busy === "update"} />
        </>
      ) : null}
      {errorLine}
    </Section>
  );
}

// Props: target ({kind: "page", id, title} or {kind: "folder", id, name}; a
// page when omitted), settings (null while loading; {token: null} when
// unshared), error (the last failed save, e.g. an unknown username), me /
// meIsGuest (your account; a guest can't search the account directory, so
// gets no invite box), workspace (the open workspace, {name, personal,
// members, access}: a shared one's members already open every page),
// shareUrl, copied / onCopy, and one callback per action — onCreate (Share)
// takes the new share's settings ({audience, role}). `cloudInvites` is for
// the people with no account here: {email (this server invites by e-mail:
// the invite box's switch), onInviteEmail(email), onSetEmailRole(id, role),
// onResendEmail(id), onWithdrawEmail(id), each a promise its row waits on}
// for the settings' `pending` invitations by e-mail (an `id`; a manager's
// settings only), and {onSetRole(subject, role), onWithdraw(subject),
// onApprove(subject), onDecline(subject)} for those by Gamma Cloud username
// (a `subject`) and the `requests` to join.
// `citation` is the page's citation section (App owns it), shown when the
// page has metadata. `publish` is the Gamma Cloud section's props
// (PublishSection), or null where the server offers no publishing — App
// passes neither for a folder. What is still loading keeps the place it
// had the last time, blank a moment and then "Loading…", and comes into
// focus once it is in (Reveal); App keeps a target's settings while it
// asks for them again, so a popover opened again shows them at once.
export function SharePopover({
  target, settings, error, me, meIsGuest, workspace, shareUrl, copied, onCopy,
  onCreate, onUpdate, onInvite, onSetRole, onRemove, onStop, onClose, citation, publish, cloudInvites,
}) {
  const users = settings?.users || [];
  const pending = settings?.pending || [];
  const requests = settings?.requests || [];
  const shared = !!settings?.token;
  const [via, setVia] = React.useState("local");
  const byEmail = !!cloudInvites?.email && !meIsGuest;
  // The e-mail invitations' actions run one at a time: a resend mails again
  // and kills the link mailed before, so a second click while the first is
  // on its way must not send another.
  const [rowBusy, setRowBusy] = React.useState(false);
  async function rowAction(act) {
    if (rowBusy) return;
    setRowBusy(true);
    try { await act(); } finally { setRowBusy(false); }
  }
  const kind = target?.kind === "folder" ? "folder" : "page";
  const title = kind === "folder"
    ? t("Share folder “{name}”", { name: target?.name || "" })
    : target?.title ? t("Share “{title}”", { title: target.title }) : t("Share this page");
  // a shared workspace's members open every page with their workspace role;
  // a public one's, anyone signed in here too
  const members = workspace && !workspace.personal ? workspace.members || 0 : 0;
  const errorLine = error ? <div className="settingsPaneHint aiKeysError">{error}</div> : null;

  return (
    <Popover className="sharePopover" role="dialog" aria-label={title} data-guide="share.popover">
      <div className="sharePopoverHead">
        <span className="popoverTitle" title={title}>{title}</span>
        <button type="button" className="uiClose" onClick={onClose} aria-label={t("Close")} title={t("Close")}><XIcon size={14} /></button>
      </div>
      <div className="settingsForm">
        <Reveal ready={settings !== null} k={`share:${kind}:${target?.id || ""}`}
          fallback={<Empty icon={LinkIcon}>{t("Loading…")}</Empty>}>
          <Section title={t("Link")} guide={shared ? "share.link" : undefined} help="sharing">
            {shared ? (
              <ShareLinkRow url={shareUrl} copied={copied} onCopy={onCopy} invited={users.length + pending.length}
                onStop={onStop} />
            ) : (
              <>
                <StartSharing kind={kind} onCreate={onCreate} />
                {errorLine}
              </>
            )}
            {kind === "page" ? <ViaLine via={settings?.via} /> : null}
          </Section>
          {shared ? (
            <>
              <Section
                title={t("Who has access")}
                action={byEmail ? <Segmented value={via} options={INVITE_VIA} onChange={setVia} /> : null}
              >
                {!meIsGuest ? (
                  <ShareInvite exclude={[me, ...users.map((u) => u.name)]} via={byEmail ? via : "local"}
                    onInvite={onInvite} onInviteEmail={cloudInvites?.onInviteEmail} />
                ) : null}
                {requests.map((q) => (
                  <PersonRow key={`request:${q.subject}`} name={q.username} tag={t("asks to join")}
                    sub={q.email || t("Gamma Cloud account")} icon={CloudIcon}>
                    <button
                      type="button" className="uiBtn sm" onClick={() => cloudInvites?.onApprove(q.subject)}
                      title={kind === "folder"
                        ? t("Let them in to view every page in this folder once they sign in again; the toggle on their row then changes it")
                        : t("Let them in to view this page once they sign in again; the toggle on their row then changes it")}
                    >
                      {t("Approve")}
                    </button>
                    <button
                      type="button" className="uiBtn sm iconSq" onClick={() => cloudInvites?.onDecline(q.subject)}
                      title={t("Decline: their sign-ins ask nothing more unless an admin removes the request")}
                      aria-label={t("Decline {name}", { name: q.username })}
                    >
                      <XIcon size={16} />
                    </button>
                  </PersonRow>
                ))}
                <PersonRow name={me} tag={t("you")} sub={t("Owner")} icon={meIsGuest ? UserIcon : ShieldIcon} active />
                {members ? (
                  <PersonRow
                    name={t("{name} members", { name: workspace.name })} tag={t("workspace")} icon={UsersIcon}
                    sub={workspace.access === "public"
                      ? tn("{n} member · anyone signed in here can read it too", "{n} members · anyone signed in here can read it too", members)
                      : tn("{n} person · opens it with their workspace role", "{n} people · open it with their workspace role", members)}
                  />
                ) : null}
                {users.map((u) => (
                  <PersonRow key={u.name} name={u.name} icon={UserIcon}
                    // a name here that is not their Gamma Cloud one (tim-2) says which that is
                    sub={u.cloud ? t("Invited · Gamma Cloud {name}", { name: u.cloud }) : t("Invited")}>
                    <Segmented
                      value={u.role} options={ROLE_SEGMENTS[kind]}
                      onChange={(role) => { if (role !== u.role) onSetRole(u.name, role); }}
                    />
                    <button
                      type="button" className="uiBtn sm iconSq"
                      title={t("Remove {name}", { name: u.name })} aria-label={t("Remove {name}", { name: u.name })}
                      onClick={() => onRemove(u.name)}
                    >
                      <Trash2Icon size={16} />
                    </button>
                  </PersonRow>
                ))}
                {pending.map((p) => (p.id ? (
                  <PersonRow key={`email:${p.id}`} name={p.email} tag={t("invited")}
                    sub={t("Invitation sent · joins once they accept")} icon={MailIcon}>
                    <Segmented
                      value={p.role} options={ROLE_SEGMENTS[kind]} disabled={rowBusy}
                      onChange={(role) => { if (role !== p.role) rowAction(() => cloudInvites?.onSetEmailRole(p.id, role)); }}
                    />
                    <EmailInviteButtons email={p.email} busy={rowBusy}
                      onResend={() => rowAction(() => cloudInvites?.onResendEmail(p.id))}
                      onWithdraw={() => rowAction(() => cloudInvites?.onWithdrawEmail(p.id))} />
                  </PersonRow>
                ) : (
                  <PersonRow key={`pending:${p.subject}`} name={p.username} tag={t("pending")}
                    sub={t("Gamma Cloud · joins on their first sign-in here")} icon={CloudIcon}>
                    <Segmented
                      value={p.role} options={ROLE_SEGMENTS[kind]}
                      onChange={(role) => { if (role !== p.role) cloudInvites?.onSetRole(p.subject, role); }}
                    />
                    <button
                      type="button" className="uiBtn sm iconSq" onClick={() => cloudInvites?.onWithdraw(p.subject)}
                      title={t("Withdraw the invitation to {who}", { who: p.username })}
                      aria-label={t("Withdraw the invitation to {who}", { who: p.username })}
                    >
                      <Trash2Icon size={16} />
                    </button>
                  </PersonRow>
                )))}
                {errorLine}
              </Section>
              <Section
                title={t("General access")}
                action={
                  <Segmented
                    value={settings.role} options={ROLE_SEGMENTS[kind]} disabled={settings.audience === "list"}
                    onChange={(role) => { if (role !== settings.role) onUpdate({ role }); }}
                  />
                }
              >
                <IconChoices
                  label={t("Who can open the link")} value={settings.audience} options={AUDIENCE_TILES}
                  onChange={(audience) => { if (audience !== settings.audience) onUpdate(audiencePatch(audience)); }}
                />
                <AccessSummary settings={settings} kind={kind} />
              </Section>
            </>
          ) : null}
          {publish ? (
            <Reveal ready={!!publish.state} k={`publish:${target?.id || ""}`}
              fallback={<Section title={t("Gamma Cloud")}><Row icon={CloudIcon} label={t("Publish")} hint={t("Loading…")} /></Section>}>
              <PublishSection {...publish} />
            </Reveal>
          ) : null}
          {citation}
        </Reveal>
      </div>
    </Popover>
  );
}
