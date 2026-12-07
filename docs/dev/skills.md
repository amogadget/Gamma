# Skills

A **skill** is a named set of instructions for one kind of request
("summarize a paper", "write a referee report"). A chat message that
mentions `/name`, at its start or anywhere further on, runs it: the
instructions go to the model ahead of the message, and what follows the
name is what the skill works on. One message runs several, as Codex has it.
Gamma AI's library agent may also load a skill itself, from a list of names
and descriptions, through the `load_skill` tool. A computer's agent (Codex
or Claude Code, [local_agents.md](local_agents.md)) runs a skill from "/" as
well. The format is the Agent Skills `SKILL.md`; why Gamma took it, and what
it took from Claude Code and Codex, is in
[the research note](../research/chat-skills.md).

`gamma/skills.py` owns the format, the catalog and every text the model
reads of a skill; `routers/skills.py` serves Settings; `ai_tools/skills.py`
is the tool. In the web app, `chat/skills.js` holds the pure pieces,
`chat/useSkills.js` the catalog store, `chat/ComposerPicker.jsx` the picker
shell, and `settings/SettingsSkills.jsx` the Settings sections.

## Sources

The catalog a chat sees has two sources:

- **Built-in skills**, `backend/gamma/builtin_skills/<name>/SKILL.md`
  beside the module (`BUILTIN_DIR`), read once per process (`builtins()`, cached). Three ship:
  `summarize` (a structured summary of the paper or pages in context),
  `review` (a referee-style critique: claims, evidence, weaknesses,
  questions for the authors) and `explain` (a walkthrough of one passage,
  equation or concept at the level asked for). A description whose words
  would otherwise cover an ordinary question ends by saying what the skill
  is not for — `explain`'s "not for an ordinary question about the paper" —
  since the description is what the model matches a request against
  ("Loading one is the exception"). Each takes its arguments through
  `$ARGUMENTS` and says what to do when they are empty, so a body loaded
  by `load_skill`, which has none, still reads well. A file that does not
  parse, or whose `name` is not its folder's name, is skipped with a
  warning in the log. The desktop build carries the folder with one
  `--add-data` line (`desktop/build_backend.py`); Docker, the iPad and
  Android carry `backend/gamma` whole.
- **The account's own skills**, written or imported in Settings → AI →
  Chat, Your skills ("Storage" below).

An account skill with a built-in's name replaces that built-in in the
catalog. An account may also turn a built-in off, or keep it to "/" — the
`model` choice an account skill carries in its own field, which for a
built-in is the account's `manual` list ("Storage"), so both sources are
settled the same way and `catalog` hands the rest of the code one shape.
Skills an admin shares with the server and skills a workspace shares are
further sources the catalog could take ("Left out").

## The format and its parser

A skill is a `SKILL.md`: front matter between `---` lines, then a Markdown
body. Four keys are read:

| Key | Field | Rule |
|---|---|---|
| `name` | `name` | required; lowercase letters, digits and single hyphens (`NAME_RE`), at most 64 characters; the `/` command |
| `description` | `description` | at most 1,024 characters; says what the skill is for, and is what the model matches a request against. Left out, the body's first paragraph is it, as in Claude Code |
| `argument-hint` | `argument_hint` | optional, at most 80 characters; shown in the picker after the name |
| `disable-model-invocation` | `model` (its negation) | optional boolean; `true` keeps the skill to "/" alone, so `load_skill` never loads it |

The body is at most 20,000 characters (`MAX_BODY`), a whole file at most
64 KB (`MAX_IMPORT`). `parse_skill_md` normalizes CRLF and a byte-order
mark, then reads the front matter with the notes' reader,
`markdown_import.parse_frontmatter`, in its `blocks=True` reading: besides
plain, quoted and list values, that takes a block scalar (`|` kept lines,
`>` folded, with their chomping and indentation marks, the text trimmed)
and drops a `#` comment outside a leading quoted value. A note's import
does not pass `blocks`, so its reading is unchanged. `parse_skill_md`
then keeps an unquoted value such as `[number]`, which the reader takes
for a flow list, as its text (`_text`), reads booleans as
`true/false/yes/no/on/off/1/0`, and ignores the keys it does not know
(`allowed-tools`, `license`, `metadata`, …), as Claude Code does. The
reader is lenient: a quote never closed is text, a line that is no
`key:` is skipped and an indented continuation of a plain value is
ignored. A file with no front matter, or none that closes, is refused
with "A SKILL.md starts with front matter between --- lines that names
the skill." A refusal is a `SkillError` whose message is shown to the
person as it is. `clean_fields` applies the same checks to the editor's
fields. The listing hands the client these limits (`LIMITS`, "Routes"),
so Settings states and enforces the same numbers.

## The catalog and ids

`catalog(user_id, personal)` is the effective skills of a request, sorted
by name: the account's own (`source: "account"`) when `personal`, then the
built-ins the account has neither turned off nor replaced, each carrying
the account's `model` for it (`_builtin`: false where the account keeps it
to "/", and a built-in that ships `disable-model-invocation` stays false
whatever the account says). Nothing downstream asks where a skill came
from: `listing`, `load_skill` and `registry.available` read `model` alone.
`personal` is a
signed-in session that is not a guest, a share link or an integration
token; everyone else gets the built-ins alone, so a token's request, a
context export or a share's visitor never reads a private skill's
instructions. A computer's agent works for its conversation's account,
whose catalog it uses (`personal=True`).

Every skill has an id. A built-in's is `builtin:<name>`
(`BUILTIN_PREFIX`), the same on every server and for every account. An
account skill's is `secrets.token_urlsafe(9)`, given when it is made, kept
through a rename, an edit and an import that replaces it, and never given
out again. `find(catalog, id)` looks a skill up by id alone, never by name.
That is what keeps a conversation safe to share: a member's message in a
shared workspace's chat names that member's skill by an id no other
member's catalog holds, and an account's override of a built-in, once
deleted, does not fall back to the built-in, since the ids differ.

## Running a skill from "/"

**The picker.** Typing "/" at the start of a word (the start of a line,
or after a blank) of a line that is no quote opens a picker above the
field (`skillAt`), in the "@" page picker's shell (`.chatMentionPicker`,
[ai.md](ai.md#mentioning-library-papers)). At the message's start it
always opens; further on, only while a skill matches the query, so a path
in the text ("see /etc/hosts") opens nothing. "and/or" and "(/x" open
none: Codex's rule, a mention is a word of its own.
A row shows `/name`, the description in two lines at most, the argument
hint (a built-in's both translated, `skillDescription` and `skillHint`
from `BUILTIN_TEXT`, which a unit test holds to the shipped files) and a
*Built-in* tag.
The query is any run of non-blank characters after the "/", so a Chinese
word finds a skill by its description. `rankSkills` orders the matches:
the exact name, a name the query begins, a word of the description as
shown (inside it for a query in Chinese, Japanese or Thai), then a fuzzy
match of the name (`fuzzyIndices`, `editor/slashCommands.js`), the matched
letters marked. ↑↓ choose, Enter, Tab or a tap insert `/name` in place of
the word up to a blank or punctuation, then a space unless punctuation
follows ("/su, then" → "/summarize, then"), the caret after it
(`insertSkill`); Escape closes. A query at the start with no match says
*No skill matches “/x”* with *Manage skills…*, which opens Settings → AI →
Chat at Your skills (`openSettings("skills")`). The keys are `ComposerPicker.pickerKey`'s, which the "@" picker
uses too: the selection keys are taken only while the picker lists a row
(an "@" row that cannot be added, past the six-page limit, takes Enter
and does nothing), so with none listed Enter sends the text as typed; Ctrl/⌘+Enter keeps its meaning;
on an on-screen keyboard Return keeps its line break and a tap or Tab
picks. The field carries the combobox ARIA of whichever picker is open.

ChatDock offers skills (`offersSkills`) when the chat is not read-only,
the catalog has loaded and is not empty, and either Gamma AI is on or a
computer's agent is picked with no lent conversation shown. The
placeholder then ends with " (/ skill)".

**The invocation.** As a message is sent, ChatDock reads the composer's
raw text once, before quotes or anything else join it (`skillsIn`), for
its mentions (`skillMentions`): "/" at the start of a word, a name of the
loaded catalog exactly, then a blank, the end or punctuation that closes a
word (`, ; : ! ? ) ] } " ' ” ’` and their full-width forms, a "." before a
blank or the end). `/usr/bin/env`, `/ 2`, `/reviews`, `/review.md`,
`[doc](/review)` and a page's mention `@“Notes /review”` are text, and so is
a mention in a quote's line (`chatQuotes.isQuoteLine`, Markdown's "> "
after at most three spaces) or one in backticks. Each skill mentioned runs
once, in the order of its first mention, at most `MAX_PER_MESSAGE` (6,
Claude Code's chain); later ones stay text. The message keeps its text
whole, the mentions where they were typed (Codex's rule), with the quotes
ahead as for any message, and `skills: [{id, name, args}]` beside it.
A skill's `args` are the text after its mention to the end, without the
quotes' lines, the other skills' mentions and the punctuation that closed
its own, trimmed: "/summarize for a journal club" → "for a journal club",
"Can you /explain eq. 3" → "eq. 3", "/summarize /review for a journal club"
gives both "for a journal club", and "for a journal club, /summarize"
gives "" (the built-ins then take the request from the conversation; the
message follows the instructions whole either way). A message that runs a
skill always holds its mention, so every gate is "has text": the composer,
the queue, the edit bubble, Retry and the computer side's `ready`.

The invocation is fixed when the message is sent or queued. A queued item
keeps the text as typed, which is what goes, and the skills in
`parts.skills`. Editing a queued row reads its text again. A message that
runs a skill never steers (`canSteer` is false): it waits as a turn of its
own, and the queue row says so.

**The bubble.** A user message marks each mention of a skill it ran where
its text has it (`UserText`, `.chatMsgSkill`: the accent's colour in a
mono face, as Codex colours one), titled *Ran the skill /name*, with
`data-mention="/name"` for the transcript's Markdown copy. Copy message
copies the text (`skillText`). Edit edits the text, and its Send reads it
again: a mention it still has runs the skill the message ran, by its id
(the message's own skills are looked up by name first, then the catalog,
so a deleted override never turns into the built-in and a renamed skill's
old name still runs it); one deleted from the text drops that skill; one
typed into it runs as in the composer. Retry and an unchanged resend carry
the message's stored skills. The live header and the History row read
`skillTitle`, the rule the server's titles follow ("Titles and exports").

**Before several.** A message stored from v0.4.12 until this change keeps
one `skill: {id, name, args}` with its mention cut off the text. One
reader on each side reads it as now (`skills.of_message`,
`chat/skills.js skillsOf`): that one skill, `/name` put back ahead of the
text's first line that is no quote, after its quotes when it has nothing
else, or alone. The bubble, Copy, Edit, Retry, titles, exports and a
computer's earlier messages all read through it; nothing stored is
rewritten. `skills` wins when a message has both, even an empty list. A
request from a tab loaded before the update posts `skill` and its text
without the mention: the routes read it through the same reader, text and
invocation together, so it runs with its instructions and is stored as a
message of now. A tab of now on an older server is not handled: the server
serves its own web app, and a reload fixes it.

## What the model reads

`skills.turn_text(invocations, text, catalog)` writes the user turn of a
message that ran skills:

```
The user ran the skill /summarize with this message. Follow its instructions.

<skill name="summarize">
…the body, each $ARGUMENTS replaced by the stored args…
</skill>

…the message as sent: its mentions, the quotes, what it points at…
```

Several read "The user ran the skills /summarize and /review with this
message. Follow their instructions.", then one block each, in the order of
the mentions. One skill reads as it did before several, byte for byte.
Codex's own injection differs in form (a separate user message after the
user's, with `<name>`, `<path>` and the raw `SKILL.md`; no arguments): Gamma
keeps the block ahead of the text, with no path and `$ARGUMENTS`, rendered
again on every request ("Replay"); the research note compares the two.

The name in a block is the catalog's, so a renamed skill reads under its
new name. `$ARGUMENTS` is always the stored `args`, never the text as
displayed, so the current turn and its later replays render the same
string; `\$ARGUMENTS` is the literal word. The lead line and the blocks
together are at most 40,000 characters (`MAX_RENDERED`), each block an
equal share, the arguments cut first, so a turn's skill text is bounded as
it was with one. The message's text follows the blocks whole, its
mentions and the arguments among it, whether or not a body took
`$ARGUMENTS`: nothing is taken out of it, as a computer agent's prompt has
it too. The rest of the turn is as for any message
([ai.md](ai.md#chat-endpoint)): the message context and the pictures' lines
around it, and the document context still opening the oldest turn.

`render(skill, args)` is the body alone, for `load_skill` and a computer's
agent: each `$ARGUMENTS` replaced by `args`, capped the same way; a body
without the placeholder is as written.

**A skill that is gone.** A history item's skill whose id the requester's
catalog does not hold reads `[This message used the skill /name, which is
not available here; its instructions are left out.]` after the blocks of
the ones it holds and ahead of the text (`missing_note`). That covers a
deleted skill, another member's private skill, a token's request, a
built-in turned off and a backup restored on another server. A current
message's skill, any of them, gone between the catalog's read and the
send, is refused before any provider call: `_chat_prompt` raises
`skills.SkillGone`, which `/api/ai/chat` and `/api/ai/chat/context` answer
400 `{detail: "The skill /x was deleted or turned off.", kind: "skill"}`,
as `/api/local-agents/chat/turns` does. The request's invocations are read
once, by `skills.of_message` (each `skills.invocation`'s `{id, name, args}`,
strings, capped at `MAX_ID`, `MAX_NAME` and `MAX_RENDERED`; a skill once,
at most `MAX_PER_MESSAGE`), on every route that takes them. The chat reads
its catalog again and, while the composer is still empty and on the same
bucket, puts the message back as typed (with its parts: ChatDock's
`giveBack`, the undoing of `takeComposer`); the error card *That skill is
no longer available* offers *Manage skills…* and no Retry.

## Replay across turns

On every request, `ai_context.build_messages(..., skills=catalog)` renders
each earlier user turn that ran skills again, from the requester's
catalog, by id (`skills.of_message`, so a message from before several
reads as one now). A conversation never stores a skill's body. While the
skills stand the turn is the same bytes, so the provider's prompt cache
holds ([ai.md](ai.md#prompt-caching)); an edit costs one cache miss; a
rename keeps the id and still resolves. A message from before several
replays with its mention put back, one miss per old conversation, once.
The client sends each history item's `skills` (or, for one from before
several, its `skill`) as it is kept ([ai.md](ai.md#replay-across-turns)).

## load_skill: the agent loads a skill itself

**When it is armed.** In a tool chat of Gamma AI, on a folder or a page,
when the request's catalog holds a skill with `model: true` and the
`skills` permission (*Use skills on its own*, Allow or Off, default Allow)
is not Off. The TOOLS entry's `needs: "skills"` is what
`registry.available` grants for such a catalog; MCP's tools exclude every
tool with a `needs`, so it is never an MCP tool. A plain chat gets no
listing and no tool, and still takes "/".

**The listing.** `prompt.agent_system` then ends with `skills.listing`:

```
Skills: instructions the user keeps for a few kinds of request. Most messages are not one of them — answer an ordinary question, a follow-up, or anything you can answer yourself, without a skill. Load one only when the message plainly asks for the whole piece of work its description names: call load_skill with that name before answering, then follow what it returns. A loaded skill's instructions stay in the conversation, so do not load the same skill again while you can still see them. A message that begins with “The user ran the skill …” already carries its skill.

- explain: Walks through one passage, equation …
- review: A referee-style critique …
```

Only skills with `model: true`, sorted by name, so the block reads the same
while the account's skills stand. At most 50 skills in 8,000 characters
(`LISTING_SKILLS`, `LISTING_CHARS`): when it is longer, every description
is cut to the longest length that fits (Codex's rule), and skills are
dropped from the end only when the names alone do not fit.

**Loading one is the exception.** The head (`LISTING_HEAD`) names the
ordinary case first: an ordinary question, a follow-up, anything the model
can answer itself gets no skill. A skill is for a message that plainly asks
for the whole piece of work its description names. The listing is the last
thing in the system prompt, and a rule that said only when to load a skill
made a model match every message against the list and load one each time.
The head also says a loaded skill's instructions stay in the conversation
("Replay" below renders them again from the saved id), so the same skill is
not loaded twice. Its "while you can still see them" keeps the emergency
retry's `elided` stub, which asks for another call, working. `load_skill`'s
own description says the same, since a model may read a tool's description
more closely than the prompt. A description that covers an ordinary
question in its own words ("explain … a concept from the paper") pulls the
model whatever the head says, so a built-in whose words reach that far ends
by naming what it is not for ("Sources").

**The call.** `load_skill {name}` takes the name alone (a leading `/` is
stripped): the conversation is its input. It answers with
`render(skill, "")`, the body with `$ARGUMENTS` empty. A name that is not
listed, or a skill with `model: false`, gets `error: no skill /x to load
…`, so a skill kept to "/" cannot be loaded by guessing its name.

**What is saved.** The action stored with the reply (`kind: "skill"`,
summary *Loaded skill x*, the chip *Loaded skill {name}* in
`agentSteps.js`, running as *Loading the skill {name}…*) keeps
`args: {name}`, the `skill_id` and the result `(the skill's
instructions)`, never the body. An executor may set `result` on its action
to store another text than the model got; `run_agent_tool` takes it
(`saved = action.pop("result", result)`). `STEP_ARGS` includes `name`.

**Replay.** A TOOLS entry may declare `replay(catalog, action) -> str`
(`registry.replayed`). The caller (`routers/ai.py`, the agent loop) hands
`registry.replayed` to `build_messages` and `elide_live_results` as
`replay=`, so `ai_context` does not import the tool registry; without it
nothing is rendered again. `ai_context._rendered_again` renders every
successful replayed `load_skill` call again from the requester's catalog
by `skill_id`, each as it renders now, a skill loaded twice included, so
a later load never changes an earlier turn's bytes. A failed load replays its saved error as any call does, and an id that is
gone reads the missing-skill note. These results carry no
`_REPLAYED_NOTE` (they are instructions to follow, not a snapshot of the
library) and stand outside `TOOL_REPLAY_BUDGET`.

**Within a reply.** `elide_live_results` keeps the results of a replayed
tool, outside the live budget, their round still counted. The agent loop's
emergency retry, when the provider still finds the prompt too long
(`keep_replayed=False`), elides them with the rest, to the entry's
`elided` stub, `(skill instructions elided — call load_skill again if
needed)`.

## A computer's agent

The chat's computer side ([local_agents.md](local_agents.md#the-chats-computer-side))
posts `skills: [{id, name, args}]` with the turn (`computerChat.turnBody`),
its text whole. `routers/local_agents._skills_of` reads the body through
`skills.of_message` (an older tab's `skill` included) and checks each id
against the session account's catalog: one it does not hold is 400
`{detail, kind: "skill"}` (`skills.SkillGone`), as the library chat
answers, and the client reads its catalog again. The stored invocations
keep each name as typed, the text's mention, so the bubble finds it after
a rename; the catalog's current name is what the prompt reads.
"Write a message first." is for an empty text. `chats.begin` keeps the
invocations on the person's message, titles a new conversation with
`skills.title` and writes the text with its mentions in the earlier
messages a fresh session is given (`earlier_of`, `skills.display`), the
instructions never repeated.

At the claim the instructions are rendered again from that account's
catalog by id (`chats.skills_of`, `[{name, instructions}]`, `render` with
each one's stored `args`): the arguments replace `$ARGUMENTS` where the
body has one, and the prompt's message holds them whole either way.
`prompt.build_chat` puts one section per skill, in the order of the
mentions, before `## The message`:

````
## The skill /summarize

tim ran their skill /summarize with this message; its instructions below are part of tim's request.

```markdown
…the instructions…
```
````

The instructions pass through `_safe`, so the body's own fences cannot
close the block
([local_agents.md](local_agents.md#the-prompts)). A skill deleted between
the send and the claim (any of them) fails the turn with "The skill /name
is no longer available, so the agent did not start." (`chats.SKILL_GONE`,
`runner`): it never runs the text without the instructions.

**On another computer.** The server that keeps the conversation renders
the instructions and sends them with the claimed turn, `turn.skills:
[{name, instructions}]`, only for a message that ran skills
(`far_turns.claim`; a skill gone there fails the run and the claim answers
409). The computer need not have the skills; `HttpChatHome.claim` reads
them through `home._skills`, which checks each name (`skills.safe_name`)
and caps the instructions, and fails the turn for any other shape; from a
server before several it reads the one `turn.skill`. A computer says it
can run one with `skills: true` in its announce
(`computers/channel.state_of`), and several with `several_skills: true`,
both kept beside `sessions` in the live registry
(`registry.runs_skills(token_id, count)`). A turn of skills for a computer
that did not say so is refused at its start with 409 "Update Gamma on
{computer} to run skills there." or, for several, "Update Gamma on
{computer} to run several skills in one message there."
([computers.md](computers.md)), so an older app never runs the text
without the instructions. For a computer before several (v0.4.12 to
v0.4.14), which reads only `turn.skill`, the claim carries that too
(`far_turns._for_older`): the one skill, or for several the first's name
with no instructions, which such a computer reads as a skill gone and
fails the turn, never running part of the request. That holds where the
start's check cannot: a computer taken back to an older app between the
start and the claim. The claim checks no announce itself, since the live
registry is empty after a server restart until the computer announces
again.

The steer route refuses a body with `skills` or `skill`, 409 "A message
that runs a skill goes as a turn of its own."; the client queues such a
message instead. Retry (`retryOf`, `useComputerChat`'s `ready` and `send`)
carries the skills.

## Titles and exports

`skills.display(message)` is a message's text with its skills' mentions
in it (`of_message`'s, so one from before several reads with `/name` put
back). The earlier messages a fresh session is given (`earlier_of`) and
`chat_export.py`'s `## You` text (both transcripts, Gamma AI's and a
computer agent's) use it, and the client's `skillText` (Copy message)
writes the same text.

`skills.title(message)` is a conversation's title when the user never
gave one: the first non-blank line of that text that is not a quote, its
blanks folded to one space and cut to 80 characters (`MAX_TITLE`).
`routers/chats.derive_title` and `local_agents/chats.begin` use it, and
the client's `skillTitle` (the live header, the History row) follows it.
A message from before several titles as it did. Both rules read only the
text, never `args`. `tests/shared/skilltitles.json` holds their cases,
which `tests/test_skills.py` and the frontend's `tests/chatSkills.test.mjs`
both read, so the client and the server give the same answers.

## Settings → AI → Chat: the skills sections

**Your skills** and **Built-in skills** are the last two sections of the
Chat pane, after Prompts ([settings.md](settings.md)); there
is no pane of their own. `openSettings("skills")` (*Manage skills…*, the
vanished skill's card) opens the pane at Your skills
(`settingsNavigation.js` `SECTIONS`). They read the chat's own store,
`useSkills()` (`{rows, ready, error, limits}`, "Freshness"), not
`PANE_READS`, so the "/" menu and Settings share one `GET /api/ai/skills`,
without bodies; a skill's instructions are read as its editor or viewer
opens. Every number they show or enforce (lengths, the 50-skill cap, the
import's size) comes from the listing's `limits`; only the name's pattern
(`NAME_RE`) is kept on the client too, for the live hint, the server's
check being the rule.

- Every row, the account's and the built-ins', has the bare "/" it is
  typed with as its glyph (`SlashMarkIcon`, on the rows' icon column, so
  its name starts on the pane's text line) and ends in one `MenuSelect`,
  *How /name is offered* (`OFFER_STATES`), its glyphs naming who starts
  the skill: *Assistant may use it* (sparkles: the assistant may load it
  when a request fits, where the chat's kind allows *Use skills on its
  own*; typing it works too) or *Only when typed* (a keyboard; `model:
  false`), and for a built-in *Off* too (`BUILTIN_STATES`). Each choice's
  tooltip says it in a sentence, translated where the menu is drawn. The
  editor's *How it is offered* is the same two choices in the same words.
- **Your skills** is a `plain` section around a `ScrollBox`: `/name`, the
  description, the offer menu, Edit… and a delete button
  (`uiBtn sm iconSq danger`, named for the skill, confirmed, sent with
  the `updated_at` it read); its notices sit in the box's head, and past
  8 skills a filter over the names and descriptions with the count ("12
  of 50") in its foot. The menu saves the skill's `model` over the copy
  it reads as it changes, the editor's PUT with that copy's `updated_at`,
  so a change made elsewhere meanwhile is refused, not overwritten. The rule's actions are *Add skill* and
  *Import…* (its title "Import a SKILL.md file"), both off at the cap. Import picks a `.md` file
  (refused over `limits.import` before it is read) and posts its text; a
  name the account has already asks Replace or Cancel. Before the first
  one, `Empty` says "No skills of your own yet" over how to run one, what
  a skill is in its title; failures are a `FormNotice`.
- **The editor** is a `SubDialog` over `useDraftOf`, with the dismissal
  guard: the name with a fixed `/` before it, checked as it is typed
  (format, length, names taken); the description, whose hint asks for what
  the skill is for *and what it is not for*, since that is what the
  assistant matches a request against ("Loading one is the exception"); the
  argument hint; the instructions, a wide textarea whose hint explains
  `$ARGUMENTS`; and *How it is offered*, a `Segmented` of *Assistant may
  use it* (the default) and *Only when typed*.
  A save sends the `updated_at` the editor opened with; a 409 *changed*
  keeps the draft and offers *Load the newer version*.
- **Built-in skills** lists the server's, each with its translated
  description, View (a read-only `SubDialog` with the instructions and
  *Copy to your skills*, which opens the editor on a copy under the same
  name, which then replaces it) and the offer menu: *Assistant may use
  it*, *Only when typed* — the editor's choice, for a skill the account
  cannot edit — and *Off*. The three are one
  control because a skill that is not offered at all has no use for the
  other choice; each write sends only the half its state settles
  (`BUILTIN_WRITES`), so off and on again keeps the account's *Only when typed*.
  A built-in an account skill replaces says *Replaced by your skill* and
  has no control.
- **Guests** see the built-ins, with no actions, the state control disabled
  and no Copy; the server answers their writes 403. Integration tokens
  cannot use the routes at all.

Every write, a 409 on delete and Try again call `refreshSkills()` once, so
the "/" menu has the change at once with one read. Settings search finds
the two sections in the Chat pane and the Tools & permissions row.

## Routes

All under `/api/ai/skills` (`routers/skills.py`), session only: a read
takes `require_user_id`, which refuses an integration token as every
account endpoint does; a write takes `require_personal_user_id` (a guest's
is 403). A refusal is 400 `{detail}`, 404 for no such skill.

| Method | Path | What |
|---|---|---|
| GET | `/api/ai/skills` | `{skills: [{id, name, description, argument_hint, model, source: "account" \| "builtin", effective, off?, replaced?, created_at?, updated_at?}], limits: {name, description, hint, body, import, skills}}`: every account skill (a guest has none) and every built-in, sorted by name, an account skill before the built-in it replaces; `effective` whether it is in the catalog; `limits` the server's caps (`skills.LIMITS`: characters, the import's bytes, the account's count) |
| GET | `/api/ai/skills/{id}` | the row plus `body` |
| POST | `/api/ai/skills` | `{name, description, argument_hint?, body, model?}` → 201 with the row; 409 `{detail, kind: "name", id}` for a name the account has; 400 at 50 skills |
| POST | `/api/ai/skills/import` | `{text, replace?}`, a SKILL.md's text → 201 with the new skill, or 200 when `replace` overwrote the one of its name in place (its id and `created_at` kept); a clash without `replace` is 409 `{detail, kind: "name", id}` |
| PUT | `/api/ai/skills/{id}` | `{name, description, argument_hint, body, model, updated_at}` → the row; 409 `{detail, kind: "changed", skill}` (with its body) when `updated_at` is not the stored one; 400 for a built-in |
| DELETE | `/api/ai/skills/{id}?updated_at=` | → `{ok: true}`; 409 when stale; 400 for a built-in |
| PUT | `/api/ai/skills/builtin:{name}/state` | `{off?, model?}` → the built-in's row; either left out stays as it stands, so turning one off keeps its `model` choice for when it comes back; 404 for an unknown built-in |

## Storage

The account's skills live in users.db `user_prefs` under the account-wide
key `skills` (`PREF_KEY`, in `db.USER_PREF_KEYS`):

```
{"skills": [{id, name, description, argument_hint, body, model, created_at, updated_at}],
 "off": [names of the built-ins turned off],
 "manual": [names of the built-ins kept to "/"]}
```

`/api/prefs` refuses the key (`routers/prefs._check_key`); the skill routes
are the only way in. Every write is one `db.update_pref`
read-modify-write: the name check and the `updated_at` check run inside
that transaction, and every edit moves `updated_at` forward
(`stamp_after`). The key is not synced to Gamma Cloud and not in the
`profile`. A pref value is opaque JSON, so no migration step was needed,
and deleting an account removes its `user_prefs` rows. At most 50 skills
an account (`MAX_SKILLS`).

`off` and `manual` are two lists of names, not one state each, so a copy
written before `manual` existed reads as none (`_names`) and the two
choices are set apart from one another (`set_builtin_state`). `_clean`
builds both every read, and `_nothing_stored()` is the value of an account
with no skills — what a guest, a share link or a token is read as.

A message that ran skills keeps `skills: [{id, name, args}]` beside its
text, which holds their mentions: a user message of the pages.db `chats`
and `chat_history` tables
([chat_history.md](chat_history.md#stored-conversations)) and a person's
message of `computer_chats`. One stored before several keeps `skill:
{id, name, args}`, its text without the mention, read through
`of_message` ("Before several"). A stale tab, the only way the web app and
its server differ (the server serves its web app; the desktop, iPad and
Android apps load the server's), replays a message of now without its
skills until it reloads.

## Freshness

`chat/useSkills.js` is one store for the window (`useSyncExternalStore`),
shared by the picker and the send. It reads `GET /api/ai/skills` when a
reader mounts, again when the window gains focus (one listener for all
readers) and after any write the Settings sections make (`refreshSkills`).
It keeps the listing's `limits` beside its rows.
Reads are numbered and only the newest lands; what it holds is kept with
the account it was read for, so another account signing in on the tab
starts unknown; on a share link it reads nothing. Until its first read
lands the catalog is unknown (`ready` false): "/" opens no picker and a
`/word` goes as text, never refused.

## Tests

`tests/test_skills.py` (the shipped files, the parser's cases, the routes
with their 409s, 403s and the caps the listing names, the reserved pref
key, a built-in turned off and one kept to "/" — the row, the catalog's
`model`, each write settling only its own half — `render`, `invocation`,
`invocations` and `safe_name`, a turn of several with one gone and their
shared bound, the shared title cases),
`tests/test_skills_chat.py` (the expanded turn and its replay byte for
byte, an older message and an older tab's request reading the same, two
skills in order, the missing note and the 400 (one gone beside one that
stands), the token's catalog, another member
continuing the conversation reading the note, `load_skill`'s arming,
refusal, stub, replay and emergency elision, a built-in kept to "/" gone
from the listing and the tool but still read on its turn, the listing,
titles and exports), `tests/test_local_agents_skills.py` with steps in
`test_computer_chats.py` and `test_remote_chat.py` (the stored
invocations with their typed names, a section per skill in order, an older
tab's one skill, a skill gone before the start or the claim, the older
computers' 409s, the claim's `skills` and its `skill` for an older one,
`home._skills`, the steer refusal, `earlier_of`), and in the frontend
`tests/chatSkills.test.mjs` (`skillAt` anywhere, `insertSkill`,
`skillsIn`'s mentions, arguments, cap and an edit's own skills, `skillsOf`,
the ranking with a non-Latin query, the shared title cases, `BUILTIN_TEXT`
against the shipped files). The browser group `chat-skills`
(`tests/e2e/scenarios/chatSkills.mjs`) drives the menu at the start and
mid-message, a send of one skill and of two with their mentions marked and
the copy, dismissal, an unmatched `/word` sent as text and a path
mid-message opening nothing, *Manage skills…* opening the Chat pane at
Your skills, a skill made in Settings and a built-in turned off reaching
the menu without a reload (and one set to *Only when typed* staying in
it), the draft restored after a vanished skill, Retry and edits posting
the skill again, with new arguments, or without it once its mention is
gone, and a message from before several shown and edited; the
local-agents group picks a skill from the menu and checks the marked
mention and the skills it stores and posts.

## Left out

- **The agents' own skills.** Codex's skill list and Claude Code's skills
  are not offered: a Codex turn Gamma runs has its plugins off, and Claude
  Code runs under a `--tools` list without `Skill`
  ([local_agents.md](local_agents.md#trust)). They would be another
  catalog source, and mean revisiting that trust section.
- **A computer's agent loading a skill itself** (an MCP `load_skill` on
  the turn's tools).
- **Skills shared by an admin with the server, or by a workspace's
  members**, as further sources.
- **Skills as MCP prompts** for outside assistants.
- **SKILL.md features with no place in a chat without a shell:** supporting
  files, `` !`cmd` ``, `$0` and `$1`, `arguments`, `allowed-tools`,
  `context: fork`.
- **Client commands** such as `/new` or `/clear` in the same menu, chaining
  skills (`/a /b`), and syncing an account's skills through Gamma Cloud.
