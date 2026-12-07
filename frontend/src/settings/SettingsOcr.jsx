// Settings → Maintenance › OCR (admins): the server options of the OCR of
// scanned PDFs (gamma/server_options.py; docs/dev/documents.md "Recognized
// text"), beside the papers whose Without text tile it serves, saved
// through useServerOptions:
// - `ocr`, whether this server runs OCR at all, on the server or in the
//   window that asks. GAMMA_OCR overrides it (`ocr_env`: the row is then
//   read-only), and a hosted container or a demo server runs none unless
//   that says on, so the row is not there either.
// - `ocr_auto`, whether the server OCRs by itself a PDF uploaded with no
//   text at all, a scan whose pages are only pictures (gamma/ocr_auto.py),
//   and `ocr_workers`, how many files it OCRs at once (a Stepper over its
//   range): rows only where the server runs OCR itself, not where the
//   window that asks reads the pages (the apps, macOS before 15), nested
//   under the switch (`.setSubRows`) they depend on and idle while it is
//   off.
// Which rows apply is `options.text_recognition` (server_options
// ``ocr_rows``); none, no section (ocrShown). Read over
// /api/admin/settings with the Server pane's sections (settingsReads.js).
import React from "react";
import { FormNotice, Row, Section, Toggle } from "./SettingsKit";
import { Stepper } from "./SettingsPaneKit";
import { useServerOptions } from "./serverOptions.js";
import { PagesIcon, ScanTextIcon, UploadIcon } from "../shared/ui/Icons";
import { t } from "../shared/i18n/i18n.js";

const envHint = (name) => t("Set by {name} in the server's environment", { name });

// Whether the server options (once read) give OCR any row.
export const ocrShown = (options) => !!(options?.text_recognition?.switch || options?.text_recognition?.server);

export function OcrSection({ setStatus }) {
  const { options, error, save, saveNumber } = useServerOptions({ setStatus });
  // Until it is read (or when the read failed), nothing: the rows may not
  // be there.
  if (!ocrShown(options)) return error ? <Section title={t("OCR")}><FormNotice>{error}</FormNotice></Section> : null;
  const rows = options.text_recognition;
  const managed = !!options.ocr_env;
  const on = !!options.ocr;
  const [lo, hi] = options.ranges.ocr_workers;
  const setWorkers = (n) => saveNumber("ocr_workers", n, (count) => t("Up to {n} OCR jobs run at once.", { n: count }));
  const server = rows.server ? <>
    <Toggle icon={UploadIcon} label={t("Automatic OCR")} checked={!!options.ocr_auto} disabled={!on}
      hint={options.ocr_auto ? t("A PDF uploaded with no text is OCR'd from its page pictures") : t("Only when someone asks")}
      title={t("When someone uploads a PDF whose pages are all pictures, with no text to select or search, the server runs OCR on it in the background, one file at a time — seconds a page, an hour or more for a long book — and a file someone asks for goes first. Off, nothing new starts: a run under way finishes, and the files waiting are not started.")}
      onChange={(value) => save({ ocr_auto: value }, value ? t("Automatic OCR on.") : t("Automatic OCR off."))} />
    <Row icon={PagesIcon} label={t("OCR jobs at once")}
      hint={t("Each keeps a core busy and about 50 MB of memory while it runs")}
      title={t("How many files this server runs OCR on at the same time, whoever asked; the others wait their turn. A page takes a core for seconds, so more help a server with cores to spare.")}>
      <Stepper label={t("OCR jobs at once")} value={options.ocr_workers} min={lo} max={hi} step={1} disabled={!on}
        onChange={setWorkers} />
    </Row>
  </> : null;
  return (
    <Section title={t("OCR")} tag={<span className="uiTag admin">{t("admin")}</span>}>
      {rows.switch ? (
        <Toggle icon={ScanTextIcon} label={t("OCR for scanned PDFs")} checked={on} disabled={managed}
          hint={managed ? envHint("GAMMA_OCR") : on ? t("The Document menu offers Run OCR for a scan")
            : t("No scan's words are read from its page pictures")}
          title={t("A scanned PDF's pages are pictures: OCR reads their words, on this server or in the browser of whoever asks, so that selection, search, the AI and translation read them. Off, nobody can start OCR here; the words already read stay.")}
          onChange={(value) => save({ ocr: value }, value ? t("OCR on.") : t("OCR off."))} />
      ) : null}
      {rows.switch && server ? <div className="setSubRows">{server}</div> : server}
      {error ? <FormNotice>{error}</FormNotice> : null}
    </Section>
  );
}
