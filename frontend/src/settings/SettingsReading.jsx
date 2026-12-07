// Settings › Reading & editing (docs/dev/settings.md): how PDFs show, how
// they come in and how a replaced PDF's highlights find their text again,
// how notes behave, and recordings. How search opens is the search panel's own
// toggle (search/SearchPanel.jsx), which remembers the page's choice.
import React from "react";
import { T, t, tn } from "../shared/i18n/i18n.js";
import { Section, Row, Toggle, Segmented } from "./SettingsKit";
import { PaneHead, Stepper } from "./SettingsPaneKit";
import { SECTION_PREFS } from "./sectionPrefs.js";
import { useSettingsNav } from "./settingsNav.js";
import { MATCH_MAX, MATCH_STOPS, exactFor } from "./highlightMatching.js";
import StopSlider from "../shared/ui/StopSlider.jsx";
import { IS_DESKTOP } from "../shared/lib/connector.js";
import { PREFS } from "../app/prefDefs.js";
import {
  ArrowUpDownIcon, BookIcon, ChevronRightIcon, CloudDownloadIcon, CornerDownLeftIcon, FolderPlusIcon, HardDriveIcon, HighlightIcon,
  HistoryIcon, LinkIcon, MicIcon, MoveHorizontalIcon, MoveVerticalIcon, PagesIcon, PaperIcon, TextSearchIcon,
} from "../shared/ui/Icons";
import "./reading.css";

// Highlight matching: one slider, how alike a replaced PDF's changed text
// must read for a highlight to move, from Loosely (50 %) to Exactly
// (100 %), its percentage beside it and the line under the label saying
// what it does now; the shortest passage that may match roughly follows it
// (highlightMatching.js exactFor), both written as one move, both read by
// the server from the profile as a run starts. A dot marks the default.
function HighlightMatching({ value }) {
  const min = value.relocateMinMatch;
  const exact = value.relocateExactChars;
  const set = (next) => {
    value.setRelocateMinMatch(next);
    value.setRelocateExactChars(exactFor(next));
  };
  const hint = min >= MATCH_MAX ? t("Only text found unchanged moves")
    : exact ? t("Text {min}% alike moves; under {n} characters, only unchanged text", { min, n: exact })
      : t("Text {min}% alike moves, however short", { min });
  return (
    <Row
      icon={TextSearchIcon}
      label={t("Highlight matching")}
      hint={hint}
      title={t("When a page's PDF is replaced, each highlight's text is looked for in the new file. Toward Exactly, only text found unchanged moves; toward Loosely, text that changed more (a renumbered citation, a reworded phrase) moves too, drawn dashed until you accept it, and one less alike stays where it was, drawn hollow. A short passage must match more closely, since it could pass for many places. A change applies from the next replacement or Find highlights in this PDF.")}
    >
      <span className="matchSlider">
        <span className="matchEnd" aria-hidden="true">{t("Loosely")}</span>
        <StopSlider label={t("Highlight matching")} value={min} onChange={set} marks={[PREFS.relocateMinMatch.default]}
          stops={MATCH_STOPS.map((v) => [v, v >= MATCH_MAX ? t("Exactly") : t("{n}% alike", { n: v })])} />
        <span className="matchEnd" aria-hidden="true">{t("Exactly")}</span>
        <span className="matchValue" aria-hidden="true">{min}%</span>
      </span>
    </Row>
  );
}

// Transcribe recordings writes through the Speech to text connection
// (Models › What each task uses), which its line leads to: "Speech to
// text ›" while a connection transcribes (`aiInfo.transcribe`), "Needs a
// Speech to text connection · Set up ›" while none does, so the switch
// never sits on doing nothing unexplained. Before the models' first answer
// it says nothing is missing.
function TranscribeRecordings({ value }) {
  const nav = useSettingsNav();
  const info = value.models?.aiInfo;
  const missing = !!info && !info.transcribe;
  const link = nav?.has("ai") ? (
    <button type="button" className="readingLink" title={t("Open Models › Speech to text")}
      aria-label={missing ? t("Set up Speech to text") : undefined} onClick={() => nav.go("ai", t("Speech to text"))}>
      {missing ? t("Set up") : t("Speech to text")}<ChevronRightIcon size={10} aria-hidden="true" />
    </button>
  ) : null;
  const words = missing ? t("Needs a Speech to text connection") : t("Write the spoken words under a recording");
  return (
    <Toggle
      label={t("Transcribe recordings")}
      icon={MicIcon}
      hint={link ? <>{words}{" · "}{link}</> : words}
      title={t("When a recording stops, a background job writes its transcript under the recording block, one paragraph per stretch of speech, each linked to its moment; it uses the Speech to text connection (Models). A recording can also be transcribed from its menu.")}
      checked={value.recordingTranscribe}
      onChange={value.setRecordingTranscribe}
    />
  );
}

// The pane: App's papers bag (`value`).
export function ReadingPane({ value }) {
  return <>
    <PaneHead icon={BookIcon} title={t("Reading & editing")} />
    <Section title={t("Viewing PDFs")} scope="account" prefs={SECTION_PREFS.reading["Viewing PDFs"]}>
      {/* The row's icon stays put; each choice draws its own direction. */}
      <Row
        icon={PagesIcon}
        label={t("Page direction")}
        hint={t("Pages one under another, or side by side")}
        title={t("Down lays a PDF's pages one under another and scrolls them up and down. Across lays them side by side and scrolls them sideways, each page fitting the viewer whole at Fit page; a mouse wheel turned down moves them across.")}
      >
        <Segmented value={value.pdfFlow} onChange={value.setPdfFlow}
          options={[["down", T("Down"), MoveVerticalIcon], ["across", T("Across"), MoveHorizontalIcon]]} />
      </Row>
      <Toggle
        icon={ArrowUpDownIcon}
        label={t("Smooth wheel scrolling")}
        hint={t("Glide one mouse-wheel notch at a time instead of jumping")}
        title={t("In the PDF viewer, each notch of a mouse wheel scrolls in a short glide. Touchpads and precise wheels scroll smoothly either way and are left as they are.")}
        checked={value.smoothWheel}
        onChange={value.setSmoothWheel}
      />
    </Section>
    <Section title={t("Opening & replacing PDFs")} help="add-papers" scope="account" prefs={SECTION_PREFS.reading["Opening & replacing PDFs"]}>
      <Row
        icon={HighlightIcon}
        label={t("Annotations inside a PDF")}
        hint={t("They become Gamma highlights; the file keeps or drops its own")}
        title={t("Highlights, notes and rectangles saved inside a PDF file (a Gamma export, SumatraPDF, Acrobat…) are imported as Gamma highlights. Keep in file leaves the file untouched (the viewer hides them); Remove from file rewrites the stored PDF without them.")}
      >
        <Segmented value={value.embAnnots} onChange={value.setEmbAnnots}
          options={[["hide", T("Keep in file")], ["strip", T("Remove from file")]]} />
      </Row>
      <Toggle
        icon={CloudDownloadIcon}
        label={t("Open-access fallback")}
        hint={t("Fetch a free copy when a publisher blocks the PDF")}
        title={t("When a publisher PDF is paywalled or refuses to download, load a legal open-access copy instead — usually the arXiv version. A note tells you when the substitute isn't the published version.")}
        checked={value.oaFallback}
        onChange={value.setOaFallback}
      />
      <Toggle
        icon={PaperIcon}
        label={t("Auto-fetch metadata")}
        hint={t("Title, authors and BibTeX on first open")}
        title={t("Look up title, authors, venue and BibTeX the first time a paper opens (arXiv → DOI → AI). Turn this off to fetch only via the refresh button in the metadata popover.")}
        checked={value.metaAutoFetch}
        onChange={value.setMetaAutoFetch}
      />
      <Toggle
        icon={HardDriveIcon}
        label={t("Save external PDFs")}
        hint={t("Keep a server copy of PDFs opened from a URL")}
        title={t("Keep a server copy of PDFs opened from a URL, so they load instantly next time and survive dead links.")}
        checked={value.pdfSaveLocal}
        onChange={value.setPdfSaveLocal}
      />
      {/* Only the desktop app reads it, from the account's profile on the
          server it opens a file on (desktop/lib/systemFiles.js addsToLibrary). */}
      {IS_DESKTOP ? (
        <Toggle
          icon={FolderPlusIcon}
          label={t("Add opened PDFs to the library")}
          hint={t("In the desktop app, a PDF opened from this computer goes into the library")}
          title={t("Off, a PDF the desktop app opens from this computer is read where it lies, under Opened files, and Add to library… stores it when you want to keep it. On, every PDF opened that way is stored in the library at once.")}
          checked={value.openAddsToLibrary}
          onChange={value.setOpenAddsToLibrary}
        />
      ) : null}
      {/* How a replacement's run finds each highlight's text in the new
          file: the server reads both thresholds from the account's profile
          as a run starts (docs/dev/highlight_relocation.md); a run already
          done keeps its own. */}
      <HighlightMatching value={value} />
    </Section>
    <Section title={t("Notes")} scope="account" prefs={SECTION_PREFS.reading["Notes"]}>
      {/* The keys Enter and Shift+Enter swap; Settings → Keyboard lists them
          in the order this sets (app/commands.js fixedKeys). */}
      <Row icon={CornerDownLeftIcon} label={t("Enter makes")}
        hint={value.enterNewBlock ? t("Shift+Enter inserts a new line") : t("Shift+Enter creates a new note")}>
        <Segmented value={value.enterNewBlock ? "note" : "line"}
          onChange={(choice) => value.setEnterNewBlock(choice === "note")}
          options={[["note", T("New note")], ["line", T("New line")]]} />
      </Row>
      <Toggle
        icon={LinkIcon}
        label={t("Linked from")}
        hint={t("List the pages whose notes link to this one")}
        title={t("Under a page's notes, a “Linked from” section lists the notes elsewhere that [[link]] to this page, grouped by page; a click opens the linking note. Off leaves the notes to end the page.")}
        checked={value.backlinksVisible}
        onChange={value.setBacklinksVisible}
      />
    </Section>
    <Section title={t("Recordings")} scope="account" prefs={SECTION_PREFS.reading["Recordings"]}>
      <Row
        icon={HistoryIcon}
        label={t("Replay lead-in")}
        hint={t("Tapping your writing replays from this long before it")}
        title={t("Tapping handwriting or a note while a recording plays starts the audio a few seconds before the moment it was written, so the words that led up to it are heard too. The player's writing skips and a bookmark use the same lead-in.")}
      >
        <Stepper label={t("Replay lead-in")} value={value.replayLeadIn} onChange={value.setReplayLeadIn} min={0} max={15} step={1}
          format={(v) => tn("{n} second", "{n} seconds", v)} reset={PREFS.replayLeadIn.default} />
      </Row>
      <TranscribeRecordings value={value} />
    </Section>
  </>;
}
