// Settings → Language & translation (docs/dev/translation.md), in the
// order a reader decides: the two languages (the interface's, and the one
// PDFs and selections are translated into); Translating PDFs (what
// translates — a chat model, with the effort and the speed that model
// takes, or a translation service — how many requests run at once, and
// the selection translator, which uses the same language and model); the
// translation services themselves (Microsoft needs no key; Google's and
// Youdao's keys are write-only like the AI keys: /api/translate/engines
// masks them); whether translations are kept, and what this workspace
// keeps; and the workspace's glossary, in any language. The translate
// button itself is Toolbars › Viewer tools' Translate (on the strip or in
// its ⋯ menu).
import React from "react";
import { API, apiJson, fmtBytes } from "../shared/lib/utils";
import { friendlyApiError } from "../library/libraryUtils";
import { MenuSelect } from "../shared/ui/Menus";
import { Empty, FormNotice, PasswordInput, Row, Section, Segmented, Toggle } from "./SettingsKit";
import { DialogButtons, Field, SubDialog } from "./DialogKit";
import { Stepper } from "./SettingsPaneKit";
import { FilterField, ScrollBox } from "./ScrollBox.jsx";
import { matchesWords, queryWords } from "./listFilter.js";
import { useSettingsNav } from "./settingsNav.js";
import { SECTION_PREFS } from "./sectionPrefs.js";
import { modelInfoOf, termsOf, useSettingsRead } from "./settingsReads.js";
import { SPEED_LABELS, SPEED_ORDER, effortFor, effortLabel, effortLevels } from "../chat/modelPrefs.js";
import { TRANSLATE_LANGS, TRANSLATE_PARALLEL_MAX } from "../app/prefs";
import { TaskModelMenu } from "../ai/ModelMenu.jsx";
import { taskRow } from "../ai/aiModels.js";
import { addTerm, clearTranslations, editTerm, removeTerm } from "../app/translateClient.js";
import { commandChord } from "../app/commands.js";
import { chordLabel } from "../shared/lib/hotkeys.js";
import {
  ArchiveIcon, BookIcon, ClockIcon, CloudIcon, DatabaseIcon, GlobeIcon, HighlightIcon, LanguagesIcon, PlusIcon, SearchIcon, SparklesIcon,
  SplitColumnsIcon, Trash2Icon, ZapIcon,
} from "../shared/ui/Icons";
import { MorphText } from "../shared/ui/MotionWidgets";
import { LANGUAGES, T, t, tn } from "../shared/i18n/i18n.js";
import "./translation.css";

// Per engine: the form's fields in order, with where to get them.
const ENGINE_FORMS = {
  google: {
    hint: T("Google Cloud console › APIs & Services › Credentials, with the Cloud Translation API enabled"),
    fields: [{ id: "api_key", label: T("API key"), secret: true, placeholder: "AIza…" }],
  },
  youdao: {
    hint: T("Youdao AI platform (ai.youdao.com) › an application with text translation bound"),
    fields: [
      { id: "app_key", label: T("App ID"), secret: false },
      { id: "app_secret", label: T("App secret"), secret: true },
    ],
  },
};

// The selection translator's one choice, over its two account switches
// (selTranslate, selTranslateAuto).
const SELECTION = [
  ["off", T("Off"), null, T("Selecting text offers no translation")],
  ["button", T("With a button"), null, T("A translate button beside the highlight colours")],
  ["auto", T("As soon as selected"), null, T("Every selection is translated, with no click")],
];
const selectionOf = (value) => (!value.selTranslate ? "off" : value.selTranslateAuto ? "auto" : "button");

// The service tiers' words under the speed choice.
const SPEED_HINTS = { "": T("The provider's usual routing"), flex: T("Cheaper per token, slower"), fast: T("Quicker, at a higher price per token") };

// The service translating now ({id, label}), or null while a model does.
// The translation task's model (ai/aiModels.js modelFor) is what the
// server resolves it to: a pick, else the chat model, else the free service.
function serviceInUse(ai) {
  const id = ai?.modelFor("translate") || "";
  return id.startsWith("engine:") ? (ai.aiInfo?.translate_engines || []).find((e) => e.id === id) || { id, label: id } : null;
}

export function TranslationSettings({ value, keybindings }) {
  const peekKey = commandChord("pdf.peekOriginal", keybindings);
  return (<>
    {/* The two languages side by side, each saying what it is the
        language of: the interface's, and the one translations are made in. */}
    <Section title={t("Languages")} scope="account" prefs={SECTION_PREFS.translation["Languages"]}>
      <Row icon={GlobeIcon} label={t("Interface language")} hint={t("Menus and messages, not your notes or PDFs")}
        title={t("Menus, settings and messages. Your notes, PDFs and the AI's replies are not affected; System follows the browser's language.")}>
        <MenuSelect label={t("Interface language")} value={value.language} onChange={value.setLanguage}
          options={LANGUAGES.map(([code, name]) => [code, code === "system" ? t("System") : name])} />
      </Row>
      <Row icon={LanguagesIcon} label={t("Translate into")} hint={t("Also in the translate button's menu")}
        title={peekKey
          ? t("The translated view (the translate button on the viewer's strip) redraws each paragraph in this language in place — figures and layout stay put, and holding {key} peeks at the original. Each language and model keeps its own translations.", { key: chordLabel(peekKey) })
          : t("The translated view (the translate button on the viewer's strip) redraws each paragraph in this language in place — figures and layout stay put. Each language and model keeps its own translations.")}>
        <MenuSelect label={t("Translation language")} value={value.translateLang} onChange={value.setTranslateLang} options={TRANSLATE_LANGS} />
      </Row>
    </Section>

    {/* What translates and how: the page translation's model or service,
        its requests at once, then the selection translator, which uses the
        same language and model. */}
    <Section title={t("Translating PDFs")} scope="account" prefs={SECTION_PREFS.translation["Translating PDFs"]}>
      <Row icon={SparklesIcon} label={t("Translate with")}
        {...taskRow(value.models?.aiInfo, "translate", t("A chat model keeps the paper's terms; a service is faster"))}
        title={t("What translates page text. A chat model reads a brief of the whole paper first, so its terms stay the same from page to page, and follows the paper's register; a translation service (Microsoft for free, or Google and Youdao with a key) translates sentence by sentence, is faster and cheaper per page, and needs no AI connection. Formulas, citations and links stay as printed either way. Translation is a bulk job — a fast, cheap model usually reads fine.")}>
        {value.models ? <TaskModelMenu role="translate" ai={value.models} label={t("Translate with")} /> : null}
      </Row>
      <ModelKnobs value={value} />
      <Row icon={SplitColumnsIcon} label={t("Parallel requests")} hint={t("How many chunks translate at once")}
        title={t("A page is translated in small chunks, this many at a time; a whole-document job streams chunks across pages and never exceeds it. Higher is faster until your provider's rate limit pushes back.")}>
        <Stepper label={t("Parallel requests")} value={value.translateParallel} onChange={value.setTranslateParallel} min={1} max={TRANSLATE_PARALLEL_MAX} step={1} />
      </Row>
      <Row icon={HighlightIcon} label={t("Translate a selection")} hint={t("In the bar over text you select in a PDF")}
        title={t("Selecting text in a PDF shows the highlight colours; a translate button there opens the translation under them, in the language you translate into, with the same model or service as the page translation. As soon as selected, every selection is a translation request.")}>
        <Segmented value={selectionOf(value)} options={SELECTION} onChange={(choice) => {
          value.setSelTranslate(choice !== "off");
          if (choice !== "off") value.setSelTranslateAuto(choice === "auto");
        }} />
      </Row>
    </Section>

    <TranslationServices value={value} />
    <KeptTranslations value={value} />
    <Glossary value={value} />
  </>);
}

// The effort and the speed the translation's model takes, under Translate
// with, as the chat's model chip offers them (chat/ModelChip.jsx): read
// from GET /api/ai/model-info for that model (its provider's listing, else
// models.dev; the generic levels /api/ai/models names where no source
// knows the model's own: chat/modelPrefs.js effortLevels), and nothing for a
// translation service or before the answer: a speed is never guessed, it
// costs money. Each is one Segmented, as the Speed's, the effort's a menu
// once the model takes more than three levels (a Segmented of five or six
// would not keep a phone's line): the effort's
// Automatic (unset) asks for the model's lowest level; a level picked for
// another model shows as the nearest this one takes (effortFor), which is
// what App's requests send it (app/App.jsx translateChunk). A speed the
// model lacks is sent as none, so it shows as Default.
function ModelKnobs({ value }) {
  const ai = value.models;
  const id = ai?.modelFor("translate") || "";
  const model = id && !id.startsWith("engine:") && (ai.models || []).some((m) => m.id === id) ? id : "";
  const info = useSettingsRead(model ? modelInfoOf(model) : null).data;
  if (!model || !info) return null;
  const levels = effortLevels(info, ai.aiInfo);
  const tiers = SPEED_ORDER.filter((tier) => (info.speeds || []).includes(tier));
  if (!levels.length && !tiers.length) return null;
  const effort = effortFor(value.translateEffort, levels);
  const speed = tiers.includes(value.translateSpeed) ? value.translateSpeed : "";
  const automatic = T("The model's lowest level, the fastest");
  return (
    <div className="setSubRows">
      {levels.length ? (
        <Row icon={ClockIcon} label={t("Reasoning effort")} hint={t("How long the model thinks before it writes")}
          title={t("How long the model thinks before it writes. A translation rarely needs it, so Automatic asks for the model's lowest level; pick a higher one for a paper that needs it.")}>
          {levels.length > 3 ? (
            <MenuSelect label={t("Reasoning effort")} value={effort} onChange={value.setTranslateEffort}
              options={[["", T("Automatic"), null, null, t(automatic)], ...levels.map((level) => [level, effortLabel(level)])]} />
          ) : (
            <Segmented value={effort} onChange={value.setTranslateEffort}
              options={[["", T("Automatic"), null, automatic], ...levels.map((level) => [level, effortLabel(level)])]} />
          )}
        </Row>
      ) : null}
      {tiers.length ? (
        <Row icon={ZapIcon} label={t("Speed")} hint={t(SPEED_HINTS[speed])}
          title={t("The service tier translation asks the provider for, as this model offers them. Translation's speed is its own, apart from the chat's.")}>
          <Segmented value={speed} onChange={value.setTranslateSpeed}
            options={[["", T("Default")], ...tiers.map((tier) => [tier, SPEED_LABELS[tier], null, SPEED_HINTS[tier]])]} />
        </Row>
      ) : null}
    </div>
  );
}

// The workspace's glossary in one language (GET /api/translate/terms),
// first the one translated into, another a pick of the box's language
// menu away: a row per term, the term and its translation, filtered past
// eight. A writer of the workspace adds one (Add term, on the section's
// header line, as every list's Add is: it adds to the language the box's
// menu names), edits one in the same dialog and deletes one; a reader sees the rows
// alone. A chat model renders each term as it says; a service takes none,
// which the section says while one translates. A changed term leaves the
// paragraphs on screen as they are (docs/dev/translation.md "The glossary").
function Glossary({ value }) {
  const nav = useSettingsNav();
  const [picked, setPicked] = React.useState("");
  const lang = picked || value.translateLang;
  const read = useSettingsRead(termsOf(lang));
  const info = read.data; // {terms, max, max_chars, can_edit}
  const [query, setQuery] = React.useState("");
  const [editor, setEditor] = React.useState(null); // {was?, source, target}
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const canEdit = !!info?.can_edit && !value.readOnly;
  const full = !!info && info.terms.length >= info.max;
  const langName = TRANSLATE_LANGS.find(([code]) => code === lang)?.[1] || lang;
  const service = serviceInUse(value.models);
  async function change(call, after) {
    setBusy(true);
    setError("");
    try {
      read.set(await call());
      after?.();
    } catch (err) {
      setError(friendlyApiError(err));
    } finally {
      setBusy(false);
    }
  }
  const save = (draft) => change(() => (editor.was
    ? editTerm(lang, editor.was, draft.source, draft.target)
    : addTerm(lang, draft.source, draft.target)), () => setEditor(null));
  const remove = (term) => change(() => removeTerm(lang, term.source));
  const terms = info?.terms || [];
  const words = queryWords(query);
  const shown = terms.filter((term) => matchesWords(words, term.source, term.target, term.by));
  // The box's head: whose terms it shows ("Into English", a menu of the
  // languages), then, at its end, the filter, past eight terms and while
  // it holds words, so a delete that brings the list to eight leaves a way
  // to clear them.
  const head = (
    <>
      <MenuSelect label={t("Glossary language")} value={lang} onChange={(code) => { setPicked(code); setQuery(""); }} options={TRANSLATE_LANGS}
        display={t("Into {lang}", { lang: langName })} />
      {terms.length > 8 || query ? <FilterField value={query} onChange={setQuery} label={t("Filter terms")} /> : null}
    </>
  );
  const add = canEdit ? (
    <button type="button" className="uiBtn sm" disabled={busy || full} onClick={() => { setError(""); setEditor({ source: "", target: "" }); }}
      title={full ? t("The glossary holds {n} terms in a language at most. Delete one to add another.", { n: info.max })
        : t("A term and how to translate it into {lang}", { lang: langName })}>
      <PlusIcon size={14} />{t("Add term")}
    </button>
  ) : null;
  return <>
    <Section title={t("Glossary")} action={add} plain>
      <p className="settingsPaneHint glossaryIntro">{t("How this workspace's translations render each term, when a chat model translates")}</p>
      {service ? (
        <FormNotice tone="warn" className="glossaryNotice">
          {t("{service} translates now, and a translation service ignores the glossary.", { service: service.label })}{" "}
          {nav ? <button type="button" className="uiBtn sm" onClick={() => nav.go("translation", t("Translate with"))}>{t("Change")}</button> : null}
        </FormNotice>
      ) : null}
      <ScrollBox className="glossaryList" label={t("Glossary")} head={head}
        count={terms.length ? { shown: shown.length, total: terms.length, label: tn("{n} term", "{n} terms", terms.length) } : null}>
        {!info && !read.error ? <Empty icon={BookIcon} loading>{t("Loading the glossary…")}</Empty> : null}
        {info && !terms.length ? <Empty icon={BookIcon}>{canEdit
          ? t("No terms in {lang} yet. Add one here, or from a selection's translation.", { lang: langName })
          : t("No terms in {lang} yet.", { lang: langName })}</Empty> : null}
        {terms.length > 0 && !shown.length ? <Empty icon={SearchIcon}>{t("Nothing matches “{query}”.", { query: query.trim() })}</Empty> : null}
        {shown.map((term) => (
          <Row key={term.source} icon={BookIcon} label={term.source}
            hint={<><span lang={lang}>{term.target}</span>{term.by ? t(" · added by {name}", { name: term.by }) : ""}</>}>
            {canEdit ? <span className="setRowControls">
              <button type="button" className="uiBtn sm" disabled={busy}
                onClick={() => { setError(""); setEditor({ was: term.source, source: term.source, target: term.target }); }}>
                {t("Edit")}
              </button>
              <button type="button" className="uiBtn sm iconSq danger" disabled={busy}
                title={t("Delete “{term}”", { term: term.source })} aria-label={t("Delete “{term}”", { term: term.source })}
                onClick={() => remove(term)}>
                <Trash2Icon size={16} />
              </button>
            </span> : null}
          </Row>
        ))}
      </ScrollBox>
      {error && !editor ? <FormNotice className="glossaryNotice">{error}</FormNotice> : null}
      {read.error && !info ? <FormNotice className="glossaryNotice">{friendlyApiError({ message: read.error })}</FormNotice> : null}
    </Section>
    {editor ? <TermDialog initial={editor} langName={langName} maxChars={info?.max_chars || 100} busy={busy} error={error}
      onSave={save} onClose={() => { setEditor(null); setError(""); }} /> : null}
  </>;
}

// Add a term, or edit one (`initial.was`: the term as it is): the term as the
// papers write it and its translation.
function TermDialog({ initial, langName, maxChars, busy, error, onSave, onClose }) {
  const [draft, setDraft] = React.useState({ source: initial.source, target: initial.target });
  const ready = draft.source.trim() && draft.target.trim();
  const submit = (e) => { e.preventDefault(); if (ready && !busy) onSave(draft); };
  const field = (key) => ({
    className: "aiKeyInput", type: "text", spellCheck: false, autoComplete: "off", maxLength: maxChars, value: draft[key],
    onChange: (event) => setDraft((prev) => ({ ...prev, [key]: event.target.value })),
  });
  return (
    <SubDialog title={initial.was ? t("Edit term") : t("Add term")} draft={draft} onClose={onClose}>
      <form className="settingsForm" onSubmit={submit}>
        <Field label={t("Term")} hint={t("As papers write it. Case does not matter, but an acronym such as LED matches only in capitals.")}>
          <input {...field("source")} autoFocus />
        </Field>
        <Field label={t("Translation")} hint={t("Into {lang}", { lang: langName })}>
          <input {...field("target")} />
        </Field>
        <FormNotice tone="info">{t("A paragraph already translated keeps its words until you translate it again.")}</FormNotice>
        {error ? <FormNotice>{error}</FormNotice> : null}
        <DialogButtons footnote={ready ? null : t("Type the term and its translation to continue.")}>
          <button type="button" className="uiBtn" onClick={onClose}>{t("Cancel")}</button>
          <button type="submit" className="uiBtn primary" disabled={busy || !ready}>
            <MorphText>{busy ? t("Saving…") : t("Save")}</MorphText>
          </button>
        </DialogButtons>
      </form>
    </SubDialog>
  );
}

// Keep translations (the account's switch, sent as `keep` with every
// translation request) and what this workspace keeps (GET
// /api/translations/stats), with Clear (DELETE /api/translations: the
// workspace's kept translations and briefs, asked first; the viewer drops
// what it shows of them too, app/translateClient.js clearTranslations).
function KeptTranslations({ value }) {
  const stats = useSettingsRead("/translations/stats");
  const kept = stats.data; // {documents, paragraphs, bytes}
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const clear = () => value.confirm?.({
    title: T("Clear kept translations"),
    message: T("Forget every translation kept in this workspace, and the papers' briefs? A paper is translated again the next time you ask for it."),
    confirmLabel: t("Clear"),
    danger: true,
    onConfirm: async () => {
      setBusy(true);
      setError("");
      try {
        await clearTranslations();
        stats.set({ documents: 0, paragraphs: 0, bytes: 0 });
      } catch (err) {
        setError(friendlyApiError(err));
      } finally {
        setBusy(false);
      }
    },
  });
  const summary = !kept ? (stats.error ? friendlyApiError({ message: stats.error }) : null)
    : !kept.bytes ? t("Nothing kept yet")
      : t("{paragraphs} in {documents} ({size})", {
        paragraphs: tn("{n} paragraph", "{n} paragraphs", kept.paragraphs),
        documents: tn("{n} document", "{n} documents", kept.documents),
        size: fmtBytes(kept.bytes),
      });
  return (
    <Section title={t("Kept translations")} scope="account" prefs={SECTION_PREFS.translation["Kept translations"]}>
      <Toggle icon={ArchiveIcon} label={t("Keep translations")} hint={t("A paper translated again needs no AI call")}
        title={t("Translations of this workspace's PDFs, and each paper's brief, are kept on the server in the workspace, so translating a paper again, yours or another member's, needs no AI call. Off, they last only until the server restarts; what is kept already stays until you clear it. A PDF without a copy on the server is never kept.")}
        checked={value.translateKeep} onChange={value.setTranslateKeep} />
      <Row icon={DatabaseIcon} label={t("Kept in this workspace")} hint={summary}
        title={t("Translated paragraphs in every language and model, and the papers' briefs. A PDF that leaves the workspace takes its translations along; Forget this paper's translations, in the translate button's menu, forgets one paper's.")}>
        {/* Clearing needs a writer of the workspace, as its other clears do. */}
        {!value.readOnly ? (
          <button type="button" className="uiBtn sm" disabled={busy || !kept?.bytes} onClick={clear}>{t("Clear")}</button>
        ) : null}
      </Row>
      {error ? <FormNotice>{error}</FormNotice> : null}
    </Section>
  );
}

// The services that translate without AI, under their own heading: a row
// each with what it needs (Microsoft nothing; Google and Youdao a key, set
// up in a dialog) and a Test. The engines are the pane's read
// (settingsReads.js), kept while the dialog is open.
function TranslationServices({ value }) {
  const engines = useSettingsRead("/translate/engines");
  const info = engines.data; // {engines, can_edit}
  const setInfo = engines.set;
  const [ownError, setError] = React.useState("");
  const error = ownError || (!info && engines.error ? friendlyApiError({ message: engines.error }) : "");
  const [form, setForm] = React.useState(null); // {engine, label, fields}
  const [busy, setBusy] = React.useState(false);
  const [tests, setTests] = React.useState({}); // engine → {busy} | {ok, text} | {ok: false, error}

  async function change(call) {
    setBusy(true);
    setError("");
    try {
      setInfo(await call());
      setForm(null);
      setTests({}); // a result is about the key it tested
      value.refreshAiModels?.(); // the picker's engine list
    } catch (err) {
      setError(friendlyApiError(err));
    } finally {
      setBusy(false);
    }
  }
  const save = () => change(() => apiJson(`${API}/translate/engines/${form.engine}`, {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fields: form.fields }),
  }));
  const remove = (engine) => change(() => apiJson(`${API}/translate/engines/${engine.id}`, { method: "DELETE" }));
  async function test(engine) {
    setTests((prev) => ({ ...prev, [engine.id]: { busy: true } }));
    let result;
    try {
      result = await apiJson(`${API}/translate/engines/${engine.id}/test`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lang: value.translateLang }),
      });
    } catch (err) {
      result = { ok: false, error: friendlyApiError(err) };
    }
    setTests((prev) => ({ ...prev, [engine.id]: result }));
  }
  function edit(engine) {
    setError("");
    // Secret fields start empty (empty = keep the stored one); plain ones
    // come back from the server as they are.
    const fields = Object.fromEntries(ENGINE_FORMS[engine.id].fields.map((f) =>
      [f.id, f.secret ? "" : engine.fields?.[f.id] || ""]));
    setForm({ engine: engine.id, label: engine.label, configured: engine.configured, fields });
  }
  const closeForm = () => { setForm(null); setError(""); };

  const canEdit = info?.can_edit;
  return (
    <Section title={t("Translation services")}>
      {!info && !engines.error ? <Empty icon={CloudIcon} loading>{t("Loading…")}</Empty> : null}
      {info?.engines.map((engine) => {
        const result = tests[engine.id];
        const secret = ENGINE_FORMS[engine.id]?.fields.find((f) => f.secret);
        const hint = result?.busy ? t("Testing…")
          : result ? (result.ok ? `✓ ${result.text}` : result.error)
          : engine.failing ? t("Not responding: {error}", { error: engine.failing.error })
          : !engine.needs_key ? t("No key needed")
          : engine.configured ? t("Key {hint}", { hint: engine.fields?.[secret?.id] || "" })
          : t("Not set up");
        // A service without a key has nothing to edit or remove — just Test.
        if (!engine.needs_key) return (
          <Row key={engine.id} icon={CloudIcon} label={engine.label} hint={hint}
            title={t("The endpoint Microsoft Edge's built-in page translation uses: free and without an account, but unofficial — Microsoft may change or throttle it without notice. Set up Google or Youdao as a fallback.")}>
            {canEdit ? <button type="button" className="uiBtn sm" disabled={result?.busy}
              title={t("Translate one sentence with this service to check it responds")} onClick={() => test(engine)}>
              {t("Test")}
            </button> : null}
          </Row>
        );
        return (
          <Row key={engine.id} icon={CloudIcon} label={engine.label} hint={hint}>
            {canEdit ? (engine.configured ? <span className="setRowControls">
              <button type="button" className="uiBtn sm" disabled={busy || result?.busy}
                title={t("Translate one sentence with this service to check the key")} onClick={() => test(engine)}>
                {t("Test")}
              </button>
              <button type="button" className="uiBtn sm" disabled={busy} onClick={() => edit(engine)}>{t("Edit")}</button>
              <button type="button" className="uiBtn sm iconSq danger" disabled={busy} title={t("Remove this key")}
                aria-label={t("Remove key")} onClick={() => remove(engine)}>
                <Trash2Icon size={16} />
              </button>
            </span> : <button type="button" className="uiBtn sm" disabled={busy} onClick={() => edit(engine)}>{t("Set up")}</button>) : null}
          </Row>
        );
      })}
      {info && !canEdit ? <FormNotice tone="info">{t("Guest accounts cannot store API keys. Ask the admin for an account.")}</FormNotice> : null}
      {error && !form ? <FormNotice>{error}</FormNotice> : null}
      {form ? (
        <SubDialog draft={form.fields} title={form.label} onClose={closeForm}>
          <div className="settingsForm">
            <div className="settingsPaneHint settingsNoMargin">{t(ENGINE_FORMS[form.engine].hint)}</div>
            {ENGINE_FORMS[form.engine].fields.map((f) => {
              const props = {
                spellCheck: false, placeholder: f.placeholder || "", value: form.fields[f.id],
                onChange: (event) => setForm((prev) => ({ ...prev, fields: { ...prev.fields, [f.id]: event.target.value } })),
              };
              return (
                <Field key={f.id} label={t(f.label)} hint={f.secret && form.configured ? t("Leave empty to keep the current one") : null}>
                  {f.secret ? <PasswordInput autoComplete="new-password" {...props} />
                    : <input className="aiKeyInput" type="text" autoComplete="off" {...props} />}
                </Field>
              );
            })}
            {error ? <FormNotice>{error}</FormNotice> : null}
            <DialogButtons>
              <button type="button" className="uiBtn" onClick={closeForm}>{t("Cancel")}</button>
              <button type="button" className="uiBtn primary" disabled={busy} onClick={save}><MorphText>{busy ? t("Saving…") : t("Save")}</MorphText></button>
            </DialogButtons>
          </div>
        </SubDialog>
      ) : null}
    </Section>
  );
}
