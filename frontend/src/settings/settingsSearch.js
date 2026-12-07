// Settings search (docs/dev/settings.md): the catalog the dialog's search box
// reads, apart from settingsNavigation.js so App, which only resolves pane
// names, does not load it before the dialog opens.
import { t } from "../shared/i18n/i18n.js";
import { PAGE_HEADER_ITEMS } from "../app/pageHeaderItems.js";
import { barItemWords } from "./barItemWords.js";
import { TOPBAR_ITEMS } from "../app/topbarItems.js";
import { VIEWER_TOOL_ITEMS } from "../app/viewerToolItems.js";
import { MAX_SHOWN_PRESETS } from "../shared/model/markStyle.js";
import { CHAT_KIND_TEXT, PERMISSION_TEXT } from "../chat/toolCatalog.js";

// Search names the actual setting, including settings on the second-level
// AI pages. Each entry: the pane, the setting's label (the `data-setting` the
// jump focuses — a Row's label, a Section's or PaneHead's title), the
// section it sits in and its one-line hint (the row's own words, same t()
// key), English synonyms, and — for a setting one level down, inside a
// workspace's Manage page or a row's menu — the `target` that is on the pane
// itself. tests/settingsSearch.test.mjs checks every target against its
// pane's source. An admin-only section of a pane everyone has (Backups ›
// Backup destinations, Maintenance › OCR) is wrapped in `admin()`, a setting shown only under a
// native host with a capability (Handwriting › the pen section, in
// the iPad and Android apps) in `hostOnly(flags, entry)`, a flag or the list
// of flags its row is shown under: the host's own, or those hostCaps
// derives from them. One shown in every app takes `platform`, which every
// host declares. One only the desktop app reads (Reading › Opening & replacing PDFs › Add opened PDFs to the library) is
// wrapped in `desktopOnly`, and a finger's row, drawn only on a touch screen
// (Handwriting › This device › Draws with, Undo with fingers), in `touchOnly`.
const e = (pane, label, section, hint, keywords, target) => ({ pane, label, section, hint, keywords, target: target || label });
const admin = (entry) => ({ ...entry, admin: true });
const hostOnly = (flags, entry) => ({ ...entry, host: [].concat(flags) });
const desktopOnly = (entry) => ({ ...entry, desktop: true });
const touchOnly = (entry) => ({ ...entry, touch: true });
// What people call a proxy setting, shared by every row of Server › Network proxy.
const PROXY_WORDS = "proxy http https socks socks5 vpn clash v2ray network firewall no_proxy bypass internet china";
const entries = [
  e("server", t("Public server URL"), t("This server"), t("The address people, apps and assistants reach this server at"), "public address HTTPS HTTP LAN NAS remote proxy OAuth MCP assistant sign-in"),
  e("appearance", t("Theme"), null, t("System, light, dark and five more"), "dark light gamma amber gold sepia solarized gray system colors"),
  e("translation", t("Interface language"), t("Languages"), t("Menus and messages, not your notes or PDFs"), "interface text locale english chinese 中文 语言"),
  e("appearance", t("Dark PDF pages"), t("Theme"), t("Light text on a dark page; figures invert too"), "flip invert page colors night gamma dark follow match system auto with theme always"),
  // the groups sit in the Colors card under its rows, Add group on its rule
  e("appearance", t("Color groups"), t("Colors"), t("The groups of swatches the pickers offer, each yours to edit"), "palette swatches colours colors alpha opacity transparency add group delete duplicate rename",
    t("Colors")),
  e("appearance", t("Text highlights"), t("Colors"), t("The selection bar and a highlight's menu"), "palette highlight colours colors popup swatches group used for"),
  e("toolbars", t("Text highlighters"), t("Text highlighters"), t("Up to {n} show on the strip; keys 1–9 choose them in this order", { n: MAX_SHOWN_PRESETS }), "highlighter preset style underline wavy squiggly strikethrough strikeout colour color definition question disputed strip key duplicate copy add hidden name selection bar order position move"),
  e("appearance", t("Ink highlights"), t("Colors"), t("Highlighter pens on the handwriting strip"), "palette highlighter presets colours colors tool strip handwriting used for"),
  e("appearance", t("Ink pens"), t("Colors"), t("Pens on the handwriting strip"), "palette pen presets ink colours colors tool strip handwriting used for"),
  e("appearance", t("Text boxes"), t("Colors"), t("Typed text boxes on a page"), "palette text box colours colors used for"),
  // the section's action, on its rule
  e("appearance", t("Reset colors"), t("Colors"), t("The default groups and colors back, with Undo"), "palette default restore reset colours swatches groups",
    t("Colors")),
  e("appearance", t("Interface size"), t("Interface"), t("Text, buttons, icons and switches"), "zoom text buttons controls scale touch"),
  e("appearance", t("Status bar"), t("Interface"), t("Show the latest activity below your tabs"), "notifications messages"),
  e("appearance", t("Inbox notifications"), t("Interface"), t("New inbox items pop up on this device, once each"), "system notifications desktop alerts bell mentions comments replies push"),
  e("appearance", t("Thumbnails"), t("Library"), t("Preview the page you last read"), "recents recently viewed snapshots library home display cards"),
  e("appearance", t("Folders"), t("Library"), t("Show the folders a file belongs to"), "file folder chips library home display cards"),
  e("appearance", t("Labels"), t("Library"), t("Show the labels on a file"), "file labels tags chips library home display cards"),
  e("toolbars", t("Toolbars"), null, t("The top bar's, the page header's and the viewer strip's buttons, and the text highlighters"),
    "toolbar toolbars customize customise buttons strip bar layout arrange order show hide"),
  // Top bar, Page header and Viewer tools: a tile per item of
  // app/topbarItems.js, app/pageHeaderItems.js and app/viewerToolItems.js
  // (its data-setting the label, so the jump lands on it), its hint and
  // synonyms
  ...TOPBAR_ITEMS.map((item) => e("toolbars", t(item.label), t("Top bar"), t(barItemWords("topbar", item.id).hint),
    `topbar top bar header toolbar button show hide order reorder arrange drag move position account menu${item.places ? " pane split side by side" : ""}${item.phone === false ? " phone more" : ""} ${barItemWords("topbar", item.id).keywords}`)),
  ...VIEWER_TOOL_ITEMS.map((item) => e("toolbars", t(item.label), t("Viewer tools"), t(barItemWords("viewer-tools", item.id).hint),
    `viewer tools strip side toolbar PDF notebook picture button show hide order reorder arrange drag move position ${barItemWords("viewer-tools", item.id).keywords}`)),
  ...PAGE_HEADER_ITEMS.map((item) => e("toolbars", t(item.label), t("Page header"), t(barItemWords("page-header", item.id).hint),
    `page header title button show hide order reorder arrange drag move more menu ${barItemWords("page-header", item.id).keywords}`)),
  e("diagnostics", t("Help"), t("Support"), t("Short animated guides to everything in Gamma"), "help guide guides tutorial tutorials how to manual documentation animation topics F1"),
  e("diagnostics", t("Show tips"), t("Support"), t("A one-line tip the first time you do something, at most one per session"), "tips hints suggestions onboarding tours guide help"),
  e("diagnostics", t("Show tips again"), t("Support"), t("Tips you have seen or dismissed come back"), "reset tips hints again restore dismissed seen tours onboarding"),
  e("reading", t("Page direction"), t("Viewing PDFs"), t("Pages one under another, or side by side"), "page direction horizontal vertical scroll scrolling across down side by side layout spread book flip PDF"),
  e("reading", t("Smooth wheel scrolling"), t("Viewing PDFs"), t("Glide one mouse-wheel notch at a time instead of jumping"), "smooth scroll scrolling mouse wheel animation glide PDF"),
  // no row: the search panel's own arrow sets it, and the next search opens
  // the way the last was left; the entry says so where a reader looks
  e("reading", t("How search opens"), t("Viewing PDFs"), t("The arrow before the search box; it opens as you left it"),
    "search panel find bar compact expand details results Ctrl+F", t("Viewing PDFs")),
  e("reading", t("Annotations inside a PDF"), t("Opening & replacing PDFs"), t("They become Gamma highlights; the file keeps or drops its own"),
    "imported annotations embedded hide strip keep remove originals highlights PDF Acrobat"),
  e("reading", t("Open-access fallback"), t("Opening & replacing PDFs"), t("Fetch a free copy when a publisher blocks the PDF"), "download PDF publisher free library"),
  e("reading", t("Auto-fetch metadata"), t("Opening & replacing PDFs"), t("Title, authors and BibTeX on first open"), "title authors BibTeX DOI library"),
  e("reading", t("Save external PDFs"), t("Opening & replacing PDFs"), t("Keep a server copy of PDFs opened from a URL"), "download storage offline URL library"),
  desktopOnly(e("reading", t("Add opened PDFs to the library"), t("Opening & replacing PDFs"), t("In the desktop app, a PDF opened from this computer goes into the library"),
    "desktop open with file computer disk opened files read in place store library")),
  e("reading", t("Highlight matching"), t("Opening & replacing PDFs"), t("How alike changed text must read for a highlight to move"),
    "replace new version highlights relocate move rough fuzzy exact exactly strict loose loosely match threshold slider percent similarity alike short passage characters dashed"),
  e("reading", t("Enter makes"), t("Notes"), t("A new note or a new line; Shift+Enter makes the other"), "enter key new note line break notes shift return keyboard"),
  e("reading", t("Linked from"), t("Notes"), t("List the pages whose notes link to this one"), "backlinks linked mentions references links notes"),
  // the section's action, on its rule
  e("handwriting", t("Reset pens"), t("Your pens"), t("The strip's pens and highlighters back to the default seven"), "handwriting pen highlighter tool strip presets default restore reset ink",
    t("Your pens")),
  e("handwriting", t("Pens and highlighters"), t("Your pens"), t("Pick one to change it, drag one to reorder; on the tool strip, click the armed pen again"),
    "handwriting pen highlighter tool strip presets colors colours widths style brush pencil calligraphy smoothing dash order reorder hide show duplicate remove edit configure ink"),
  // the eraser's two account choices have no row: the strip's eraser
  // options set them; their entries say where
  e("handwriting", t("Erases"), t("Your pens"), t("On the tool strip, click the armed eraser again for its options"), "handwriting eraser filter pens highlighters only ink",
    t("Your pens")),
  e("handwriting", t("Back to last tool"), t("Your pens"), t("On the tool strip, click the armed eraser again for its options"), "handwriting eraser returns last tool auto deselect back previous pen ink",
    t("Your pens")),
  e("handwriting", t("Draw and hold"), t("Gestures"), t("Hold the pen still to straighten a line or clean up a shape"), "handwriting straight line shape circle rectangle snap recognise hold pen ink gesture"),
  e("handwriting", t("Scribble to erase"), t("Gestures"), t("A dense back-and-forth with the pen erases the ink under it"), "handwriting scratch out scribble erase gesture pen ink"),
  touchOnly(e("handwriting", t("Draws with"), t("This device"), t("What draws while the handwriting tools are open"), "handwriting pen only finger touch stylus ink")),
  e("handwriting", t("Stylus draws on PDFs right away"), t("This device"), t("Without opening the tools first"), "handwriting pen ink stylus select text"),
  e("handwriting", t("Pressure-sensitive strokes"), t("This device"), t("Pen strokes thicken with pressure"), "handwriting pen ink width"),
  touchOnly(e("handwriting", t("Undo with fingers"), t("This device"), t("Two fingers undo, three redo"), "handwriting undo redo two three finger tap double tap gesture touch ink")),
  e("handwriting", t("Hover preview"), t("This device"), t("The footprint over the page shows the pen's style"), "handwriting hover cursor footprint ring brush pencil dashed dotted pen ink"),
  // the pen section (SettingsHandwriting.jsx PencilSettings), shown only under
  // `pencil`, in Apple's words in the iPad app and a stylus's in any other,
  // each gesture's row where the host forwards that gesture (hostCaps)
  hostOnly(["pencil", "apple", "pencilTap"], e("handwriting", t("Double tap"), t("Apple Pencil"), t("What a double tap on the Pencil does"), "Apple Pencil iPad double tap gesture eraser last previous tool options undo stylus")),
  hostOnly(["pencil", "apple", "pencilSqueeze"], e("handwriting", t("Squeeze"), t("Apple Pencil"), t("What squeezing Apple Pencil Pro does"), "Apple Pencil Pro iPad squeeze gesture hold eraser last previous tool options undo stylus")),
  hostOnly(["pencil", "apple", "haptics"], e("handwriting", t("Haptics"), t("Apple Pencil"), t("A tick in Apple Pencil Pro when a shape snaps, the lasso selects or the tool changes"), "Apple Pencil Pro iPad haptic feedback vibration tick snap")),
  hostOnly(["pencil", "stylus", "pencilTap"], e("handwriting", t("Pen button"), t("Stylus"), t("What a click of the pen's button does"), "stylus pen button side barrel click gesture eraser last previous tool options undo")),
  hostOnly(["pencil", "stylus", "pencilSqueeze"], e("handwriting", t("Second pen button"), t("Stylus"), t("What a click of the pen's second button does"), "stylus pen second button side barrel click gesture eraser last previous tool options undo")),
  hostOnly(["pencil", "stylus", "haptics"], e("handwriting", t("Haptics"), t("Stylus"), t("A tick when a shape snaps, the lasso selects or the tool changes"), "stylus pen haptic feedback vibration tick snap")),
  e("handwriting", t("Handwriting"), null, t("Your pens, the pen's gestures, and how this device draws"),
    "handwriting ink pen pencil stylus eraser draw drawing tablet touch"),
  e("reading", t("Replay lead-in"), t("Recordings"), t("Tapping your writing replays from this long before it"), "lead-in leadin audio recording replay seconds before playback tap seek"),
  e("reading", t("Transcribe recordings"), t("Recordings"), t("Write the spoken words under a recording"), "audio transcript speech to text whisper automatic dictation connection"),
  // Language & translation: the translate button itself is Toolbars ›
  // Viewer tools' Translate. The effort and the speed show under Translate
  // with only as its model takes them, so their entries land on it.
  e("translation", t("Translate into"), t("Languages"), t("Also in the translate button's menu"), "translation language target"),
  e("translation", t("Translate with"), t("Translating PDFs"), t("A chat model keeps the paper's terms; a service is faster"), "translation model engine service AI Google Youdao no AI quick brief"),
  e("translation", t("Reasoning effort"), t("Translating PDFs"), t("How long the model thinks before it writes"),
    "translation effort reasoning thinking level speed model automatic lowest fastest", t("Translate with")),
  e("translation", t("Speed"), t("Translating PDFs"), t("The provider's usual routing"),
    "translation speed fast mode flex service tier priority latency model", t("Translate with")),
  e("translation", t("Parallel requests"), t("Translating PDFs"), t("How many chunks translate at once"), "translation concurrency speed parallel"),
  e("translation", t("Translation services"), null, t("Microsoft for free; Google or Youdao with a key"), "translation engine API key Google Cloud Youdao Microsoft"),
  e("translation", t("Translate a selection"), t("Translating PDFs"), t("In the bar over text you select in a PDF"),
    "translation popup highlight selected text button translate on select automatic as soon as off"),
  e("translation", t("Keep translations"), t("Kept translations"), t("A paper translated again needs no AI call"), "translation keep store save cache remember restart workspace"),
  e("translation", t("Kept in this workspace"), t("Kept translations"), t("Translated paragraphs and the papers' briefs, with Clear"), "translation kept stored cache clear delete forget size"),
  e("translation", t("Glossary"), null, t("The workspace's terms and how to translate them"), "translation glossary terms terminology dictionary vocabulary rendering consistent words language filter"),
  e("citations", t("Citations"), null, t("The style citations are made in, their language and what Quick Copy gives"),
    "cite citation citations reference references bibliography CSL zotero"),
  e("citations", t("Style"), t("Citation style"), t("Used for every citation and bibliography you copy"),
    "citation style CSL APA Chicago IEEE MLA Harvard Nature Vancouver AMA ACS APS reference bibliography format default"),
  e("citations", t("Citation language"), t("Citation style"), t("The language of the style's words and dates"),
    "citation locale language terms dates english german french chinese 中文"),
  e("citations", t("Quick Copy"), t("Citation style"), t("The format Copy bibliography puts on the clipboard"),
    "quick copy clipboard shortcut citation bibliography BibTeX BibLaTeX RIS CSL JSON LaTeX cite Pandoc Typst keys"),
  e("citations", t("Your styles"), null, t("Styles added from the CSL repository or a .csl file"),
    "add remove delete citation style CSL repository zotero download file .csl journal custom filter"),
  e("keyboard", t("Keyboard"), null, t("Every command's keys, rebindable"), "keyboard shortcuts keys hotkeys bindings rebind command palette VSCode filter press find clashes changed conflicts built-in fixed"),
  e("agents", t("Local agents"), null, t("Codex and Claude Code on your computers"),
    "agent agents codex claude computer computers local CLI sandbox run commands co-author people online offline lent"),
  desktopOnly(e("agents", t("Directories"), null, t("Where an agent can work from a chat whose page is in no synced folder."),
    "agent codex claude directory folder offer path working directory cwd rename move")),
  desktopOnly(e("agents", t("Other servers using these agents"), null,
    t("Its chats can then send work to the agents you turned on here, for your account there. No synced folder is needed."),
    "server servers this computer answers NAS link remote another add reconnect answer asks allow may answer what the agents ask")),
  e("ai", t("Connections"), null, t("AI services, their keys and subscription sign-ins"),
    "provider providers credentials API key ChatGPT Gemini Google login service billing subscription add connect test edit remove models tools"),
  e("ai", t("Check connections when Gamma opens"), t("Connections"), t("Checks the connections your tasks use"), "check at login connection test credential ping startup"),
  e("ai", t("What each task uses"), null, t("Each task can use any connection's model"), "AI model models for each task role per task default"),
  e("ai", t("Chat"), t("What each task uses"), t("The models the chat offers; new chats start with the default"),
    "default chat model models list titles structured notes favorites star chat models switch quick list choose add remove"),
  e("ai", t("Metadata & citations"), t("What each task uses"), t("Used when identifiers do not settle which paper the PDF is"), "metadata model AI extraction identifiers check slide citation"),
  e("ai", t("Translation"), t("What each task uses"), t("Picked in Language & translation"), "translation model translate with engine service"),
  e("ai", t("Handwriting"), t("What each task uses"), t("Redraw as shapes and Convert to text"), "handwriting ink model convert text shapes redraw"),
  e("ai", t("Speech to text"), t("What each task uses"), t("Dictation and recording transcripts"),
    "dictation model speech voice mic microphone transcription transcribe recording whisper"),
  e("ai", t("Spoken language"), t("What each task uses"), t("Naming the language improves accuracy"), "dictation language speech voice mic transcription"),
  admin(e("ai", t("Shared with everyone"), null, t("Connections every account on this server can use"),
    "administration shared AI provider API key everyone lab members guests connection models access who selected accounts ChatGPT subscription")),
  admin(e("ai", t("Allowance per account"), t("Shared with everyone"), t("Tokens a day on the shared connections; 0 = unlimited"), "administration shared AI tokens daily limit quota budget")),
  admin(e("ai", t("Allowance per guest"), t("Shared with everyone"), t("Tokens a day for each guest; 0 = unlimited"), "administration shared AI tokens daily limit quota budget guests")),
  e("usage", t("Usage"), null, t("Tokens, calls and estimated API spend, per model and task"),
    "token usage statistics consumption cost spend estimate price money dollars bill input output cached chart history subscription quota plan remaining"),
  e("usage", t("Shared allowance"), null, t("What the server's shared connections still allow you today"), "shared AI tokens daily limit quota used up"),
  e("usage", t("Plans"), null, t("What is left of each subscription, and when it resets"), "subscription plan quota remaining window reset limit ChatGPT Gemini coding plan"),
  e("usage", t("By task"), null, t("Chat, translation, metadata and the other tasks; a task narrows By model"), "token usage per kind task chat translation metadata citations handwriting filter"),
  e("usage", t("By model"), null, t("Calls, tokens and estimated cost of each model, sorted by any column"), "token usage per model connection cost sort"),
  e("usage", t("Reset token usage"), t("Danger zone"), t("Forget every count recorded on this server"), "reset clear delete forget token usage counts history"),
  // Chat: Sending, What a message reads, Prompts (the prompts found by
  // name; Metadata extraction's is the budget's namesake), the skills. The
  // chat's reasoning effort and Fast are the composer's model chip's.
  e("assistant", t("Follow-up while a reply runs"), t("Sending"), t("Steer it into the reply, or queue it for after"),
    "chat steer queue send message while running reply follow up ctrl"),
  e("assistant", t("Clear area pictures on click"), t("Sending"), t("A plain click in the PDF removes area pictures waiting in your message"),
    "chat images pictures snapshots area rectangle selections clear click"),
  e("assistant", t("What a message reads"), null, t("How much paper text and how many pictures a message takes"),
    "context budget size standard larger custom characters limits pages pictures"),
  e("assistant", t("Text budgets"), t("What a message reads"), t("Standard is the default; Larger doubles the three below"),
    "context budget size standard larger custom preset double characters pages"),
  e("assistant", t("Single paper"), t("What a message reads"), t("Read from the open paper for one chat message"), "advanced context budget size characters pages"),
  e("assistant", t("Metadata extraction"), t("What a message reads"), t("Read while detecting identifiers and extracting fields"), "advanced context budget size characters"),
  e("assistant", t("Multi-paper total"), t("What a message reads"), t("Shared evenly by every selected paper"), "advanced context budget size characters pages"),
  e("assistant", t("Read window"), t("What a message reads"), t("How much text one read by a tool returns"), "advanced context budget characters pages read_page tool window"),
  e("assistant", t("Pictures per message"), t("What a message reads"), t("Shared by attachments, crops, handwriting and area highlights"),
    "images screenshots pictures budget limit vision"),
  e("assistant", t("Prompts"), null, t("The chat's, its tools', metadata extraction's and slide citation's prompts"), "custom system prompt citation metadata agent slide"),
  e("assistant", t("Chat system prompt"), t("Prompts"), t("Sent with every chat message"), "custom system prompt instructions persona"),
  e("assistant", t("With tools"), t("Prompts"), t("Added to the chat system prompt while tools are on"), "custom system prompt agent library tools"),
  e("assistant", t("Slide citation"), t("Prompts"), t("Writes a paper's short citation for slides"), "custom prompt PPT PowerPoint slide citation presentation"),
  e("assistant", t("Your skills"), null, t("Write or import a SKILL.md of your own"),
    "skill skills slash command SKILL.md template instructions recipe workflow add new import edit delete custom offered assistant may use it only when typed"),
  e("assistant", t("Built-in skills"), null, t("Summarize, review and explain, and how each is offered"), "skill skills builtin default summarize review explain turn off disable copy slash command offered assistant may use it only when typed"),
  // Tools & permissions: Tools (the master switch, the chat kinds, Each
  // tool; a row per permission is added last, below), Web, Replies.
  e("tools", t("Tools & permissions"), null, t("What chats may do, where they search and how far they go"), "tool usage agent tools permissions access control online search limits"),
  e("tools", t("Assistant tools"), t("Tools"), t("Read, search and change your library"), "allow master switch permissions agent access on off"),
  ...CHAT_KIND_TEXT.map((kind) => e("tools", t(kind.label), t("Tools"), t(kind.hint),
    "permissions tools access preset read library search ask before changes allow all custom")),
  e("tools", t("Each tool"), t("Tools"), t("Allow, Ask or Off for every tool in each kind of chat"),
    "customize each tool per tool table matrix compare permissions allow ask off custom"),
  e("tools", t("Search the web with"), t("Web"), t("Current facts, documentation, news, and pages the registries miss"), "web internet search engine Brave Tavily SearXNG ChatGPT OpenAI Anthropic Google"),
  e("tools", t("Online search services"), t("Web"), t("Brave Search, Tavily, SearXNG and an OpenAlex key"), "API key Brave Tavily SearXNG OpenAlex budget"),
  e("tools", t("Fetch blocked papers in the background"), t("Web"), t("Gamma Connector tries in an unfocused tab and sends the PDF back"), "connector extension paywall sign-in captcha download"),
  e("tools", t("Read long papers with a helper"), t("Replies"), t("A second pass reads the document and hands back a cited answer"), "delegate subagent read_paper long document tokens"),
  e("tools", t("Tool rounds"), t("Replies"), t("How many times one reply may call tools"), "advanced tool requests limits round-trips"),
  e("tools", t("Unlimited rounds"), t("Replies"), t("Runs until the reply is done or you stop it"), "advanced tool rounds limit unlimited no limit changes continue", t("Tool rounds")),
  e("integrations", t("Integrations"), null, t("Let Claude Code, Codex or any MCP assistant work in your library"), "external assistants Codex Claude Code DeepSeek Harness dsh plugins MCP tokens read-only edit view role permissions revoke connections workspaces access setup command"),
  e("integrations", t("Connect an assistant"), null, t("Setup commands for Claude Code, Codex and DeepSeek Harness, or the MCP URL"),
    "setup command install plugin terminal MCP server URL sign-in OAuth dsh connect remove uninstall"),
  e("integrations", t("Connected apps"), null, t("Every assistant, token and computer with access, to change or disconnect"),
    "connected assistants connections apps access revoke disconnect workspaces view comment edit delete ask changes undo keep review expires OAuth sign-in"),
  // the section's action, on its rule
  e("integrations", t("New token…"), t("Connected apps"), t("A token for a script, an assistant without browser sign-in, or a clone on another Gamma"),
    "token tokens access tokens bearer authorization header API script new create read write clone mirror offline copy manual setup",
    t("Connected apps")),
  // Account & sync: the profile head, Storage (the one storage view), the
  // Gamma Cloud link with the settings sync, Publishing.
  e("account", t("Account & sync"), null, t("Your account, its storage, the Gamma Cloud link and settings sync"), "profile account user me who signed in sign-in password guest"),
  e("account", t("Storage"), null, t("Your personal workspaces' uploads against your quota"), "storage quota space used disk full uploads limit how much workspaces"),
  e("account", t("Gamma Cloud"), null, t("Publish pages for free and carry your settings to your other servers"), "cloud account link unlink sign-in identity plan publish sync set up console devices delete remove erase close"),
  e("account", t("Settings sync"), t("Gamma Cloud"), t("Your settings follow you to every server you sign in to with Gamma Cloud"), "sync cloud fetch push profile preferences"),
  // Publishing shows only once the account is linked or has published: the
  // jump lands on the Gamma Cloud link it needs, right above it.
  e("account", t("Publishing"), null, t("Pages you publish to Gamma Cloud"), "sync publish published pages Gamma Cloud share stop conflicts", t("Gamma Cloud")),
  // Workspaces: the one list (its rows' menus and Manage pages land on it),
  // its New menu's clone and an admin's shared workspace, the Zotero section
  e("workspaces", t("Workspaces"), null, t("Personal, shared and synced workspaces, export and import"), "library libraries default new personal shared synced list filter sort"),
  e("workspaces", t("Clone a remote workspace"), t("Your workspaces"), t("A workspace that follows one on another Gamma server, and opens offline"),
    "sync clone mirror offline copy remote workspace origin server pull push detach reattach conflicts new", t("Your workspaces")),
  admin(e("workspaces", t("New shared workspace"), t("Your workspaces"), t("A workspace for a team, owned by whom you pick"),
    "administration new shared workspace team lab course members owner public private quota join not a member", t("Your workspaces"))),
  e("workspaces", t("Members"), t("Manage"), t("Invite people, by account or e-mail, and set roles, in a shared workspace's Manage page"), "invite invitation members roles sharing owner editor viewer people email e-mail mail", t("Your workspaces")),
  e("workspaces", t("Export workspace"), t("Data"), t("A workspace row's ⋯ menu, under Data; Export all for every one"), "export download zip data import merge restore more menu", t("Your workspaces")),
  e("workspaces", t("Duplicate"), t("Manage"), t("a new personal workspace with a copy of every page"), "duplicate copy workspace", t("Your workspaces")),
  e("workspaces", t("Delete workspace"), t("Manage"), t("In a workspace's Manage page, under Danger zone"), "delete remove leave destroy", t("Your workspaces")),
  e("workspaces", t("Zotero"), null, t("Your Zotero account and the libraries linked to workspaces"),
    "zotero library libraries link linked sync two-way references citations"),
  e("workspaces", t("Zotero account"), t("Zotero"), t("Your zotero.org account, which every Zotero link syncs with"),
    "zotero connect disconnect reconnect api key oauth sign-in zotero.org"),
  e("workspaces", t("Link a Zotero library"), t("Zotero"), t("Keep a workspace in step with a Zotero library, both ways"),
    "zotero link library new workspace sync import", t("Zotero")),
  e("backups", t("Backups"), null, t("Server-kept snapshots and the tasks that take them"), "snapshot backup"),
  e("backups", t("Saved snapshots"), null, t("Each workspace's snapshots on a timeline: back up, download, restore, delete"),
    "snapshot history timeline workspace back up now back up all every workspace download delete manual automatic before restore damaged"),
  e("backups", t("Automatic backups"), null, t("Hourly, daily, weekly or monthly snapshots"), "periodic automatic scheduled tasks hourly daily weekly monthly cron retention schedule"),
  e("backups", t("Restore a backup"), t("Saved snapshots"), t("A snapshot's Restore menu: replace or merge"), "restore replace merge snapshot roll back download", t("Saved snapshots")),
  admin(e("backups", t("Backup destinations"), null, t("Places off this server that backup tasks can copy their snapshots to. Set up one or more, then choose them in a task."), "administration offsite off-site backup destination cloud remote storage copy elsewhere disaster recovery cloud copies lost disk restore all")),
  admin(e("backups", t("Google Drive"), t("Backup destinations"), t("A folder of a Google account's Drive"), "administration offsite off-site backup google drive gdrive cloud remote storage sign in connect account oauth disaster recovery")),
  admin(e("backups", t("OneDrive"), t("Backup destinations"), t("A folder of a Microsoft account's OneDrive, personal or work"), "administration offsite off-site backup microsoft onedrive one drive office 365 sharepoint cloud remote storage sign in connect account oauth disaster recovery")),
  admin(e("backups", t("Bucket"), t("Backup destinations"), t("AWS S3, Cloudflare R2, MinIO or another S3-compatible store"), "administration offsite off-site backup bucket S3 R2 Cloudflare AWS MinIO backblaze B2 cloud remote storage replicate disaster recovery")),
  e("maintenance", t("Maintenance"), null, t("The open workspace's papers: metadata, text layers and the search index"), "library maintenance metadata health text index rebuild papers"),
  e("maintenance", t("Papers"), null, t("Each paper's record, text layer and index, and the fixes"),
    "metadata lookup fetch refetch verify verified unverified missing text layer index indexed reindex papers health table"),
  e("maintenance", t("Rebuild the whole index"), t("Papers"), t("Re-extract every PDF and text file into the search index"),
    "search index rebuild reindex full text stale results documents", t("Papers")),
  // Users: the accounts (an account's editor lands on the list), who waits
  // to join, Sign-in (Gamma Cloud's rows under its switch land on it, since
  // they show only while it is on; the guests' under theirs), reports.
  e("users", t("Users"), null, t("Accounts, who may join, sign-in, guests and reports"), "administration accounts people limits personal workspaces"),
  e("users", t("Accounts"), null, t("Every account here, its storage and its personal workspaces"), "administration accounts people users admins list find search storage used quota per account"),
  e("users", t("Change password"), t("Accounts"), t("Edit… on an account's row sets a new password"), "administration password credentials reset account rename username privilege admin quota editor", t("Accounts")),
  e("users", t("Invite by e-mail"), t("Accounts"), t("Mail someone a link to join this server with a Gamma Cloud account"), "administration invite invitation email e-mail mail new account join Gamma Cloud register sign up", t("Accounts")),
  e("users", t("Waiting to join"), null, t("Invitations sent and requests to join"), "administration invitations invited requests join approve decline pending waiting e-mail sign up"),
  e("users", t("Sign-in"), null, t("Gamma Cloud and guest sign-in, and what each allows"),
    "administration login sign in sign-in ways in Gamma Cloud guests visitors SSO"),
  e("users", t("Sign in with Gamma Cloud"), t("Sign-in"), t("The login page offers a Gamma Cloud button"),
    "administration Gamma Cloud sign-in login single sign-on SSO turn on off enable invite invitation e-mail"),
  e("users", t("Who may join"), t("Sign-in"), t("What a cloud account not linked to one here may do"),
    "administration policy unknown cloud accounts refuse linked claim matching usernames provision any invited only", t("Sign in with Gamma Cloud")),
  e("users", t("Accept published pages"), t("Sign-in"), t("This server is the share host people publish pages to"),
    "administration share host publish published pages provision", t("Sign in with Gamma Cloud")),
  e("users", t("Account server"), t("Sign-in"), t("The Gamma Cloud address people sign in through"),
    "administration Gamma Cloud issuer address URL connection details", t("Sign in with Gamma Cloud")),
  e("users", t("Server client"), t("Sign-in"), t("Empty on your own machine; a hosted server enters the id it was given"),
    "administration OpenID Connect OIDC client id secret connect public address connection details", t("Sign in with Gamma Cloud")),
  e("users", t("Reports"), null, t("What people reported here, open and resolved"), "administration moderation abuse flag report comment page AI reply resolve queue"),
  e("server", t("Online services"), null, t("What this server asks on the internet, its Zotero app and the search every account shares"),
    "administration offline metadata registries crossref arxiv openalex doi lookup models.dev catalog privacy internet searxng"),
  e("server", t("Paper lookups"), t("Online services"), t("A paper's title, authors and DOI from arXiv, Crossref, OpenAlex and others"),
    "administration metadata lookup registries doi.org Open Library Google Books offline privacy internet"),
  e("server", t("AI model catalog"), t("Online services"), t("Read models' context windows and abilities from models.dev"),
    "administration models.dev context window abilities offline privacy internet"),
  e("server", t("Citation style repository"), t("Online services"), t("Search and add styles from the CSL repository at zotero.org"),
    "administration citation styles CSL repository zotero download offline privacy internet"),
  e("server", t("SearXNG for every account"), t("Online services"), t("Not set: an account searches with its own services"),
    "administration searxng web search engine server-wide shared instance"),
  e("server", t("OpenAlex key for every account"), t("Online services"), t("Not set: OpenAlex is asked without a key"),
    "administration openalex scholarly search api key server-wide shared budget"),
  e("server", t("Largest file a work folder keeps"), t("Work folders"), t("A larger file is listed, but not copied or served"),
    "administration vault work folders synced folder size limit large files keep"),
  e("users", t("Most guests at once"), t("Sign-in"), t("Past it, new guests are turned away until one expires"), "administration guest limit cap maximum accounts demo"),
  e("server", t("Server"), null, t("Its status, address, online services, network proxy, data safety and log"),
    "administration dashboard overview status version update log health"),
  e("server", t("Overview"), null, t("Version, uptime, the log, network, databases and backups at a glance"),
    "administration dashboard status health uptime version warnings errors network databases backups tiles"),
  // This server's Latest version row, there only where a check runs or an
  // update is known: the section, which always is
  e("server", t("Updates"), t("This server"), t("Whether a newer Gamma is out, and how this server gets it"),
    "administration version release upgrade update new check GitHub Docker image pull store latest", t("This server")),
  e("users", t("Default quota"), t("Accounts"), t("For accounts without a limit of their own"), "administration storage quota limit space upload size default unlimited"),
  // Maintenance › OCR, an admin's section of a pane everyone has
  admin(e("maintenance", t("OCR"), null, t("How this server reads the words of scanned PDFs"),
    "administration OCR scan scanned tesseract text recognition recognize picture pages without text")),
  admin(e("maintenance", t("OCR for scanned PDFs"), t("OCR"), t("The Document menu offers Run OCR for a scan"),
    "administration OCR scan scanned tesseract text recognition recognize picture pages turn off disable")),
  admin(e("maintenance", t("Automatic OCR"), t("OCR"), t("A PDF uploaded with no text is OCR'd from its page pictures"),
    "administration OCR scan scanned automatic tesseract text recognition recognize picture pages upload")),
  admin(e("maintenance", t("OCR jobs at once"), t("OCR"), t("Each keeps a core busy and about 50 MB of memory while it runs"),
    "administration OCR workers parallel concurrent CPU cores memory text recognition files")),
  e("users", t("Guest sign-in"), t("Sign-in"), t("The login page offers a throwaway account"), "administration guests visitors anonymous turn off disable try it login button"),
  e("users", t("Guest workspaces last"), t("Sign-in"), t("Then the guest's account and workspace are deleted"), "administration guests temporary expiry hours delete throwaway"),
  e("users", t("Demo mode"), t("Sign-in"), t("The login page leads with Try the demo"), "administration guests try the demo public login page first-run tour"),
  e("server", t("Check databases"), t("Data safety"), t("A quick check of every account and workspace database"), "administration integrity corruption damaged sqlite quick_check health"),
  e("server", t("Server backups"), t("Data safety"), t("The whole data directory's snapshots, taken by hand and before every upgrade"),
    "administration snapshot backup back up now data directory roll back restore upgrade manage.py timeline"),
  e("server", t("Off-site copies"), t("Data safety"), t("Server snapshots stay on this disk; a destination keeps copies elsewhere"),
    "administration offsite off-site backup bucket S3 R2 remote copy lost disk disaster recovery"),
  // the Log section, a LogBox's (its title the jump's target)
  e("server", t("Server log"), null, t("Backend events since startup · secrets masked"),
    "administration log logs logging errors warnings events backend console debug trace filter copy", t("Log")),
  // late in the table, so a search for "zotero" finds the account's own link first
  e("server", t("Zotero app"), t("Online services"), t("Lets people connect Zotero by signing in at zotero.org"),
    "administration zotero oauth app client key secret callback sign-in connect register"),
  // Server › Network proxy: the rows shown only under Manual (and the name
  // lookups, under a proxy) jump to the Proxy row, which always is, and
  // offers Manual.
  e("server", t("Network proxy"), null, t("How this server reaches the internet; not a library proxy (EZproxy)."),
    `administration ${PROXY_WORDS} outbound connections AI providers paper lookups downloads translation Zotero Gamma Cloud`),
  e("server", t("Proxy"), t("Network proxy"), t("System follows the server's environment or this computer's network settings; None connects directly; Manual uses a proxy you set"),
    `administration ${PROXY_WORDS} system environment HTTPS_PROXY ALL_PROXY manual direct none`),
  e("server", t("Proxy server"), t("Network proxy"), t("http:// or socks5://, with its port"), `administration ${PROXY_WORDS} address host port`, t("Proxy")),
  e("server", t("Proxy sign-in"), t("Network proxy"), t("Only if the proxy asks for one"), `administration ${PROXY_WORDS} username password credentials authentication login`, t("Proxy")),
  e("server", t("Don't use the proxy for"), t("Network proxy"), t("Hosts, domains, IPs and ranges reached directly"),
    `administration ${PROXY_WORDS} exceptions direct local lan intranet domains ip ranges`, t("Proxy")),
  e("server", t("Let the proxy look up names"), t("Network proxy"), t("For fake-IP VPNs, or when only the proxy resolves names"),
    `administration ${PROXY_WORDS} dns resolve names fake-ip tun socks5h`, t("Proxy")),
  e("server", t("Test the connection"), t("Network proxy"), t("Tries OpenAI, Anthropic, Zotero, arXiv… with these settings, saved or not"),
    `administration ${PROXY_WORDS} check try reach test address`),
  e("diagnostics", t("Report a problem"), t("Support"), t("A GitHub issue prefilled with this browser's log and the build"),
    "bug issue crash error broken GitHub feedback report support help diagnostics"),
  e("diagnostics", t("Privacy policy"), t("Support"), t("What Gamma stores, what it sends and to whom, on gammapdf.com"),
    "privacy data personal information collected shared deletion legal gammapdf.com"),
  e("diagnostics", t("Trace reading position and sync"), t("This browser's log"), t("Adds reading-position, restore and sync events to the log"),
    "diagnostics debug logging tracing trace browser system log restore sync reading position"),
  e("diagnostics", t("This browser's log"), null, t("Since this tab opened; a problem report attaches it"),
    "diagnostics system log logs console errors warnings events browser session copy filter"),
];
// Tools & permissions › Tools: a row per permission of chat/toolCatalog.js,
// its label, hint and synonyms. A jump to one unfolds Customize each tool
// (ToolAccess.jsx). Last in the table, so a word as common as "delete"
// finds a pane's own setting before one of the permissions.
entries.push(...PERMISSION_TEXT.map((p) => e("tools", t(p.label), t("Tools"), t(p.hint),
  `permission tool allow ask off assistant agent chat ${p.keywords}`)));
export const SETTINGS_SEARCH = entries;

// A native host's flags as the pen section reads them, its rows and their
// search entries alike: `apple` in the iPad app, `stylus` under any other
// host, and a gesture's own flag where the host forwards that gesture
// (pencilGestures; a host without the list, the iPad app, forwards both).
// Null for no host.
export function hostCaps(host) {
  if (!host) return null;
  const gestures = Array.isArray(host.pencilGestures) ? host.pencilGestures : ["tap", "squeeze"];
  const apple = host.platform === "ipad";
  return { ...host, apple, stylus: !apple, pencilTap: gestures.includes("tap"), pencilSqueeze: gestures.includes("squeeze") };
}

// Every word of the query must appear in the entry's label, synonyms, hint
// or section; entries whose label holds every word come first, then the
// rest, each group in table order. An `admin` entry is offered only while
// the Server pane is, which the dialog shows to admins alone; a `hostOnly`
// one only under a native host (`host`: hostCaps of shared/lib/host.js
// nativeHost()) that has every one of its flags; a `desktopOnly` one only in
// the desktop app (`desktop`: IS_DESKTOP); a `touchOnly` one only on a touch
// screen (`touch`: shared/lib/pointer.js touchScreen()).
export function searchSettings(query, allowedPanes, { host = null, desktop = false, touch = false } = {}) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const has = (text) => words.every((word) => text.toLocaleLowerCase().includes(word));
  const isAdmin = allowedPanes.includes("server");
  const found = entries.filter((entry) => allowedPanes.includes(entry.pane) && (!entry.admin || isAdmin)
    && (!entry.host || entry.host.every((flag) => !!host?.[flag])) && (!entry.desktop || desktop) && (!entry.touch || touch)
    && has(`${entry.label} ${entry.keywords} ${entry.hint || ""} ${entry.section || ""}`));
  return [...found.filter((entry) => has(entry.label)), ...found.filter((entry) => !has(entry.label))];
}
