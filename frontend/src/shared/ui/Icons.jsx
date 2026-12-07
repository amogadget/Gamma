// Shared inline icons — 24×24 stroke glyphs sized via the `size` prop.
// One definition per glyph, so the stroke is the same at every call site.
//
// Three sizes (docs/dev/ui-design.md, "Icons"): 14 inline with text (chips,
// menu rows), 16 in buttons and toolbars (the default), 20 in pane headers
// and empty states; 48 for illustrations. The stroke is set in screen
// pixels, not in the 24-unit grid: `weight` (1.6 px) is drawn the same at
// every size, so neighbouring icons of different sizes look equally heavy.
// An explicit `strokeWidth` (grid units) is for icons sized by CSS.
import React from "react";
import { FOLDER_MARK_SHIFT, FOLDER_PATH, FOLD_PATH, KIND_MARKS, KIND_TONES, PDF_BAND, SHEET_PATH, glyphKind } from "./fileIcons.js";

const ICON_WEIGHT = 1.6;
const iconStroke = (size, weight = ICON_WEIGHT) => (size ? (weight * 24) / size : 2);

function Icon({ size = 16, weight = ICON_WEIGHT, strokeWidth, children, ...rest }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={strokeWidth ?? iconStroke(size, weight)} strokeLinecap="round" strokeLinejoin="round" {...rest}>
      {children}
    </svg>
  );
}

// A check mark reads better a touch heavier than the outline icons.
export const CheckIcon = ({ weight = 2, ...p }) => (
  <Icon weight={weight} {...p}><path d="M20 6 9 17l-5-5" /></Icon>
);
export const CopyIcon = (p) => (
  <Icon {...p}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></Icon>
);
// Duplicate: the copy glyph with a plus on the front square, so Copy and
// Duplicate never share a glyph side by side (the selection menu, the
// Keyboard pane, the palette).
export const DuplicateIcon = (p) => (
  <Icon {...p}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /><path d="M15 12v6" /><path d="M12 15h6" /></Icon>
);
export const FolderIcon = (p) => (
  <Icon {...p}><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" /></Icon>
);
export const FolderPlusIcon = (p) => (
  <Icon {...p}><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" /><path d="M12 10v6" /><path d="M9 13h6" /></Icon>
);
// A folder with a minus: deleting folders and labels (Settings → AI → Tool
// usage), beside the trash can of deleting pages.
export const FolderMinusIcon = (p) => (
  <Icon {...p}><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" /><path d="M9 13h6" /></Icon>
);
export const FilePlusIcon = (p) => (
  <Icon {...p}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M12 18v-6" /><path d="M9 15h6" /></Icon>
);
export const FolderOpenIcon = (p) => (
  <Icon {...p}><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" /></Icon>
);
// Two stacked folders — workspaces (Settings → Workspaces).
export const FoldersIcon = (p) => (
  <Icon {...p}><path d="M20 17a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3.9a2 2 0 0 1-1.69-.9l-.81-1.2a2 2 0 0 0-1.67-.9H8a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2Z" /><path d="M2 8v11a2 2 0 0 0 2 2h14" /></Icon>
);
// Small folder + file pair — the home library's "everything" filter state.
export const FolderFilesIcon = (p) => (
  <Icon {...p}>
    <path d="M14 12.5a1.8 1.8 0 0 0 1.8-1.8V6.4a1.8 1.8 0 0 0-1.8-1.8H9.5a1.8 1.8 0 0 1-1.5-.8l-.5-.7a1.8 1.8 0 0 0-1.5-.8H4a1.8 1.8 0 0 0-1.8 1.8v6.6A1.8 1.8 0 0 0 4 12.5Z" />
    <path d="M19.5 21.5h-5A1.5 1.5 0 0 1 13 20v-8a1.5 1.5 0 0 1 1.5-1.5H18l3 3V20a1.5 1.5 0 0 1-1.5 1.5Z" />
    <path d="M18 10.5V14h3" />
  </Icon>
);
// Two stacked pages — a page with pages inside it (the library's chip).
export const PagesIcon = (p) => (
  <Icon {...p}><rect x="10" y="2" width="11" height="14" rx="2" /><path d="M3 8v11a3 3 0 0 0 3 3h9" /></Icon>
);
export const FileIcon = (p) => (
  <Icon {...p}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></Icon>
);
export const FileTextIcon = (p) => (
  <Icon {...p}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /></Icon>
);
// Lines set off by a bar (lucide's text-quote): a quote block, written > text.
export const TextQuoteIcon = (p) => (
  <Icon {...p}><path d="M3 6h2m4 0h12M3 12h2m4 0h12M3 18h2m4 0h8" /><path d="M6 4v16" /></Icon>
);
export const MarkdownIcon = (p) => (
  <Icon {...p}><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M5 15V9l3 3 3-3v6M17 9v6m-2-2 2 2 2-2" /></Icon>
);
export const PaperIcon = (p) => (
  <Icon {...p}><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z" /><path d="M15 2v5h5" /></Icon>
);
// A ring-bound notebook — a page written on sheets (notebook/notebook.js).
export const NotebookIcon = (p) => (
  <Icon {...p}><path d="M2 6h4" /><path d="M2 10h4" /><path d="M2 14h4" /><path d="M2 18h4" /><rect width="16" height="20" x="4" y="2" rx="2" /><path d="M16 2v20" /></Icon>
);
// A ruled sheet — a notebook page's paper.
export const SheetIcon = (p) => (
  <Icon {...p}><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8" /><path d="M8 12h8" /><path d="M8 16h8" /></Icon>
);
export const LabelIcon = (p) => (
  <Icon {...p}><path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" /><circle cx="7.5" cy="7.5" r=".5" fill="currentColor" /></Icon>
);
export const XIcon = (p) => (
  <Icon {...p}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></Icon>
);
export const MessageSquareIcon = (p) => (
  <Icon {...p}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></Icon>
);
// The Inbox (inbox/): the bell, and a row's archive, restore and mark unread.
export const BellIcon = (p) => (
  <Icon {...p}><path d="M10.27 21a2 2 0 0 0 3.46 0" /><path d="M3.26 15.33A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.67C19.41 13.96 18 12.5 18 8A6 6 0 0 0 6 8c0 4.5-1.41 5.96-2.74 7.33" /></Icon>
);
export const ArchiveIcon = (p) => (
  <Icon {...p}><rect width="20" height="5" x="2" y="3" rx="1" /><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" /><path d="M10 12h4" /></Icon>
);
export const ArchiveRestoreIcon = (p) => (
  <Icon {...p}><rect width="20" height="5" x="2" y="3" rx="1" /><path d="M4 8v11a2 2 0 0 0 2 2h2" /><path d="M20 8v11a2 2 0 0 1-2 2h-2" /><path d="m9 15 3-3 3 3" /><path d="M12 12v9" /></Icon>
);
export const MailIcon = (p) => (
  <Icon {...p}><rect width="20" height="16" x="2" y="4" rx="2" /><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" /></Icon>
);
export const SearchIcon = (p) => (
  <Icon {...p}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></Icon>
);
// A frame with a caption bar under it — "add caption" on images.
export const CaptionIcon = (p) => (
  <Icon {...p}><rect x="3" y="3" width="18" height="13" rx="2" /><path d="M6 20h12" /></Icon>
);
// Text-alignment trio — the table column menu's segmented chooser.
export const AlignLeftIcon = (p) => (
  <Icon {...p}><path d="M3 6h18" /><path d="M3 12h12" /><path d="M3 18h15" /></Icon>
);
export const AlignCenterIcon = (p) => (
  <Icon {...p}><path d="M3 6h18" /><path d="M6 12h12" /><path d="M5 18h14" /></Icon>
);
export const AlignRightIcon = (p) => (
  <Icon {...p}><path d="M3 6h18" /><path d="M9 12h12" /><path d="M6 18h15" /></Icon>
);
export const LinkIcon = (p) => (
  <Icon {...p}><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></Icon>
);
export const ShareIcon = (p) => (
  <Icon {...p}><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.59 13.51 6.83 3.98" /><path d="m15.41 6.51-6.82 3.98" /></Icon>
);
export const ExternalLinkIcon = (p) => (
  <Icon {...p}><path d="M15 3h6v6" /><path d="M10 14 21 3" /><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></Icon>
);
export const EyeIcon = (p) => (
  <Icon {...p}><path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0" /><circle cx="12" cy="12" r="3" /></Icon>
);

// Chevrons & arrows.
export const ChevronDownIcon = (p) => (
  <Icon {...p}><path d="m6 9 6 6 6-6" /></Icon>
);
export const ChevronUpIcon = (p) => (
  <Icon {...p}><path d="m18 15-6-6-6 6" /></Icon>
);
export const ChevronRightIcon = (p) => (
  <Icon {...p}><path d="m9 6 6 6-6 6" /></Icon>
);
export const ArrowLeftIcon = (p) => (
  <Icon {...p}><path d="m12 19-7-7 7-7" /><path d="M19 12H5" /></Icon>
);
export const ArrowRightIcon = (p) => (
  <Icon {...p}><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></Icon>
);
export const ArrowUpIcon = (p) => (
  <Icon {...p}><path d="M12 19V5" /><path d="m5 12 7-7 7 7" /></Icon>
);
export const ArrowDownIcon = (p) => (
  <Icon {...p}><path d="M12 5v14" /><path d="m19 12-7 7-7-7" /></Icon>
);
export const ArrowUpDownIcon = (p) => (
  <Icon {...p}><path d="m21 16-4 4-4-4" /><path d="M17 20V4" /><path d="m3 8 4-4 4 4" /><path d="M7 4v16" /></Icon>
);
export const PlusIcon = (p) => (
  <Icon {...p}><path d="M12 5v14" /><path d="M5 12h14" /></Icon>
);
// Add a passage to a highlight: lines of text, a plus after the last.
export const TextPlusIcon = (p) => (
  <Icon {...p}><path d="M3 6h18" /><path d="M3 12h12" /><path d="M3 18h7" /><path d="M18 13v8" /><path d="M14 17h8" /></Icon>
);
export const MinusIcon = (p) => (
  <Icon {...p}><path d="M5 12h14" /></Icon>
);

// Status & tasks.
export const InfoIcon = (p) => (
  <Icon {...p}><circle cx="12" cy="12" r="9" /><path d="M12 16v-5" /><path d="M12 8h.01" /></Icon>
);
export const HelpCircleIcon = (p) => (
  <Icon {...p}><circle cx="12" cy="12" r="9" /><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.5-3 4" /><path d="M12 17h.01" /></Icon>
);
// A circle struck through: something is off (a tool permission).
export const BanIcon = (p) => (
  <Icon {...p}><circle cx="12" cy="12" r="9" /><path d="m5.6 5.6 12.8 12.8" /></Icon>
);
export const AlertCircleIcon = (p) => (
  <Icon {...p}><path d="M12 8v5" /><path d="M12 16.5h.01" /><circle cx="12" cy="12" r="9" /></Icon>
);
// Report: a flag on its pole (a comment's, a shared page's, an AI reply's Report).
export const FlagIcon = (p) => (
  <Icon {...p}><path d="M4 22V4" /><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1" /></Icon>
);
export const ActivityIcon = (p) => (
  <Icon {...p}><path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2" /></Icon>
);
export const ZapIcon = (p) => (
  <Icon {...p}><path d="M13 2 4.1 12.7a.7.7 0 0 0 .54 1.15H10l-1 8.15L18.9 11.3a.7.7 0 0 0-.54-1.15H12.5z" /></Icon>
);
// Money spent (Settings → AI → Usage's estimated spend).
export const CoinIcon = (p) => (
  <Icon {...p}><circle cx="12" cy="12" r="10" /><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8" /><path d="M12 18V6" /></Icon>
);
export const UploadIcon = (p) => (
  <Icon {...p}><path d="M12 15V3" /><path d="m7 8 5-5 5 5" /><path d="M21 17v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2" /></Icon>
);
export const DownloadIcon = (p) => (
  <Icon {...p}><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M21 17v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2" /></Icon>
);
export const ExportIcon = (p) => (
  <Icon {...p}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></Icon>
);
// Backups: a stack of database platters, for "this account's data as a whole".
export const DatabaseIcon = (p) => (
  <Icon {...p}><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v6c0 1.66 3.58 3 8 3s8-1.34 8-3V5" /><path d="M4 11v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6" /></Icon>
);
export const ImportIcon = (p) => (
  <Icon {...p}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></Icon>
);

// Menus, layout & views.
export const MenuIcon = (p) => (
  <Icon {...p}><line x1="4" y1="6" x2="20" y2="6" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="18" x2="20" y2="18" /></Icon>
);
export const ListIcon = (p) => (
  <Icon {...p}><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></Icon>
);
export const GridIcon = (p) => (
  <Icon {...p}><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /></Icon>
);
export const OutlineIcon = (p) => (
  <Icon {...p}><path d="M16 6H3" /><path d="M16 12H3" /><path d="M16 18H3" /><path d="M21 6h.01" /><path d="M21 12h.01" /><path d="M21 18h.01" /></Icon>
);
export const SlidersIcon = (p) => (
  <Icon {...p}><line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" /><line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" /><line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" /><line x1="1" y1="14" x2="7" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="17" y1="16" x2="23" y2="16" /></Icon>
);
export const HomeIcon = (p) => (
  <Icon {...p}><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" /><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></Icon>
);

// Editing & attachments.
export const PencilIcon = (p) => (
  <Icon {...p}><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" /></Icon>
);
export const PenIcon = (p) => (
  <Icon {...p}><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" /></Icon>
);
export const TrashIcon = (p) => (
  <Icon {...p}><path d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></Icon>
);
export const Trash2Icon = (p) => (
  <Icon {...p}><path d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><line x1="10" y1="11" x2="10" y2="17" /><line x1="14" y1="11" x2="14" y2="17" /></Icon>
);
export const MicIcon = (p) => (
  <Icon {...p}><path d="M12 19v3" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><rect x="9" y="2" width="6" height="12" rx="3" /></Icon>
);
export const PaperclipIcon = (p) => (
  <Icon {...p}><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" /></Icon>
);
export const BookIcon = (p) => (
  <Icon {...p}><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" /></Icon>
);

// Account & settings.
export const UserIcon = (p) => (
  <Icon {...p}><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></Icon>
);
export const BotIcon = (p) => (
  <Icon {...p}><path d="M12 8V4H8" /><rect x="4" y="8" width="16" height="12" rx="2" /><path d="M2 14h2" /><path d="M20 14h2" /><path d="M15 13v2" /><path d="M9 13v2" /></Icon>
);
export const UserPlusIcon = (p) => (
  <Icon {...p}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M19 8v6" /><path d="M22 11h-6" /></Icon>
);
export const UsersIcon = (p) => (
  <Icon {...p}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></Icon>
);
export const LogOutIcon = (p) => (
  <Icon {...p}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></Icon>
);
export const CloudIcon = (p) => (
  <Icon {...p}><path d="M17.5 19a4.5 4.5 0 0 0 .4-8.98A7 7 0 0 0 4.3 12.2 3.5 3.5 0 0 0 6 19z" /></Icon>
);
export const CloudUploadIcon = (p) => (
  <Icon {...p}><path d="M12 13v8" /><path d="m8 17 4-4 4 4" /><path d="M4.4 15.2A5 5 0 0 1 7 6a7 7 0 0 1 13.2 2.3A4.5 4.5 0 0 1 19.6 17" /></Icon>
);
export const CloudOffIcon = (p) => (
  <Icon {...p}><path d="m2 2 20 20" /><path d="M5.8 5.8A7 7 0 0 0 6 19h11.5a4.5 4.5 0 0 0 1.9-.4" /><path d="M21.5 15.4A4.5 4.5 0 0 0 17.5 10h-.8A7 7 0 0 0 9.4 5.2" /></Icon>
);
export const CloudCheckIcon = (p) => (
  <Icon {...p}><path d="m16 13-4.5 4.5L9 15" /><path d="M5 17.74A7 7 0 1 1 15.71 10h1.79a4.5 4.5 0 0 1 1.5 8.74" /></Icon>
);
export const KeyIcon = (p) => (
  <Icon {...p}><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" /></Icon>
);
export const SettingsIcon = (p) => (
  <Icon {...p}><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></Icon>
);

// Settings-pane row glyphs — one per preference, so a pane reads as a list of
// pictures instead of a wall of sentences.
export const CloudDownloadIcon = (p) => (
  <Icon {...p}><path d="M12 13v8" /><path d="m8 17 4 4 4-4" /><path d="M4.4 15.2A5 5 0 0 1 7 6a7 7 0 0 1 13.2 2.3A4.5 4.5 0 0 1 19.6 17" /></Icon>
);
export const MoveVerticalIcon = (p) => (
  <Icon {...p}><path d="M12 3v18" /><path d="m8 7 4-4 4 4" /><path d="m8 17 4 4 4-4" /></Icon>
);
export const MoveHorizontalIcon = (p) => (
  <Icon {...p}><path d="M3 12h18" /><path d="m7 8-4 4 4 4" /><path d="m17 8 4 4-4 4" /></Icon>
);
export const EyeOffIcon = (p) => (
  <Icon {...p}><path d="M10.7 5.1A10 10 0 0 1 12 5c5 0 9 4.5 9 7a11 11 0 0 1-2.2 3.1" /><path d="M6.3 6.4A11.6 11.6 0 0 0 3 12c0 2.5 4 7 9 7a10 10 0 0 0 4.2-.9" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /><path d="m3 3 18 18" /></Icon>
);
export const ScissorsIcon = (p) => (
  <Icon {...p}><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M20 4 8.1 15.9" /><path d="m8.1 8.1 11.9 11.9" /></Icon>
);
export const CornerDownLeftIcon = (p) => (
  <Icon {...p}><path d="m9 10-5 5 5 5" /><path d="M20 4v7a4 4 0 0 1-4 4H4" /></Icon>
);
// The chat queue's Steer: a message turned into the reply under way.
export const CornerDownRightIcon = (p) => (
  <Icon {...p}><path d="m15 10 5 5-5 5" /><path d="M4 4v7a4 4 0 0 0 4 4h12" /></Icon>
);
// A message waiting at the end of the line (the chat queue's rows).
export const ListEndIcon = (p) => (
  <Icon {...p}><path d="M16 5H3" /><path d="M16 12H3" /><path d="M9 19H3" /><path d="m16 16-3 3 3 3" /><path d="M21 5v12a2 2 0 0 1-2 2h-6" /></Icon>
);
export const PanelTopIcon = (p) => (
  <Icon {...p}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18" /></Icon>
);
export const LayoutIcon = (p) => (
  <Icon {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 15h18" /></Icon>
);
// Tab groups (workspace/TabGroups.jsx): a split into columns or rows, and
// every tab back in one group.
export const SplitColumnsIcon = (p) => (
  <Icon {...p}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M12 3v18" /></Icon>
);
export const SplitRowsIcon = (p) => (
  <Icon {...p}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 12h18" /></Icon>
);
export const OnePaneIcon = (p) => (
  <Icon {...p}><rect x="3" y="3" width="18" height="18" rx="2" /></Icon>
);
// Tabs gathered in a bracket, and the bracket gone: a tab group made and undone.
export const TabGroupIcon = (p) => (
  <Icon {...p}><path d="M3 7V5a2 2 0 0 1 2-2h2" /><path d="M17 3h2a2 2 0 0 1 2 2v2" /><path d="M21 17v2a2 2 0 0 1-2 2h-2" />
    <path d="M7 21H5a2 2 0 0 1-2-2v-2" /><rect x="7" y="7" width="7" height="5" rx="1" /><rect x="10" y="12" width="7" height="5" rx="1" /></Icon>
);
export const UngroupIcon = (p) => (
  <Icon {...p}><rect x="5" y="4" width="8" height="6" rx="1" /><rect x="11" y="14" width="8" height="6" rx="1" /></Icon>
);
export const MonitorIcon = (p) => (
  <Icon {...p}><rect x="2" y="3" width="20" height="14" rx="2" /><line x1="8" y1="21" x2="16" y2="21" /><line x1="12" y1="17" x2="12" y2="21" /></Icon>
);
export const MoonIcon = (p) => (
  <Icon {...p}><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" /></Icon>
);
export const ContrastIcon = (p) => (
  <Icon {...p}><circle cx="12" cy="12" r="10" /><path d="M12 18a6 6 0 0 0 0-12v12z" fill="currentColor" stroke="none" /></Icon>
);
export const HardDriveIcon = (p) => (
  <Icon {...p}><path d="M3 12h18" /><path d="M5.5 5h13a2 2 0 0 1 1.8 1.1l1.5 3A2 2 0 0 1 22 10v7a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 .2-.9l1.5-3A2 2 0 0 1 5.5 5z" /><path d="M6.5 15.5h.01" /><path d="M10.5 15.5h.01" /></Icon>
);
export const RefreshIcon = (p) => (
  <Icon {...p}><path d="M21 12a9 9 0 1 1-2.6-6.4" /><path d="M21 3v5h-5" /></Icon>
);
// Two arrows round a circle — "kept in step" (a synced vault), where
// RefreshIcon's single arrow reads as "do it again".
export const SyncIcon = (p) => (
  <Icon {...p}>
    <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" />
    <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /><path d="M8 16H3v5" />
  </Icon>
);
// A synced folder's own folder (lucide's folder-sync): the folder, open at
// its corner for SyncIcon's two arrows, which take `badge`, the tone of its
// sync (library.css .syncBadge: "ok" synced, "pending" syncing, "warn" not
// syncing or offline, "" the folder's colour). Its card, its row, the Files
// window's root and the folder view's heading draw it (ui-design.md "File
// icons"); a card's at the cover's size (`size={null}`, `className="tileGlyph"`).
export const SyncedFolderIcon = ({ badge = "", ...p }) => (
  <Icon {...p}>
    <path d="M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v.5" />
    <g className={`syncBadge${badge ? ` ${badge}` : ""}`}>
      <path d="M12 10v4h4" /><path d="m12 14 1.535-1.605a5 5 0 0 1 8 1.5" />
      <path d="M22 22v-4h-4" /><path d="m22 18-1.535 1.605a5 5 0 0 1-8-1.5" />
    </g>
  </Icon>
);
// Clock with a counter-clockwise arrow — "history" / earlier conversations.
export const HistoryIcon = (p) => (
  <Icon {...p}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l3 2" /></Icon>
);
export const CodeIcon = (p) => (
  <Icon {...p}><path d="m16 18 6-6-6-6" /><path d="m8 6-6 6 6 6" /></Icon>
);
// Curly braces — a block's stored keys (the Properties popover, its JSON view).
export const BracesIcon = (p) => (
  <Icon {...p}><path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1" /><path d="M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1" /></Icon>
);
export const TerminalIcon = (p) => (
  <Icon {...p}><path d="m4 17 6-6-6-6" /><path d="M12 19h8" /></Icon>
);
export const BugIcon = (p) => (
  <Icon {...p}><rect x="8" y="6" width="8" height="14" rx="4" /><path d="M9 8a3 3 0 0 1 6 0" /><path d="M3 11h5" /><path d="M16 11h5" /><path d="m3 18 5-2" /><path d="m16 16 5 2" /><path d="m3.5 5 4 2.5" /><path d="M20.5 5l-4 2.5" /></Icon>
);
export const ServerIcon = (p) => (
  <Icon {...p}><rect x="2" y="3" width="20" height="8" rx="2" /><rect x="2" y="13" width="20" height="8" rx="2" /><path d="M6 7h.01" /><path d="M6 17h.01" /></Icon>
);
export const GlobeIcon = (p) => (
  <Icon {...p}><circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18z" /></Icon>
);
export const TypeIcon = (p) => (
  <Icon {...p}><path d="M4 7V5h16v2" /><path d="M12 5v14" /><path d="M9 19h6" /></Icon>
);
export const LanguagesIcon = (p) => (
  <Icon {...p}><path d="m5 8 6 6" /><path d="m4 14 6-6 2-3" /><path d="M2 5h12" /><path d="M7 2h1" /><path d="m22 22-5-10-5 10" /><path d="M14 18h6" /></Icon>
);
// Languages icon with a slash: translations exist but are hidden.
export const LanguagesOffIcon = (p) => (
  <Icon {...p}><path d="m5 8 6 6" /><path d="m4 14 6-6 2-3" /><path d="M2 5h12" /><path d="M7 2h1" /><path d="m22 22-5-10-5 10" /><path d="M14 18h6" /><path d="M3 3l18 18" /></Icon>
);
export const ShieldIcon = (p) => (
  <Icon {...p}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></Icon>
);
export const HighlightIcon = (p) => (
  <Icon {...p}><path d="m9 11-4 4v3h3l4-4" /><path d="m13 7 4 4" /><path d="M15 3.5 20.5 9 13 16.5 7.5 11z" /><path d="M4 21h16" /></Icon>
);

export const LassoIcon = (p) => (
  <Icon {...p}><path d="M7 22a5 5 0 0 1-2-4" /><path d="M7 16.93c.96.43 1.96.74 2.99.91" /><path d="M3.34 14A6.8 6.8 0 0 1 2 10c0-4.42 4.48-8 10-8s10 3.58 10 8a7.19 7.19 0 0 1-.33 2" /><path d="M5 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" /><path d="M14.33 22h-.09a.35.35 0 0 1-.24-.32v-10a.34.34 0 0 1 .33-.34c.08 0 .15.03.21.08l7.34 6a.33.33 0 0 1-.21.59h-4.49l-2.57 3.85a.35.35 0 0 1-.28.14z" /></Icon>
);
// Eraser modes: a whole squiggle struck out; a line with a piece rubbed out.
export const EraseStrokeIcon = (p) => (
  <Icon {...p}><path d="M3 15c3-6 5-6 8 0s5 6 8 0" /><path d="m5 5 14 14" /></Icon>
);
export const ErasePartialIcon = (p) => (
  <Icon {...p}><path d="M3 12h5" /><path d="M16 12h5" /><rect x="9.5" y="8.5" width="5" height="7" rx="1" /></Icon>
);
export const EraserIcon = (p) => (
  <Icon {...p}><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" /><path d="M22 21H7" /><path d="m5 11 9 9" /></Icon>
);

// PDF viewer chrome.
export const ZoomOutIcon = (p) => (
  <Icon {...p}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /><path d="M8 11h6" /></Icon>
);
export const ZoomInIcon = (p) => (
  <Icon {...p}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /><path d="M8 11h6" /><path d="M11 8v6" /></Icon>
);
export const FitWidthIcon = (p) => (
  <Icon {...p}><path d="M3 5v14" /><path d="M21 5v14" /><path d="M7 12h10" /><path d="m9 9-3 3 3 3" /><path d="m15 9 3 3-3 3" /></Icon>
);
// The whole page in the view: a page inside the view's corners.
export const FitPageIcon = (p) => (
  <Icon {...p}><path d="M3 8V5a2 2 0 0 1 2-2h3" /><path d="M16 3h3a2 2 0 0 1 2 2v3" /><path d="M21 16v3a2 2 0 0 1-2 2h-3" /><path d="M8 21H5a2 2 0 0 1-2-2v-3" /><rect x="8" y="6.5" width="8" height="11" rx="1" /></Icon>
);
export const MinimizeIcon = (p) => (
  <Icon {...p}><path d="M8 3v3a2 2 0 0 1-2 2H3" /><path d="M21 8h-3a2 2 0 0 1-2-2V3" /><path d="M3 16h3a2 2 0 0 1 2 2v3" /><path d="M16 21v-3a2 2 0 0 1 2-2h3" /></Icon>
);
export const MaximizeIcon = (p) => (
  <Icon {...p}><path d="M8 3H5a2 2 0 0 0-2 2v3" /><path d="M21 8V5a2 2 0 0 0-2-2h-3" /><path d="M3 16v3a2 2 0 0 0 2 2h3" /><path d="M16 21h3a2 2 0 0 0 2-2v-3" /></Icon>
);

// Selection-mode glyphs (phone PDF toolbar): I-beam = text selection,
// dashed marquee = rectangle drawing.
export const TextCursorIcon = (p) => (
  <Icon {...p}><path d="M17 22h-1a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4h1" /><path d="M7 22h1a4 4 0 0 0 4-4v-1" /><path d="M7 2h1a4 4 0 0 1 4 4v1" /></Icon>
);
// Handwriting strip: the hand (no tool armed — scroll and select text).
export const HandIcon = (p) => (
  <Icon {...p}><path d="M18 11V6a2 2 0 0 0-4 0v5" /><path d="M14 10V4a2 2 0 0 0-4 0v2" /><path d="M10 10.5V6a2 2 0 0 0-4 0v8" /><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" /></Icon>
);
export const RectSelectIcon = (p) => (
  <Icon {...p}><path d="M5 3a2 2 0 0 0-2 2" /><path d="M19 3a2 2 0 0 1 2 2" /><path d="M21 19a2 2 0 0 1-2 2" /><path d="M5 21a2 2 0 0 1-2-2" /><path d="M9 3h1" /><path d="M9 21h1" /><path d="M14 3h1" /><path d="M14 21h1" /><path d="M3 9v1" /><path d="M21 9v1" /><path d="M3 14v1" /><path d="M21 14v1" /></Icon>
);

export const UndoIcon = (p) => (
  <Icon {...p}><path d="m9 4-5 5 5 5" /><path d="M4 9h10a6 6 0 0 1 0 12" /></Icon>
);
export const RedoIcon = (p) => (
  <Icon {...p}><path d="m15 4 5 5-5 5" /><path d="M20 9H10a6 6 0 0 0 0 12" /></Icon>
);
export const ResizeIcon = (p) => (
  <Icon {...p}><path d="M7 17 17 7M7 11v6h6M11 7h6v6" /></Icon>
);
export const PaletteIcon = (p) => (
  <Icon {...p}><path d="M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.5-3.3 1.8 1.8 0 0 1 1.4-3H18a3 3 0 0 0 3-3A9 9 0 0 0 12 3Z" /><circle cx="7.5" cy="10" r=".6" /><circle cx="11" cy="6.5" r=".6" /><circle cx="16" cy="8" r=".6" /><circle cx="7.5" cy="15" r=".6" /></Icon>
);
// An eyedropper: the colour picker's pick-from-the-screen button.
export const PipetteIcon = (p) => (
  <Icon {...p}><path d="m2 22 1-1h3l9-9" /><path d="M3 21v-3l9-9" /><path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3L9 6l.4-.4a2.1 2.1 0 1 1 3-3L15 6Z" /></Icon>
);
export const LineWidthIcon = (p) => (
  <Icon {...p}><path d="M4 5h16" strokeWidth="1" /><path d="M4 12h16" strokeWidth="3" /><path d="M4 19h16" strokeWidth="5" /></Icon>
);
// One stroke that thickens from a hairline to a full nib: a stylus's
// pressure (Settings › Handwriting › Pressure-sensitive strokes).
export const PressureIcon = (p) => (
  <Icon {...p}><path d="M2 19.5C8 19.5 12.5 4.5 19.5 4a3 3 0 0 1 0 6C13.5 10.5 9 20.5 2 19.5z" fill="currentColor" stroke="none" /></Icon>
);
// A large and a small A: a text box's size.
export const TextSizeIcon = (p) => (
  <Icon {...p}><path d="m2 18 5-12 5 12" /><path d="M4 13.5h6" /><path d="m14 18 3-7 3 7" /><path d="M15.2 15.5h3.6" /></Icon>
);
// A paint bucket: a text box's background.
export const PaintBucketIcon = (p) => (
  <Icon {...p}><path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z" /><path d="m5 2 5 5" /><path d="M2 13h15" /><path d="M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z" /></Icon>
);

// Filled glyphs — bespoke markup, not the stroke wrapper.
export const SparklesIcon = ({ size = 16, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" {...rest}><path d="M12 2l1.9 5.7 5.6 1.8-5.6 1.8L12 17l-1.9-5.7L4.5 9.5l5.6-1.8L12 2z" /><path d="M19 14l.9 2.6 2.6.9-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9L19 14z" /></svg>
);
export const StopIcon = ({ size = 16, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" {...rest}><rect x="5" y="5" width="14" height="14" rx="2" /></svg>
);
export const PlayIcon = ({ size = 16, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" {...rest}><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z" /></svg>
);

// Pin glyph — outline when unpinned, filled when pinned. Shared by the list
// rows, grid tiles, and the pinned strip so the affordance is identical.
export const PinIcon = ({ filled = false, size = 14, ...p }) => (
  <Icon size={size} fill={filled ? "currentColor" : "none"} {...p}>
    <path d="M12 17v5" />
    <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
  </Icon>
);
// Star — outline, filled for a favorite (the model menu's rows).
export const StarIcon = ({ filled = false, ...p }) => (
  <Icon fill={filled ? "currentColor" : "none"} {...p}>
    <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" />
  </Icon>
);

// Big folder glyph for grid tiles (filled, accent-colored via CSS).
export function FolderGlyph() {
  return (
    <svg className="tileGlyph folderGlyph" viewBox="0 0 24 24" fill="currentColor" stroke="none">
      <path d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2z" />
    </svg>
  );
}

// Big label glyph for grid tiles — the flat mirror of FolderGlyph. `dashed`
// is the "No label" pseudo-label: an empty outline, not a tag.
export function LabelGlyph({ dashed } = {}) {
  return (
    <svg className="tileGlyph labelGlyph" viewBox="0 0 24 24"
      fill={dashed ? "none" : "currentColor"} stroke={dashed ? "currentColor" : "none"}
      strokeWidth="1.5" strokeLinejoin="round" strokeDasharray={dashed ? "2.5 2" : undefined}>
      <path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" />
      {dashed ? null : <circle cx="7.5" cy="7.5" r="1.6" fill="var(--bg-card)" />}
    </svg>
  );
}

// A kind's mark (fileIcons.js KIND_MARKS: [tag, attributes] lists) as
// elements, in the stroke of the icon around it.
const kindMark = (kind) => KIND_MARKS[kind].map(([Tag, attrs], i) => <Tag key={i} {...attrs} />);

// Big file glyph — a document sheet with a folded corner, its kind's mark
// on it in its kind's tint (fileIcons.js KIND_MARKS, KIND_TONES; ui-design
// .md "File icons"). `kind` is a synced file's by its name (fileKind);
// without one, `format`, the page's document's (pageDocument(...).format,
// "" for none), says it (glyphKind). A PDF gets a small "PDF" tab so it
// reads as an annotated paper at a glance. `size` draws it as a small kind
// icon (search results, tabs, Ctrl+P, a synced folder's rows), the "PDF"
// lettering a solid band there; without it the surface's CSS sizes the
// tile. The glyph carries its tint as a class (`.pdf`, `.code`, `.data`,
// `.media`), which library.css colours, and its kind as `data-kind`.
// `label`: a short format stamp on the page (the bibliography card's
// "BIB"); a file-format token, so it is not translated.
export function FileGlyph({ kind = "", format = "", label = "", size }) {
  const k = glyphKind(kind, format);
  const small = !!size && size < 24;
  const stamp = k === "pdf" ? "PDF" : label;
  const tone = KIND_TONES[k];
  const [Band, band] = PDF_BAND;
  return (
    <svg className={`tileGlyph fileGlyph${tone ? ` ${tone}` : ""}${size ? " kindGlyph" : ""}`} data-kind={k}
      style={size ? { width: size, height: size } : undefined} aria-hidden="true"
      viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={small ? iconStroke(size) : 1.5} strokeLinecap="round" strokeLinejoin="round">
      <path d={SHEET_PATH} fill="var(--bg-raised)" />
      <path d={FOLD_PATH} />
      {stamp && small ? <Band {...band} /> : stamp ? (
        <text x="12" y="17" textAnchor="middle" fontSize="5" fontWeight="700" fill="currentColor" stroke="none">{stamp}</text>
      ) : kindMark(k)}
    </svg>
  );
}

// A synced folder's directory: FolderIcon's folder with its kind's mark in
// its body (fileIcons.js folderKind, KIND_MARKS), the plain folder for
// none. An open directory keeps it: its row's chevron says it is open.
export const FolderKindIcon = ({ kind = "", ...p }) => {
  const marked = Object.hasOwn(KIND_MARKS, kind);
  return (
    <Icon data-kind={marked ? kind : undefined} {...p}>
      <path d={FOLDER_PATH} />
      {marked ? <g transform={`translate(0 ${FOLDER_MARK_SHIFT})`}>{kindMark(kind)}</g> : null}
    </Icon>
  );
};
export const ChevronLeftIcon = (p) => (
  <Icon {...p}><path d="m15 18-6-6 6-6" /></Icon>
);
// The offline copy's sync surfaces (collaboration/MirrorPopover.jsx,
// MergeResolver.jsx): a merge, a detached link, a cadence, a "more" menu.
export const MergeIcon = (p) => (
  <Icon {...p}><circle cx="18" cy="18" r="3" /><circle cx="6" cy="6" r="3" /><path d="M6 21V9a9 9 0 0 0 9 9" /></Icon>
);
export const UnlinkIcon = (p) => (
  <Icon {...p}>
    <path d="m18.84 12.25 1.72-1.71h-.02a5.004 5.004 0 0 0-.12-7.07 5.006 5.006 0 0 0-6.95 0l-1.72 1.71" />
    <path d="m5.17 11.75-1.71 1.71a5.004 5.004 0 0 0 .12 7.07 5.006 5.006 0 0 0 6.95 0l1.71-1.71" />
    <path d="M8 2v3" /><path d="M2 8h3" /><path d="M16 19v3" /><path d="M19 16h3" />
  </Icon>
);
export const ClockIcon = (p) => (
  <Icon {...p}><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></Icon>
);
export const AlarmClockIcon = (p) => (
  <Icon {...p}><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2 2" /><path d="M5 3 2 6" /><path d="m22 6-3-3" /><path d="M6.38 18.7 4 21" /><path d="M17.64 18.67 20 21" /></Icon>
);
export const MoreIcon = (p) => (
  <Icon {...p}><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /><circle cx="5" cy="12" r="1" /></Icon>
);
// The ⋮⋮ grip that drags a note row or a bar item: an icon rather than two
// ⋮ glyphs, whose width is the font's (34 px on Linux, where an 18 px handle
// grew and pushed the row's + out of the pane).
export const GripIcon = (p) => (
  <Icon {...p}><circle cx="9" cy="5" r="1" /><circle cx="9" cy="12" r="1" /><circle cx="9" cy="19" r="1" /><circle cx="15" cy="5" r="1" /><circle cx="15" cy="12" r="1" /><circle cx="15" cy="19" r="1" /></Icon>
);
export const KeyboardIcon = (p) => (
  <Icon {...p}><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M6 9h.01" /><path d="M10 9h.01" /><path d="M14 9h.01" /><path d="M18 9h.01" /><path d="M6 13h.01" /><path d="M18 13h.01" /><path d="M9 13h6" /><path d="M8 16h8" /></Icon>
);
// Settings → Keyboard, the command palette and the editing bar: one glyph
// per command (app/commandIcons.jsx) — text marks, outliner moves, the keys
// themselves.
export const BoldIcon = (p) => (
  <Icon {...p}><path d="M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8" /></Icon>
);
export const ItalicIcon = (p) => (
  <Icon {...p}><path d="M19 4h-9" /><path d="M14 20H5" /><path d="M15 4 9 20" /></Icon>
);
export const UnderlineIcon = (p) => (
  <Icon {...p}><path d="M6 4v6a6 6 0 0 0 12 0V4" /><path d="M4 20h16" /></Icon>
);
export const StrikethroughIcon = (p) => (
  <Icon {...p}><path d="M16 4H9a3 3 0 0 0-2.83 4" /><path d="M14 12a4 4 0 0 1 0 8H6" /><path d="M4 12h16" /></Icon>
);
export const IndentIcon = (p) => (
  <Icon {...p}><path d="M21 6H11" /><path d="M21 12H11" /><path d="M21 18H11" /><path d="m3 8 4 4-4 4" /></Icon>
);
export const OutdentIcon = (p) => (
  <Icon {...p}><path d="M21 6H11" /><path d="M21 12H11" /><path d="M21 18H11" /><path d="m7 8-4 4 4 4" /></Icon>
);
export const CollapseIcon = (p) => (
  <Icon {...p}><path d="m7 20 5-5 5 5" /><path d="m7 4 5 5 5-5" /></Icon>
);
export const ExpandIcon = (p) => (
  <Icon {...p}><path d="m7 15 5 5 5-5" /><path d="m7 9 5-5 5 5" /></Icon>
);
export const SquareCheckIcon = (p) => (
  <Icon {...p}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="m9 12 2 2 4-4" /></Icon>
);
// Lines with a magnifier — search across everything, not just this page.
export const TextSearchIcon = (p) => (
  <Icon {...p}><path d="M21 5H3" /><path d="M10 12H3" /><path d="M10 19H3" /><circle cx="17" cy="15" r="3" /><path d="m21 19-1.9-1.9" /></Icon>
);
// Lines of text inside a scanner's corners (lucide's scan-text): the words
// of a scanned page read from its picture.
export const ScanTextIcon = (p) => (
  <Icon {...p}><path d="M3 7V5a2 2 0 0 1 2-2h2" /><path d="M17 3h2a2 2 0 0 1 2 2v2" /><path d="M21 17v2a2 2 0 0 1-2 2h-2" /><path d="M7 21H5a2 2 0 0 1-2-2v-2" /><path d="M7 8h8" /><path d="M7 12h10" /><path d="M7 16h6" /></Icon>
);
export const BackspaceIcon = (p) => (
  <Icon {...p}><path d="M10 5a2 2 0 0 0-1.34.52l-6.33 5.74a1 1 0 0 0 0 1.48l6.33 5.74A2 2 0 0 0 10 19h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z" /><path d="m12 9 6 6" /><path d="m18 9-6 6" /></Icon>
);
export const SlashIcon = (p) => (
  <Icon {...p}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M9 15 15 9" /></Icon>
);
// The "/" a skill is typed with, bare: a skill's row in Settings, where
// boxed glyphs down a column would read as checkboxes.
export const SlashMarkIcon = (p) => (
  <Icon {...p}><path d="M15.5 4 8.5 20" /></Icon>
);
// A block with a "+" above it — a new block before this one.
export const InsertAboveIcon = (p) => (
  <Icon {...p}><rect x="3" y="13" width="18" height="8" rx="2" /><path d="M12 3v6" /><path d="M9 6h6" /></Icon>
);
// …and below it: a new block after this one.
export const InsertBelowIcon = (p) => (
  <Icon {...p}><rect x="3" y="3" width="18" height="8" rx="2" /><path d="M12 15v6" /><path d="M9 18h6" /></Icon>
);
// Inline math (the editing bar's $…$).
export const SigmaIcon = (p) => (
  <Icon {...p}><path d="M18 7V5a1 1 0 0 0-1-1H6.5a.5.5 0 0 0-.4.8l4.5 6a2 2 0 0 1 0 2.4l-4.5 6a.5.5 0 0 0 .4.8H17a1 1 0 0 0 1-1v-2" /></Icon>
);
// Three lines, the middle one crossed out — delete the caret's line.
export const DeleteLineIcon = (p) => (
  <Icon {...p}><path d="M3 6h18" /><path d="M3 12h10" /><path d="M3 18h18" /><path d="m17 10 4 4" /><path d="m21 10-4 4" /></Icon>
);
// The "/" menu's insertions (editor/SlashMenu.jsx): headings, a numbered
// list, a quote, a callout, a divider, block math and code (the inline
// glyph in a box), a diagram, a table, an image, the date, an embedded
// block and a sheet to write on.
export const Heading1Icon = (p) => (
  <Icon {...p}><path d="M4 12h8" /><path d="M4 18V6" /><path d="M12 18V6" /><path d="m17 12 3-2v8" /></Icon>
);
export const Heading2Icon = (p) => (
  <Icon {...p}><path d="M4 12h8" /><path d="M4 18V6" /><path d="M12 18V6" /><path d="M21 18h-4c0-4 4-3 4-6 0-1.5-2-2.5-4-1" /></Icon>
);
export const Heading3Icon = (p) => (
  <Icon {...p}><path d="M4 12h8" /><path d="M4 18V6" /><path d="M12 18V6" /><path d="M17.5 10.5c1.7-1 3.5 0 3.5 1.5a2 2 0 0 1-2 2" /><path d="M17 17.5c2 1.5 4 .3 4-1.5a2 2 0 0 0-2-2" /></Icon>
);
export const ListOrderedIcon = (p) => (
  <Icon {...p}><path d="M10 6h11" /><path d="M10 12h11" /><path d="M10 18h11" /><path d="M4 6h1v4" /><path d="M4 10h2" /><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1" /></Icon>
);
// Quotation marks ("99"): a citation wherever one is made or set (Copy
// citation, Copy with citation, Settings → Citations, the agent's cite), and
// a passage quoted into the chat (a PDF passage, a quote from the
// conversation). A quote block is TextQuoteIcon.
export const QuoteMarkIcon = (p) => (
  <Icon {...p}><path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z" /><path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z" /></Icon>
);
// A box with a "!" — a callout, written > [!note].
export const CalloutIcon = (p) => (
  <Icon {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 8v4" /><path d="M12 16h.01" /></Icon>
);
// A rule with the content above and below pushed apart.
export const DividerIcon = (p) => (
  <Icon {...p}><path d="M3 12h18" /><path d="m8 8 4-4 4 4" /><path d="m16 16-4 4-4-4" /></Icon>
);
export const SquareSigmaIcon = (p) => (
  <Icon {...p}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M16 8.9V7H8l4 5-4 5h8v-1.9" /></Icon>
);
export const SquareCodeIcon = (p) => (
  <Icon {...p}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="m10 9-3 3 3 3" /><path d="m14 15 3-3-3-3" /></Icon>
);
// Two boxes joined by an elbow — a flowchart.
export const DiagramIcon = (p) => (
  <Icon {...p}><rect x="3" y="3" width="8" height="8" rx="2" /><path d="M7 11v4a2 2 0 0 0 2 2h4" /><rect x="13" y="13" width="8" height="8" rx="2" /></Icon>
);
export const TableIcon = (p) => (
  <Icon {...p}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18" /><path d="M3 15h18" /><path d="M12 3v18" /></Icon>
);
export const ImageIcon = (p) => (
  <Icon {...p}><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" /></Icon>
);
export const CalendarIcon = (p) => (
  <Icon {...p}><path d="M8 2v4" /><path d="M16 2v4" /><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M3 10h18" /></Icon>
);
// A block set into the lines of text — another block shown in place.
export const EmbedIcon = (p) => (
  <Icon {...p}><path d="M3 4h18" /><rect x="3" y="8" width="18" height="8" rx="2" /><path d="M7 12h10" /><path d="M3 20h12" /></Icon>
);
// A ring-bound notebook with a pen — a sheet of paper to write on by hand.
export const NotebookPenIcon = (p) => (
  <Icon {...p}><path d="M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4" /><path d="M2 6h4" /><path d="M2 10h4" /><path d="M2 14h4" /><path d="M2 18h4" /><path d="M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z" /></Icon>
);
// The handwriting clipboard (ink/InkLayer.jsx, app/commandIcons.jsx): paste,
// and the two mirrors of the selection menu (a shape, its reflection and
// the axis between).
export const ClipboardIcon = (p) => (
  <Icon {...p}><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="M9 12h6" /><path d="M9 16h6" /></Icon>
);
export const FlipHIcon = (p) => (
  <Icon {...p}><path d="M12 3v18" strokeDasharray="2 2" /><path d="M9 7 4 12l5 5V7Z" /><path d="m15 7 5 5-5 5V7Z" fill="currentColor" stroke="none" /></Icon>
);
export const FlipVIcon = (p) => (
  <Icon {...p}><path d="M3 12h18" strokeDasharray="2 2" /><path d="M7 9l5-5 5 5H7Z" /><path d="m7 15 5 5 5-5H7Z" fill="currentColor" stroke="none" /></Icon>
);
// A picture's menu (markup/PictureLayer.jsx): the crop marks of a
// rectangle, two squares with the one in front or behind the other, and a
// padlock shut and open.
export const LockIcon = (p) => (
  <Icon {...p}><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></Icon>
);
export const UnlockIcon = (p) => (
  <Icon {...p}><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 9.9-1" /></Icon>
);
export const CropIcon = (p) => (
  <Icon {...p}><path d="M6 2v14a2 2 0 0 0 2 2h14" /><path d="M18 22V8a2 2 0 0 0-2-2H2" /></Icon>
);
export const BringToFrontIcon = (p) => (
  <Icon {...p}><rect x="8" y="8" width="8" height="8" rx="2" /><path d="M4 10a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2" /><path d="M14 20a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2v-4a2 2 0 0 0-2-2" /></Icon>
);
export const SendToBackIcon = (p) => (
  <Icon {...p}><rect x="14" y="14" width="8" height="8" rx="2" /><rect x="2" y="2" width="8" height="8" rx="2" /><path d="M7 14v1a2 2 0 0 0 2 2h1" /><path d="M14 7h1a2 2 0 0 1 2 2v1" /></Icon>
);
// A paintbrush: the pen styles of the selection menu's Style button.
export const BrushIcon = (p) => (
  <Icon {...p}><path d="m14.6 4.4 5 5" /><path d="M20.5 3.5a2.1 2.1 0 0 0-3 0L9 12l3 3 8.5-8.5a2.1 2.1 0 0 0 0-3Z" /><path d="M9 12c-3 0-5 2-5 5 0 1.5-1 3-2 3 3 0 7 0 8-3a3.3 3.3 0 0 0-1-5Z" /></Icon>
);
// The tool strip's modifiers (markup/MarkupToolbar.jsx): the ruler, the
// Shapes tool, the zoom window, a line stamped along the ruler, and the
// glyphs of the Shapes tool's kinds.
export const RulerIcon = (p) => (
  <Icon {...p}><path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z" /><path d="m14.5 12.5 2-2" /><path d="m11.5 9.5 2-2" /><path d="m8.5 6.5 2-2" /><path d="m17.5 15.5 2-2" /></Icon>
);
export const ShapesIcon = (p) => (
  <Icon {...p}><path d="M8.3 10a.7.7 0 0 1-.63-1.08L11.4 3a.7.7 0 0 1 1.2-.04l3.7 5.94a.7.7 0 0 1-.57 1.1Z" /><rect x="3" y="14" width="7" height="7" rx="1" /><circle cx="17.5" cy="17.5" r="3.5" /></Icon>
);
// A window with its docked panel along the bottom and a magnifier above.
export const ZoomWindowIcon = (p) => (
  <Icon {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 14.5h18" /><circle cx="10.5" cy="8.75" r="2.5" /><path d="m12.4 10.6 1.8 1.8" /></Icon>
);
// A ruler with its ticks, and the line drawn along it.
export const StampLineIcon = (p) => (
  <Icon {...p}><rect x="3" y="4" width="18" height="7" rx="1" /><path d="M7 4v3" /><path d="M11 4v2" /><path d="M15 4v3" /><path d="M3 17.5h18" /></Icon>
);
export const ShapeLineIcon = (p) => (
  <Icon {...p}><path d="M5 19 19 5" /></Icon>
);
export const ShapeArrowIcon = (p) => (
  <Icon {...p}><path d="M5 19 19 5" /><path d="M10 5h9v9" /></Icon>
);
export const ShapeRectIcon = (p) => (
  <Icon {...p}><rect x="4" y="6" width="16" height="12" rx="1" /></Icon>
);
export const ShapeEllipseIcon = (p) => (
  <Icon {...p}><ellipse cx="12" cy="12" rx="9" ry="6.5" /></Icon>
);

// The recording player (recording/PlayerBar.jsx) and pill (RecordingPill.jsx).
export const PauseIcon = ({ size = 16, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" {...rest}><rect x="5" y="4" width="5" height="16" rx="1.5" /><rect x="14" y="4" width="5" height="16" rx="1.5" /></svg>
);
export const Back10Icon = (p) => (
  <Icon {...p}><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /><text x="7.5" y="16" fontSize="8" fontFamily="inherit" fontWeight="600" stroke="none" fill="currentColor">10</text></Icon>
);
export const Forward10Icon = (p) => (
  <Icon {...p}><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 4v5h-5" /><text x="7.5" y="16" fontSize="8" fontFamily="inherit" fontWeight="600" stroke="none" fill="currentColor">10</text></Icon>
);
export const SkipBackIcon = (p) => (
  <Icon {...p}><polygon points="19 20 9 12 19 4 19 20" /><line x1="5" y1="19" x2="5" y2="5" /></Icon>
);
export const SkipForwardIcon = (p) => (
  <Icon {...p}><polygon points="5 4 15 12 5 20 5 4" /><line x1="19" y1="5" x2="19" y2="19" /></Icon>
);
export const BookmarkIcon = (p) => (
  <Icon {...p}><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" /></Icon>
);
export const LocateIcon = (p) => (
  <Icon {...p}><line x1="2" y1="12" x2="5" y2="12" /><line x1="19" y1="12" x2="22" y2="12" /><line x1="12" y1="2" x2="12" y2="5" /><line x1="12" y1="19" x2="12" y2="22" /><circle cx="12" cy="12" r="7" /></Icon>
);
