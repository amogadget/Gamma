// The server options the Server pane shows (serverOptions.js,
// gamma/server_options.py). Online services: what this server asks on the
// internet (paper lookups, the AI model catalog, the citation style
// repository), its own Zotero app (SettingsZoteroApp.jsx) and the search
// services every account without its own uses (the admin's SearXNG instance
// and OpenAlex key). Files & scans: the largest file a work folder keeps,
// where this server keeps work folders. docs/dev/settings.md.
import React from "react";
import { FormNotice, PasswordInput, Row, Section, Toggle } from "./SettingsKit";
import { DialogButtons, Field, SubDialog } from "./DialogKit";
import { UnitInput } from "./SettingsPaneKit";
import { useServerOptions } from "./serverOptions.js";
import { useZoteroApp } from "./SettingsZoteroApp";
import { FolderIcon, GlobeIcon, KeyIcon, QuoteMarkIcon, SparklesIcon, TextSearchIcon } from "../shared/ui/Icons";
import { MorphText } from "../shared/ui/MotionWidgets";
import { t } from "../shared/i18n/i18n.js";

const errorLine = (error) => (error ? <FormNotice>{error}</FormNotice> : null);

// One of the two search services: its dialog's field, saved as the option `name`.
const SERVICES = {
  searxng_url: {
    label: () => t("SearXNG for every account"),
    field: () => t("Instance URL"),
    hint: () => t("A SearXNG instance with the JSON format turned on. It may be on this server's private network."),
    placeholder: "http://searxng:8080",
    secret: false,
    icon: GlobeIcon,
  },
  openalex_key: {
    label: () => t("OpenAlex key for every account"),
    field: () => t("API key"),
    hint: () => t("A free key from openalex.org/settings/api: ten times the keyless daily budget for scholarly search."),
    placeholder: "",
    secret: true,
    icon: KeyIcon,
  },
};

// It saves through a useServerOptions of its own, so the line under its
// field says only why its own Save failed, never a switch's failure in
// the card behind it.
function ServiceDialog({ name, current, saved, setStatus, onClose }) {
  const service = SERVICES[name];
  const { error, save } = useServerOptions({ setStatus });
  const [value, setValue] = React.useState(service.secret ? "" : current);
  const [busy, setBusy] = React.useState(false);
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    if (await save({ [name]: value.trim() }, t("{service} saved.", { service: service.label() }))) onClose();
    else setBusy(false);
  }
  return (
    <SubDialog title={service.label()} onClose={onClose} draft={value}>
      <form className="settingsForm" noValidate onSubmit={submit}>
        <Field label={service.field()} hint={service.hint()}>
          {service.secret ? (
            <PasswordInput aria-label={service.field()} value={value} autoComplete="new-password" autoFocus
              placeholder={saved ? t("secret set — type to replace") : undefined} onChange={(event) => setValue(event.target.value)} />
          ) : (
            <input className="aiKeyInput" aria-label={service.field()} value={value} spellCheck={false} autoComplete="off" autoFocus
              placeholder={service.placeholder} onChange={(event) => setValue(event.target.value)} />
          )}
        </Field>
        {errorLine(error)}
        <DialogButtons>
          <button type="button" className="uiBtn" onClick={onClose}>{t("Cancel")}</button>
          <button type="submit" className="uiBtn primary" disabled={busy || !value.trim()}>
            <MorphText>{busy ? t("Saving…") : t("Save")}</MorphText>
          </button>
        </DialogButtons>
      </form>
    </SubDialog>
  );
}

// Server › Online services: the three switches, the Zotero app, then the
// search services every account shares. The dialogs go after the card.
export function OnlineServices({ setStatus, confirm }) {
  const { options, error, save } = useServerOptions({ setStatus });
  const zotero = useZoteroApp({ setStatus, confirm });
  const [editing, setEditing] = React.useState("");
  const set = options ? { searxng_url: !!options.searxng_url, openalex_key: !!options.openalex_key_set } : {};
  const hint = options ? {
    searxng_url: options.searxng_url || t("Not set: an account searches with its own services"),
    openalex_key: set.openalex_key ? t("Set; an account's own key comes first") : t("Not set: OpenAlex is asked without a key"),
  } : {};
  return <>
    <Section title={t("Online services")}>
      {options ? <>
        <Toggle icon={TextSearchIcon} label={t("Paper lookups")} checked={!!options.metadata_lookup}
          hint={t("A paper's title, authors and DOI from arXiv, Crossref, OpenAlex and others")}
          title={t("Asks arXiv, doi.org, Crossref, OpenAlex, Open Library and Google Books. Off, this server asks none of them: a paper keeps what its PDF says, and a lookup finds nothing at once rather than waiting. For a server with no internet, or one that should not reach these sites.")}
          onChange={(on) => save({ metadata_lookup: on }, on ? t("Paper lookups on.") : t("Paper lookups off."))} />
        <Toggle icon={SparklesIcon} label={t("AI model catalog")} checked={!!options.model_catalog}
          hint={t("Read models' context windows and abilities from models.dev")}
          title={t("Off, model facts come from the AI providers' own listings alone, and this server never asks models.dev.")}
          onChange={(on) => save({ model_catalog: on }, on ? t("Model catalog on.") : t("Model catalog off."))} />
        <Toggle icon={QuoteMarkIcon} label={t("Citation style repository")} checked={!!options.citation_styles}
          hint={t("Search and add styles from the CSL repository at zotero.org")}
          title={t("Off, Settings → Citations finds no styles there and fetches none, a dependent style's parent included; a style's own .csl file can still be added.")}
          onChange={(on) => save({ citation_styles: on }, on ? t("Citation style downloads on.") : t("Citation style downloads off."))} />
      </> : null}
      {zotero.row}
      {options ? Object.keys(SERVICES).map((name) => (
        <Row key={name} icon={SERVICES[name].icon} label={SERVICES[name].label()} hint={hint[name]}
          title={name === "searxng_url" ? t("Web search for the chats of every account that has no search service of its own.")
            : t("Scholarly search for the chats of every account that has no OpenAlex key of its own.")}>
          <span className="setRowControls">
            {set[name] ? (
              <button className="uiBtn sm" onClick={() => save({ [name]: "" }, t("{service} removed.", { service: SERVICES[name].label() }))}>
                {t("Remove")}
              </button>
            ) : null}
            <button className="uiBtn sm" onClick={() => setEditing(name)}>{set[name] ? t("Edit…") : t("Set up…")}</button>
          </span>
        </Row>
      )) : null}
      {errorLine(error)}
    </Section>
    {zotero.dialog}
    {editing ? (
      <ServiceDialog name={editing} current={editing === "searxng_url" ? options.searxng_url : ""} saved={set[editing]}
        setStatus={setStatus} onClose={() => setEditing("")} />
    ) : null}
  </>;
}

// Server › Files & scans: the largest file a work folder keeps, where this
// server keeps work folders (`options.work_folders`); else nothing.
export function WorkFolderRow({ setStatus }) {
  const { options, error, saveNumber } = useServerOptions({ setStatus });
  if (!options?.work_folders) return null;
  const [lo] = options.ranges.vault_keep_mb;
  const commit = (raw) => saveNumber("vault_keep_mb", raw, (n) => t("Work folders now keep files up to {n} MB.", { n }));
  return <>
    <Row icon={FolderIcon} label={t("Largest file a work folder keeps")}
      hint={t("A larger file is listed, but not copied or served")}
      title={t("Gamma copies a work folder's files so that other servers and devices can open them. A file past this size (a dataset, a video) is listed with its name and size only; PDFs and notes are kept whatever their size.")}>
      <UnitInput unit="MB" min={lo} label={t("Largest file a work folder keeps")} value={String(options.vault_keep_mb)} onCommit={commit} />
    </Row>
    {errorLine(error)}
  </>;
}
