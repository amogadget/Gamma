// One glyph per command, for the surfaces that list them: Settings →
// Keyboard, the command palette and the touch editing bar
// (editor/EditBar.jsx). Kept apart from the catalogs
// (app/appCommands.js, editor/blockCommands.js) so those stay plain
// modules the node tests import. Each glyph is the one the same action
// wears elsewhere (header, account menu, block menu); a command missing
// here falls back to a plain action glyph (ZapIcon), never one that
// passes for another command (the palette's own ">_" is app.commandPalette's).
// FIXED_KEY_ICONS covers commands.js's fixedKeys() rows.
import {
  ArrowDownIcon, ArrowLeftIcon, ArrowUpIcon, BackspaceIcon, BoldIcon, BookIcon, BracesIcon, BugIcon, ChevronDownIcon, ChevronRightIcon,
  ChevronUpIcon, ClipboardIcon, CodeIcon, CollapseIcon, CopyIcon, CornerDownLeftIcon, DatabaseIcon, DeleteLineIcon, DuplicateIcon,
  DownloadIcon, ExpandIcon, ExportIcon, FileIcon, FilePlusIcon, FileTextIcon, FolderFilesIcon, HelpCircleIcon, HighlightIcon,
  ImportIcon, IndentIcon, InfoIcon, InsertAboveIcon, InsertBelowIcon, ItalicIcon, KeyboardIcon, LanguagesIcon, LinkIcon,
  MarkdownIcon, MergeIcon, MessageSquareIcon, OutdentIcon, OutlineIcon, PaperclipIcon, PaperIcon, PencilIcon, PlusIcon, QuoteMarkIcon,
  RectSelectIcon, RedoIcon, ScissorsIcon, SearchIcon, SettingsIcon, SigmaIcon, SlashIcon, SparklesIcon, SplitColumnsIcon, SquareCheckIcon,
  StrikethroughIcon, TerminalIcon, TextCursorIcon, TextQuoteIcon, TextSearchIcon, Trash2Icon, UnderlineIcon, UndoIcon, UsersIcon, XIcon,
  ZapIcon,
} from "../shared/ui/Icons";

const COMMAND_ICONS = {
  "app.search": SearchIcon,
  "app.searchAll": TextSearchIcon,
  "app.quickOpen": FileTextIcon,
  "app.commandPalette": TerminalIcon,
  "app.back": ArrowLeftIcon,
  "app.closeTab": XIcon,
  "app.undo": UndoIcon,
  "app.redo": RedoIcon,
  "app.renameTitle": PencilIcon,
  "app.toggleChat": SparklesIcon, // the View menu's AI Chat
  "app.toggleComments": MessageSquareIcon,
  "app.togglePdf": PaperIcon,
  "app.toggleNotes": OutlineIcon,
  "app.toggleFiles": FolderFilesIcon, // as the Files window's
  "app.splitRight": SplitColumnsIcon,
  "app.joinGroups": MergeIcon,
  "app.settings": SettingsIcon,
  "app.help": HelpCircleIcon, // as the account menu's Help
  "app.keyboardSettings": KeyboardIcon,
  "app.workspaces": UsersIcon,
  "app.share": LinkIcon,
  "app.metadata": InfoIcon,
  "app.pageProperties": BracesIcon, // as the menus' Properties
  "app.attach": PaperclipIcon,
  "app.exportAnnotated": HighlightIcon,
  "app.exportNotesPdf": FileTextIcon,
  "app.exportMarkdown": MarkdownIcon,
  "app.downloadPdf": DownloadIcon,
  "app.newPage": FilePlusIcon,
  "app.recentlyDeleted": Trash2Icon,
  "app.deletePages": Trash2Icon,
  "app.copyCitation": QuoteMarkIcon, // as the page menu's Copy citation
  "app.copyBibliography": BookIcon,
  "app.import": ImportIcon,
  "app.exportObsidian": FolderFilesIcon,
  "app.exportGamma": DatabaseIcon,
  "app.reportProblem": BugIcon,
  "ink.copy": CopyIcon,
  "ink.cut": ScissorsIcon,
  "ink.paste": ClipboardIcon,
  "ink.duplicate": DuplicateIcon,
  "ink.selectAll": RectSelectIcon,
  "pdf.areaDrag": RectSelectIcon, // as the viewer's rectangle mode
  "pdf.peekOriginal": LanguagesIcon, // as the 文A button
  "pdf.toggleTranslation": LanguagesIcon,
  "pdf.textHighlighter": HighlightIcon, // as the strip's highlighters
  "pdf.nextHighlighter": HighlightIcon,
  "pdf.translatePage": FileIcon, // as the translate menu's rows
  "pdf.translateDocument": BookIcon,
  "block.up": ChevronUpIcon,
  "block.down": ChevronDownIcon,
  "block.moveUp": ArrowUpIcon,
  "block.moveDown": ArrowDownIcon,
  "block.duplicateUp": CopyIcon,
  "block.duplicateDown": CopyIcon,
  "block.deleteLine": DeleteLineIcon,
  "block.newAbove": InsertAboveIcon,
  "block.newBelow": InsertBelowIcon,
  "block.lineBreak": CornerDownLeftIcon,
  "block.insertMenu": SlashIcon,
  "block.indent": IndentIcon,
  "block.outdent": OutdentIcon,
  "block.fold": CollapseIcon,
  "block.unfold": ExpandIcon,
  "block.todo": SquareCheckIcon,
  "block.quote": TextQuoteIcon,
  "block.selectAll": TextCursorIcon,
  "block.bold": BoldIcon,
  "block.italic": ItalicIcon,
  "block.underline": UnderlineIcon,
  "block.code": CodeIcon,
  "block.strike": StrikethroughIcon,
  "block.highlight": HighlightIcon,
  "block.link": LinkIcon,
  "block.math": SigmaIcon,
  "block.nextSlot": ChevronRightIcon,
  "block.addToChat": SparklesIcon, // as the handle menu's Add to chat
  "block.comment": MessageSquareIcon,
  "block.properties": BracesIcon, // as the handle menu's Properties
  "block.moveToPage": ExportIcon,
  "block.delete": Trash2Icon,
};

export const commandIcon = (cmd) => COMMAND_ICONS[cmd?.id] || ZapIcon;

export const FIXED_KEY_ICONS = {
  newNote: PlusIcon,
  lineBreak: CornerDownLeftIcon,
  indent: IndentIcon,
  backspace: BackspaceIcon,
  fold: ChevronRightIcon,
  slash: SlashIcon,
  escape: XIcon,
  selectStep: ChevronDownIcon,
  selectMove: ArrowUpIcon,
  selectEdit: TextCursorIcon,
  selectDelete: Trash2Icon,
  selectIndent: IndentIcon,
  selectCopy: CopyIcon,
  selectPaste: ClipboardIcon,
  selectAll: RectSelectIcon,
  selectMenu: SlashIcon,
};
