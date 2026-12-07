import React from "react";
import { sampleLibraryPage } from "../shared/illustrations";
import { PageCard } from "../library/FileBrowser";
import { Toggle } from "./SettingsKit";
import { EyeIcon, FileGlyph, FolderIcon, LabelIcon } from "../shared/ui/Icons";
import { t } from "../shared/i18n/i18n.js";

// Appearance › Library: a live card as the home page's Recently viewed
// draws it (the figure's name says what it is; it needs no caption),
// centred on a stage, a media block of the card's own, the width of its
// line (appearance.css), and under it the three switches for what
// it shows, the card's rows, each its own search target: the thumbnail
// (`recentThumbs`), the folder chips and the label chips (together
// `fileLabels`: off, folders, labels or both).
export function LibraryDisplaySettings({ value }) {
  const folders = value.fileLabels === "both" || value.fileLabels === "folders";
  const labels = value.fileLabels === "both" || value.fileLabels === "labels";
  function setChips(showFolders, showLabels) {
    value.setFileLabels(showFolders ? (showLabels ? "both" : "folders") : (showLabels ? "labels" : "off"));
  }
  return <>
    <figure className="libraryDisplayExample setMedia" aria-label={t("Library card preview")}>
      <PageCard className="libraryDisplayCard" title={t("Patterns in nature")} kind="PDF" time={t("Just now")}
        glyph={<FileGlyph />} snap={value.recentThumbs ? sampleLibraryPage : null}
        folders={[{ id: "f", name: t("Reading list") }]} labels={[{ id: "l", name: t("Research") }]} labelMode={value.fileLabels} />
    </figure>
    <Toggle icon={EyeIcon} label={t("Thumbnails")} hint={t("Preview the page you last read")}
      checked={value.recentThumbs} onChange={value.setRecentThumbs} />
    <Toggle icon={FolderIcon} label={t("Folders")} hint={t("Show the folders a file belongs to")}
      checked={folders} onChange={(on) => setChips(on, labels)} />
    <Toggle icon={LabelIcon} label={t("Labels")} hint={t("Show the labels on a file")}
      checked={labels} onChange={(on) => setChips(folders, on)} />
  </>;
}
