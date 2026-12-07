# Paper metadata and PDF resolution

How a page block learns what paper it holds, and how a link or DOI becomes a
stored PDF. Code: `gamma/routers/metadata.py`, `gamma/routers/pdf.py`.

## Metadata fetch / edit / cite

`/api/metadata/fetch` resolves a page's paper and caches result + BibTeX +
the slide citation on the page block (`properties.meta` / `properties.bibtex`
/ `properties.ppt_cite`). The PDF it reads is the one the page owns
(`documents.model.own_hash` of its document, stored or read in place; a
duplicated page owns none), and its source URL is the address the document
is shown from (`source_address`). The lookup chain, in order:

1. **arXiv API** — id from the source URL, the web page's tags
   (`web_meta`, below) or the PDF text (new- and old-style ids). The record is a `preprint`, or a `journalArticle` when arXiv gives a
   journal reference. When the arXiv record names the DOI of the published version, the
   registrar's record replaces the preprint's (`_published_record`: venue,
   volume, pages and doi.org's own BibTeX; the arXiv id stays on the record,
   so the entry keeps its `eprint` and the popover its arXiv row) — arXiv's
   `journal_ref` is one free-text line ("Phys. Rev. Lett. 116, 061102
   (2016)") that would otherwise be typeset as the journal's name. Taken
   only when the registrar's title is the preprint's, never for arXiv's own
   `10.48550/` DOIs; the preprint record stands when doi.org has nothing.
2. **DOI content negotiation** (doi.org) — the DOI of the web page's tags,
   every DOI in the source URL, then a DOI the web page only printed in its
   text (`web_meta.text_doi`), then every DOI in the scan window, each with
   a glued-suffix trimmed variant. The CSL `type`
   becomes the record's item type (below); a book, a chapter, a conference
   paper, a thesis or a report keeps its publisher, a book or a chapter its
   ISBN.
3. **ISBN lookup** (books) — checksum-valid ISBNs *labelled* "ISBN" in the
   scan window or on the last page (copyright page, back cover), resolved via
   Open Library's books API, then Google Books. Both keyless.
4. **Crossref bibliographic search** — queried with the web page's record
   (its title and first author), then the first page's largest type
   (`pdf_text.title_guess`, below), then the page title (≥3 words; users
   title pages with the paper name, an upload carries its file name), then
   the normalized text head; a query asked once is not asked again. A hit
   is taken when the PDF is its title page; one whose title is only a
   phrase of the text is a record the text names (below). Deterministic;
   keeps most publisher PDFs off the AI.
5. **The web page's record** — what the page the paper was saved from said
   in its citation tags (`web_meta`, below), when no registry record is
   tied to the PDF: a thesis in a repository, a report, a conference paper
   without a DOI. It beats the records the text merely names.
6. **The AI's pick** — when the text names records (steps 1 to 4) but none
   is tied to it, one AI call shows them with the PDF's opening text and
   asks which, if any, is this document (`_ai_pick`, below). None: they are
   dropped and the next step runs. Without AI, the first stands, flagged.
7. **AI extraction** — last resort, and its output is verified (below).

**What the web page said.** A Connector clip keeps what the tab said about
its paper on the page as `properties.web_meta` (`metadata.web_record`,
cleaned: bounded strings, at most 100 authors, a four-digit year, a
checksum-valid ISBN, an item type by our names): `doi` and `arxiv_id` from
the page's own tags or address, `text_doi` for a DOI the page only printed
in its text (the Connector's "possible paper", sent with `doi_from_text`),
and the citation record its Highwire tags carry (`title`, `authors`,
`year`, `venue`, `volume`, `issue`, `pages`, `publisher`, `isbn`,
`journal_abbr`, `kind`, and `date` when it names a month of that year;
[extension.md](extension.md#detection)). An older Connector sends no date,
issue or abbreviation. Every lookup reads it off the
page, so the clip's own lookup and the one the app starts when the page is
opened agree; the second used to run without the detector's identifiers,
and whichever finished last stored its record. A later clip of the same
paper from another page does not overwrite it. `/api/clip` also dedups on
its identifiers ([extension.md](extension.md#the-save-pipeline)).

**The largest type.** `pdf_text.title_guess` reads the first page's lines
in the largest type that holds at least three words (a one-word "ARTICLE"
banner is passed over for the next size down, three sizes at most), in
reading order, up to 300 characters. Only horizontal lines count (arXiv
stamps its id up the left margin in bigger type); a line's size is its
largest letters', and lines within 3% of the chosen size count as it, so a
journal header half a point smaller stays out; spans a gap apart are
joined with a space, since many PDFs set each word as a span of its own.
On the library's 66 PDFs with a registry-confirmed record (October 2026)
it carried the record's title in 53 and was close in 57; the text head's
first 500 characters held it in 59, but amid the running header and the
authors, which is what the cleaner query is for. It misses a journal
header set larger than the title (Elsevier's) and a title shorter than
three words.

The registry helpers (`_fetch_arxiv` / `_arxiv_search` — both parse Atom
entries through `_arxiv_entry_meta` — `_fetch_doi`, `_crossref_search`) also
back the chat agent's `search_papers` tool, with OpenAlex as its third
registry (`gamma/openalex.py`; [ai_tools.md](ai_tools.md)).
Every registry call goes through `_http_get` (20 s timeout);
paper lookups switched off (Settings → Server → Online services, server
option `metadata_lookup`) make it fail at once, so every lookup finds
nothing (an offline server; the browser suite turns them off — a slow Crossref
otherwise held a page's first open, and a test's `networkidle` wait, for
up to 40 s).

**What the steps read.** Identifier scans and title matching use a
`SCAN_CHARS` (20k) head window, deliberately decoupled from the AI-context
pref, **plus the last page** — an issue-clipped Science PDF opens with the
*previous* article's tail (title 7k+ chars in) and prints its own DOI only in
the end-of-article trailer. Only the AI calls are capped at the pref
(`context_char_limit`); the record check reads the whole first page at
least (below).

**What a registry record becomes.** Crossref keeps the publisher's markup
and entities in titles and venues (`<i>Planck</i> 2018 results`,
`CsPbCl<sub>3</sub>`, `Astronomy &amp; Astrophysics`) and inline MathML
(`spin-<mml:math>…1∕2…</mml:math>`), names an organisation author by `name`
rather than `given`/`family`, and keeps a subtitle apart from the title. A
journal that numbers its articles instead of paging them (APS, IOP) gives
the number as `article-number` and no `page`. `_fetch_doi` and
`_crossref_search` store plain text (`textnorm.plain_text`: tags dropped, a
formula read as its text through `gamma/mathml.py`, entities decoded; the
title then reads as the PDF prints it, `spin-1/2`, which is what the title
match and the popover need; an isotope, which APS writes as an
`<mmultiscripts>` whose mass number is a prescript after the element in the
markup, reads `171Yb` as printed, and its BibTeX is `${}^{171}\mathrm{Yb}$`),
join `title: subtitle`, keep organisation
authors, join a person's `given` and `family` as "Given Family", or as
"Family, Given" where that would split back otherwise ("Pereira Campos,
Jorge Fernando", `names.join_name`), take the article number as `pages` (`_csl_pages`), and turn the
registry's work type into the record's item type. doi.org's own BibTeX
carries the same markup, writes months no style defines (`Sept`, `July`)
and leaves the article number out; `bibtex.normalize_entry` writes it as
valid BibTeX, the record's pages added, before it is cached
([import_export.md](import_export.md#bibtex-bibliography) lists the
rules). The quirks as observed live:
[research/registry-records.md](../research/registry-records.md).

**The fields a citation needs.** A style prints what the record held no
field for until step 72: the issue, the journal's abbreviation, the full
date and an address (`meta.issue`, `meta.journal_abbr`, `meta.date`,
`meta.url`; `meta_fields.NEW_FIELDS`, [citations.md](citations.md#the-record-a-citation-reads)).
A record holds each only when it has a value, so one without them is the
record of before them, its BibTeX entry byte for byte. Their sources:

| Source | `issue` | `journal_abbr` | `date` | `url` |
|---|---|---|---|---|
| doi.org, Crossref (`_csl_cited`; Crossref's `select` asks for `issue` and `short-container-title`) | `issue` | `container-title-short` / `short-container-title`, unless it is the journal's title | `issued` when it names a month | — |
| arXiv (`_arxiv_entry_meta`) | — | — | a preprint's first version's `published` day; none for a paper arXiv marks as published (`journal_ref`), whose journal dates it | — |
| the web page's record (`web_record`, `_page_record`) | `citation_issue`, `prism.number` | `citation_journal_abbrev` | the date tag as the page wrote it (`web_page.normalize_date`, then `meta_fields.parse_date`), when it agrees with the year (it supplies a missing year) | — |
| a hand edit (`_edited_record`) | the Issue row | the Journal abbr. row | the Date row | the URL row |
| step 72 ([migrations.md](migrations.md)) | the cached entry's `number` | — | the cached entry's `month`, when the entry's year is the record's | — |

`date` counts only while it is a month or a day of the record's year
(`meta_fields.date_agrees`): the year stays the field a BibTeX key and a
Zotero item are built from, so a date of another year is stale, and every
reader (a citation, BibTeX's `month`, the popover's Date row) takes the
year alone (`tests/shared/citationdates.json` pins the rule on both
sides). The issue and the abbreviation are cut to their limits,
`meta_fields.CITED_MAX` (40 and 300 characters, `clean_cited`), wherever a
record gains them. `url`
is an http(s) address only (`meta_fields.clean_url`), since a citation's
HTML links it; a citation without one links the page's `web_url`
(`citations.record`).

**Item type.** `meta.kind` names what the record describes, under the names
Zotero gives its item types (`gamma/item_types.py`, mirrored for the
interface in `frontend/src/shared/lib/itemTypes.js`, both held to
`tests/shared/itemtypes.json`): `journalArticle`,
`conferencePaper`, `preprint`, `bookSection`, `book`, `thesis`, `report`,
`presentation`, `document`. Zotero's item types are CSL's types under
another spelling, the vocabulary reference managers and citation styles
share, and with Zotero's names a Zotero round trip is the identity. Only the
types a paper library holds are kept. Every source lands on one of them:

- doi.org's and Crossref's work type, through `item_types.from_registry`
  (Crossref's `proceedings-article` and CSL's `paper-conference` alike; a
  DataCite DOI answers in CSL's types, where `article` is a preprint).
  Containers (`journal-issue`, `proceedings`) and types a paper library does
  not cite are left out, and the record's fields decide.
- An arXiv record is a `preprint`, or a `journalArticle` with a journal
  reference; the book registries say `book`.
- The AI classifier picks from the list (its default prompt names it); the
  popover's **Type** row picks from the same list.
- A Zotero import reads `z:itemType`; any Zotero type outside the list
  becomes `document`, and an attachment-only item names none. A Zotero
  link reads the item's type the same way (`gamma/zotero_fields.py`), and
  an item of another type keeps it in Zotero until Gamma's kind changes
  ([zotero_sync.md](zotero_sync.md#merging)).

A record naming no type, or one of the kinds stored before these names, is
read through `item_types.item_type`, and nothing in storage is rewritten:
`notes` and `other` are `document`, `slides` is `presentation`, and `paper`
or nothing is decided by the fields. A publisher without a venue is a
`book`, an arXiv id without a published venue a `preprint`, anything else a
`journalArticle`, so a record of unknown type keeps the warning a paper gets.
An AI reply to a customised prompt that still answers the old kinds is read
the same way.

The type picks the BibTeX entry type
([import_export.md](import_export.md#bibtex-bibliography)), the Zotero RDF
item ([import_export.md](import_export.md#zotero-rdf-export)), the popover's
rows (a chapter's venue reads "Book title", a thesis's publisher
"University", a report's "Institution"; a field outside the type's rows
stays visible while it holds a value), whether AI metadata is flagged
(below) and the `Type:` line the AI `cite` tool prints. A thesis or a
report that names no publisher takes its venue as one
(`item_types.publisher`): the AI was asked for a publisher on books only
before, so an older thesis record holds the university as its venue.

**Trust rules** (the first DOI on page 1 can belong to a *cited* paper, a
short registry title can be a phrase of a longer one, and AI output can be
a plausible hallucination):

- Identifiers with **URL-level trust** are accepted outright: the source
  URL (`doc.url`), the `web_url` the extension clipped from, the `doi` and
  `arxiv_id` of `web_meta` (what `detect.js` read off the publisher page's
  own meta tags), and a DOI or arXiv id the user types into the popover
  (below). A `web_meta.text_doi` is not: the page may only cite that paper,
  so its record is tied to the PDF like any text DOI, and on a page with no
  PDF it is stored flagged.
- The web page's citation record is trusted like the DOI its tags carry,
  the same tags' word; it is the record only when no registry confirms one,
  and with it the Crossref title search also accepts a hit whose title is
  near-identical (≥0.92) with a compatible year, as for an AI title, which
  is how a page with no PDF text finds its registry record.
- A record found via the *text* (an arXiv id or a DOI printed in it, a
  Crossref search hit) counts as **confirmed** only when the PDF is its
  title page (`_tie` → `"title"`, `_Document`). That rule confirms without
  the AI, so it fires only on the clear case; anything less goes to the
  AI or stands flagged, since a record wrongly confirmed is cited
  unchecked and one wrongly flagged is not.
  - **Its title is the document's own:** near-identical (≥0.92, `_alike`)
    to the first page's largest type. Only when there is no largest type
    (an unreadable layout) does a run of up to three
    whole lines of the first page count instead, 15 characters at least
    (`TITLE_MIN`) and not opening with a numbered section heading ("1
    Introduction", "IV. DISCUSSION"; "C. elegans …" is a title). Beside a
    largest type, a line of the first page's title block (its first 25
    lines) only ranks a record as `title_only`: such a line can be a
    heading naming a cited work, a CV's or a syllabus's entry, with that
    work's authors under it. Lines of later pages (slides, a table of
    contents, a reference list) count for nothing. Letter-spaced titles are
    folded and line-break hyphens joined. Titles that differ in a part
    number ("… chains. I" / "… II"), or where one is the other with words
    more around it ("Comment on X", "X: Erratum", "X (Retracted)", "X
    revisited"; four characters or more, so a glued footnote mark is no
    such word), are different works, however alike the rest. A title with a subtitle (doi.org joins them, "main:
    sub") is also the document's where its main title is and its subtitle
    is a line of its own just after it, as PDFs set them; a main title
    alone is a series' ("Planck 2018 results"), every volume's, so a
    Crossref hit is tied on its doi.org record, which carries the subtitle,
    and a hit whose doi.org fetch fails is a phrase at most.
  - **One of its authors is printed by it:** a surname in the lines just
    before and after the title (the largest type's line, where a title
    wrapped over more lines begins, or the title block when it is not
    found), not anywhere in the head, whose reference
    list prints every cited work's authors. A surname matches a capitalized
    word, as names are printed ("Lee", "LEE", "McDonald"; never "sense" for
    Sen), with accents folded, pdflatex's old (OT1) accents set as marks of
    their own ("M¨uller") and letters with no decomposition (ı, ł, ø, ß)
    included, affiliation marks glued to the name split off ("Ofek1*") or
    passed over when they are letters ("Johnsona,b": a word opening with a
    surname of three letters or more, up to two letters more), and suffixes
    passed over. A record's surname is its name's (`names.family_name`:
    "Pereira Campos" of "Pereira Campos, Jorge Fernando", a name joined
    "Family, Given"), whose last word is matched, so a page that prints
    initials ("J. F. Pereira Campos") ties it. A preprint's published record counts beside it (arXiv may
    list a collaboration where the page prints names).
  - A record whose title is the document's own but with no author found by
    it, or that is a line of the title block beside a largest type it is
    not, is stored as `title_only`, unconfirmed: most often the paper's own
    record under an author list the text mangles or a title the largest
    type misses (one sharing its size with "Abstract", a two-word title it
    skips, an Elsevier masthead set larger than the title), sometimes
    another work under the same title. The AI is shown it first. A record whose authors cannot be matched (none
    listed: a supplement's component, a front-matter page, a textbook
    chapter on the topic; another script than Latin) is never more. A
    subtitle the PDF does not print makes a record `title_only` at most
    when its main title is the document's (`_named_tie`). Crossref's
    supplementary components, peer reviews and grants are no candidates at
    all.
- An ISBN printed in the PDF is tied by the book's title page like any
  record, a short title ("Lasers") allowed as a line of the title block
  since the ISBN vouches for it. A reference list, a syllabus or a review
  printing a book's ISBN with its title only names the book
  (`_record_in_text`: the title, or a short title and an author, in the
  text head).
- Otherwise the text only **names** a record: a Crossref hit whose title
  occurs in the text (`_title_in_text`: whole words, normalized for case,
  ligatures and line-break hyphens, ≥15 characters; a title with a subtitle
  also counts when both parts appear, the subtitle ≥8 characters) is stored
  as `phrase`, and the record behind an identifier the text prints that
  does not tie, as `id_only` (its title may occur in the text too: a cited
  work's does). A phrase of a longer title, a section heading and a
  reference list's titles all pass this test, so it confirms nothing. The
  named records are ranked: a `title_only` record first, then an
  identifier whose title the text prints, then a title search phrase,
  then an identifier alone. A DOI found once is fetched and named once (the
  lookup keeps its doi.org answers), and the title search fetches a few
  phrase hits, five when the AI can pick among them and three when it
  cannot. When no record is tied and the web page has no record, the AI
  picks among the best five (`_ai_pick`): one call with the text AI
  extraction reads (the pref-sized head), the whole first page at least (an
  issue-clipped article's title sits after the previous article's tail),
  and the records numbered (title, authors, year, type, venue, publisher,
  identifiers), `MATCH_PROMPT` asking which is the same work (this version
  or another: a preprint, the published article, the paper a supplement
  belongs to) and not a work the document cites or shares a topic or a
  title phrase with. The answer is the last JSON object in the reply that
  names a record (`_answer`), whatever reasoning surrounds it. It runs on
  the account's metadata model (its metadata task; a lookup names no
  model, [ai.md](ai.md#models-for-each-task)) at the model's lowest reasoning effort and
  is counted as metadata usage. Its pick is stored confirmed (`match:
  "ai"`); "none" drops them all and the AI reads the document itself; a
  refused call (a used-up allowance, too many calls) or any failure keeps
  the best ranked, flagged, and the lookup does not fail. Without AI the
  best ranked is kept, flagged.
- AI output goes through `_verify_ai_meta`: an identifier it produced is
  resolved, and its registry record replaces the reading only when it is
  the work the AI read (`_same_work`: ≥0.92 title similarity and a
  compatible year) or the PDF is its title page; one that names another
  work is dropped, and so is one that resolves nowhere and doesn't occur in
  the PDF (fabricated). The AI title is cross-checked against Crossref on
  the same evidence: each hit whose main title is the AI's is tied on its
  doi.org record (a few at most, the lookup's own fetches reused, the
  records the AI's check rejected skipped), so a subtitled paper is found
  and a series' other volume is not; a hit whose fetch fails is taken only
  on the AI's own title.
- **Book search.** When the AI classified the document as a `book` (or a
  `document`, where it files a book it is unsure of) and Crossref has
  nothing, the AI title + first author go to
  `_book_search` (Open Library `search.json`, then Google Books
  `intitle:/inauthor:`). `_pick_book_match` accepts a hit only when the
  titles are alike (≥0.9, or one is the other plus a subtitle) *and* an
  author surname agrees: both were read off the title page, and the
  registry confirms they name a real book. Otherwise it takes a hit whose
  title and an author the text names (`_record_in_text`). The registry supplies the
  canonical title, authors and publisher. The AI-read year stays, since it
  names the edition in hand while the registry's is the first publication.
  An ISBN is adopted only if the PDF text prints it, so books published
  before ISBNs resolve through this path too.

**Source, match and the unverified flag.** `meta.source` is `arxiv` / `doi` /
`isbn` / `crossref` (search hit whose doi.org fetch failed) / `openlibrary`
/ `googlebooks` / `page` (the web page's record) / `ai` / `manual`. It says
where a record came from, not what tied it to the document: `doi` covers a
DOI from the paper's own address and a title search hit alike. Every
fetched record also stores `meta.match`, what tied it (the table above
`MATCH_CONFIRMED` in `routers/metadata.py`): `source` (an identifier from
the paper's address, the web page it was saved from or that page's tags),
`page` (the web page's record, or a registry record whose title and year
agree with it), `typed` (an identifier the user typed), `title` (the PDF
is its title page), `ai` (the AI picked it, or the registry holds the
title the AI read), and unconfirmed `title_only` (its title is the
PDF's own, no author found by it), `phrase` (a title search hit whose
title only occurs in the text), `id_only` (the record of an identifier
printed in the PDF that nothing ties to it) and `ai_reading` (the AI's
reading, no registry record). `meta.unverified`
follows from it (`_unconfirmed`): true for `title_only`, `phrase` and `id_only`, and for
an AI reading of a type a registry could confirm (it may belong to a work
the document cites, or be a plausible hallucination). Unverified
records get a red "!" badge on the metadata button, a red Source row in the
popover, a red "!" + source tag beside the slide citation in the share
popover, and a red cell in the Settings → Maintenance table, whose
*to fetch* tile and *Fetch {n} records* button take them all. The wording lives
in one place, `metaSourceInfo` in `frontend/src/shared/lib/metaSource.js`
(re-exported by `utils.js`): a confirmed registry record's Source row says
what tied it ("doi.org · confirmed by AI", "· title page match", "· via its
link", "· via its web page", "· from your identifier"), an unconfirmed
one's hint says why it warns (no author found by its
title, a title search phrase, or an identifier printed in the PDF), and a
record from before `match` reads as before (a Zotero import says so). The
predicate `isUnverifiedPaperMeta(source, kind, unverified)` falls back to
the same type rule for records stored before the flag existed; records
stored before `match` keep the flag they were stored with until a refetch. For AI records
the warning fires only for the types a registry holds
(`item_types.CHECKABLE`: journal article, conference paper, preprint,
chapter, book). A thesis, a report, slides and course notes have no registry
record to verify against, so they get a quiet "AI-extracted (document)"
instead. A hand edit keeps the item type unless the Type row changed it, and
clears the flag (the user vouched for the record). So does **Verify** on a flagged Source row, without
an edit: `/api/metadata/verify` sets `meta.user_verified` and clears
`meta.unverified`, keeping the source, so the row reads "AI-extracted —
verified by hand" (Settings: "AI ✓"). With unsaved edits in the popover,
Verify saves them instead. A refetch replaces the record and drops the mark.

**When.** A lookup that stores a record stamps `meta.at` (UTC, the
`page_now` shape), and so does a hand edit; Verify keeps the stamp, since
the record is unchanged. A failed lookup's time is `meta_error.at`, as
before. Attaching or replacing a page's PDF drops `meta_error`, since that
lookup read the old file, so the new one is looked up again. The popover shows the stamp in a Fetched row (Edited for a manual
record), and the Settings → Maintenance table in its Fetched column: the
time today, else the day, with the full date and time on hover; for a paper
whose lookup found nothing, that lookup's time. Records stored before the
stamp, and imported ones, have none and show "—".

The fetch also kicks background search indexing for the paper
(`ai_context.ensure_indexed`) — the paper is being set up, so search, the AI
document map and library-wide Ctrl+F shouldn't wait for the first search to
discover it. `/api/metadata/update` saves hand-edited fields from the
metadata popover (rebuilds BibTeX, source `manual`, invalidates the cached
citation). The popover is `frontend/src/citations/MetadataPopover.jsx`, a
chunk of its own App fetches when the pointer or focus reaches the ⓘ
button or its row in the page's ⋯: it holds its drafts, the text check
and the save and Verify requests, and App takes the record it saved or
verified (`metaSaved`, `metaVerified`) for the open page. The popover's **Date** row stands for the year
(`itemTypes.metaDate`: the record's date while it agrees with the year,
else the year as stored), and the save sends it as `date`:
`meta_fields.parse_date` reads `2020`, `2020-03`, `2020-03-05` or
`2020/3/5` into the year and, when more precise, the date, and anything
else (`in press`) is the year as typed, with no date; a `year` sent
without a `date` (a tab from before the row) goes through the same
parse. A journal article's rows gain **Journal abbr.** and **Issue**, and
every type ends with a **URL** row. The rules for the four new keys: one
the edit does not send keeps the value stored when the write runs (a tab
from before them sends none); one sent blank goes; only the sent keys
decide whether the edit is blank, and a clear takes them all with the
record; a record found from a typed DOI or arXiv id keeps none of the old
paper's; a date the edit's year disagrees with goes (an edit of the year
alone). The record is merged, and its entry built, inside the write
(`_save_props` takes a function of the stored properties), from what the
page holds then, not from what the request read before another write
replaced it. `issue` is cut at 40 characters, `journal_abbr` at 300, and
`url` goes through `clean_url`. A DOI or arXiv id that differs from the stored record's is
looked up instead (`_typed_identifier_record`; pasted links are read with
`clip.norm_doi`/`norm_arxiv`, and case does not count as a change): the
registry's record and BibTeX replace the sent fields, source `doi` or
`arxiv`, not flagged. A new DOI goes first and keeps the form's arXiv id;
a new arXiv id alone takes arXiv's record, then the published DOI it
names (`_published_record`). One that resolves nowhere leaves the fields
as typed. The answer's `lookup` (`{registry, id, found}`) gives the
popover's status line. So the way out of a wrong record (a supplement
prints only cited papers' DOIs) is to type the right DOI and save; ↻
re-reads the PDF and does not keep a typed DOI. The popover sends the
Type row's choice as `meta.kind`; one not
sent, or not an item type, keeps the stored type, so a conference paper
stays an `@inproceedings` after its title is corrected. The type alone is not
a record: blanking every field clears the metadata, its pinned key with it.
The popover follows the same rule, so what it says is what the server
kept: with no record yet, a draft whose fields are all blank (a Type or a
Cite key alone) offers no Save until a field is filled; over a record, the
button reads **Clear metadata** (danger), and the status line says
"Metadata cleared." from the answer's `meta: null`. The URL row reads an
address typed without its scheme (`example.org/book`) as the https one
(`_typed_url`), as an address bar does, before `clean_url` judges it. In the popover, the DOI and arXiv rows carry an open-on-registry
link and a copy button for that URL beside the field. A page with a PDF
also gets a read-only Source file row (the attachment's path, with a copy
button); replacing the PDF goes through the paperclip (detach, attach).

**Citation key.** The BibTeX key is generated from the first author's surname
and the year (`bibtex_keys.default_key`: the name's last word as it always was,
the surname's of a name `names.join_name` writes "Family, Given"; an entry
built again keeps the key its cached entry carries while the first author
and the year stay, `bibtex_keys.rebuilt_key`). The popover's Cite key row pins one as
`properties.cite_key`, beside `meta` so a refetch keeps it. Empty means
generated, and the placeholder shows the key in use. A cached fetch answers
`bibtex.page_entry`, the entry every other surface prints, so the popover's
Copy BibTeX and the `.bib` export agree on the key. How a pin is cleaned
and who reads it: [import_export.md](import_export.md#bibtex-bibliography).

**Slide citation.** The PPT-style markdown citation is generated *in the
same fetch* as the metadata (`_make_ppt_cite`, one AI call over the BibTeX;
the client passes its `cite_prompt` pref; neither the fetch nor
`/api/metadata/cite` takes a model, so it runs on the account's metadata
model, as `/api/clip`'s lookup does) and returned as `ppt_cite`, so it is ready the moment the record
is. A citation failure
never fails the fetch. `/api/metadata/cite` is the regenerate path (↻ in the
Share dialog's Citation section; it sends the entry every surface prints,
`bibtex.page_entry`, so a page with a record and no kept entry is cited
from the entry built from it, as the fetch does) and the fallback the
client's citation effect uses on open
for pages whose record predates this, whose citation call failed, or whose
metadata was just edited — one attempt per page per session, only when AI
is configured. On a read-only page (a viewer's, a page set to Reading,
[ai.md](ai.md#reading-a-page)) neither the lookup on open nor the
citation effect runs, and the ↻ is hidden (`CitationShareSection` without
`onRegenerate`); the stored record still shows, and the citation is made
once the lock is lifted. On the server, the Connector's clip and the
agent's `save_paper` start no lookup for a page the actor set to Reading
(`routers/clip._maybe_start_metadata`).

`GET /api/metadata/status` reports library-wide health (per paper: metadata
present/failed + source/kind, extracted-text chars and index state from the
FTS tables; the chars are the count the indexer kept per paper, a lookup).
It lists every library document with a document or a record; a paper's
`doc_id` is the PDF it owns, as for the lookup (`""` on a duplicated page).
A library document is the library's paper
([work_folders.md](work_folders.md) "The library rule",
`work_folders.library.library_document`): a page outside every work folder
unless its PDF is read in place, and a work folder's file once it is added
to the library. So an opened PDF read where it is, and a figure or a build
of a work folder, are no paper of the library: not listed, and a batch
leaves them out, counted as `skipped`. A work folder's file not in the
library has no record at all: `metadata/fetch` answers it 409 ("A work
folder's file has no record: add it to the library to look one up."), and
the open page does not ask; an opened PDF may still be looked up by hand.
It feeds the Settings → Maintenance
pane's status table and its adaptive batch retry (selected, else missing + unverified; plus "Refetch
all"/"Refetch shown"). The batch is the `metadata` background job (`POST
/api/jobs/metadata`, [tasks.md](tasks.md)): the server looks the papers up
one after the other with `force`, through the same `fetch_page_metadata` as
`metadata/fetch`, so closing Settings or the tab does not stop it. The pane's
batch row shows the job's progress and Stop, and the table reads itself again
after each paper.

No Google Scholar — it has no API and blocks scraping. The book registries
(Open Library, Google Books' anonymous quota) are keyless public APIs;
neither needs configuration. Google Books' quota belongs to the server's
address, so a batch of book-like documents can run into its 429. A 429 is not
retried: Google Books then rests for the `Retry-After` it names, else 10
minutes (`_google_books`), and says so in one log line. In the meantime a
book lookup asks Open Library alone, and the AI-read record stands as it is.

PDF uploads use the browser-provided original filename as their initial page
title. Once the upload UI completes, a single file opens and gets the open
page's lookup; several files go to the same `metadata` job, without `force`.
That job is one per account and workspace, so a later upload adds its papers
to the job already running. The open page receives the record over its
socket: App's remote-op handler copies `meta`, `bibtex` and `ppt_cite` into
the metadata button's state, so a lookup run elsewhere (this job, the
extension's clip) shows without a reload.
The page stores an `auto_title` compare-and-swap marker: a successful lookup may
replace that filename with the paper title only while the page title still
matches the marker, and only with a record that is not unverified (a work
folder's PDF added to the library gets the marker on its title as it
stands then, its file's stem as a rule, and Remove from library gives it
the stem back): the
marker waits for a confirmed record, a typed identifier or a hand edit. Any explicit rename clears it, so a slow lookup cannot
overwrite the user's edit. The fetch response always carries `page_title`,
the page's title as it stands after the write (`title_updated` says whether
*this* call did the rename): two lookups can race — the extension's
background lookup after a clip and the one the app starts when the page is
opened — and the loser still has to show the winner's rename, so the client
(`mergeMetaResult` in App.jsx) takes the server's title over its own copy and
drops the marker once the title has moved off it. A lookup that is not
forced fills in a missing record, and checks again inside its write:
a record saved while it ran (a hand edit in the popover during the
lookup the app starts on open, another lookup) stands, and the lookup
answers with it (`cached`, `_stored_answer`), found or not, with no
`meta_error` beside it (`unless_held` in `fetch_page_metadata`; a change
function given to `_save_props` returns None to write nothing). The ↻
refresh is forced and replaces it. The AI fallback model is the account's
metadata task, picked in Settings → AI → Models (Metadata & citations);
the fetch, the batch job and `/metadata/cite` take no model of their own.
A lookup whose AI part ran says which model ran (`routed`); when the chat
model stood in for one no longer offered, the open page's task row says
so. An arXiv id or a DOI that ties to the PDF does not call that
model, one the text only names goes to its check (`_ai_pick`).

## PDF resolution

Institutional subscriptions apply to the **backend's outbound network**, not
the browser opening Gamma. Run the backend on the subscribing institution's
network (or its supported full-tunnel VPN) to fetch subscribed PDFs directly.
With a network proxy set ([network_proxy.md](network_proxy.md)), the
publisher sees the proxy's exit, so a proxy abroad loses the campus
address: add the publishers to "Don't use the proxy for", or give them a
direct rule in the proxy client, as for the browser. That setting is a
network proxy, not a library proxy (EZproxy), which Gamma does not speak.
There is no publisher allowlist: direct PDF links and article pages advertising
`citation_pdf_url` use the same resolution path. APS article pages use their
direct `/pdf/` route before the advertised legacy `link.aps.org` URL, which
can redirect back to the abstract.

Outbound fetches retain cookies across redirects in a fresh in-memory cookie
jar per fetch. This supports publisher handshakes such as Nature's without
sharing sessions between users. Every redirect
still passes the SSRF guard. This does not execute JavaScript or solve browser
challenges. If a publisher requires those, open its PDF in your browser and
use the Gamma Connector, or download the file and drop it into Gamma. The
Connector tries a browser upload first when saving from a PDF tab; on article
pages it falls back to the browser if the server's save fails.

`/api/resolve-pdf`: arXiv abs/html→pdf rewrite (new- and old-style ids,
`pdf.ARXIV_ID`) → direct fetch (an arXiv PDF that `arxiv.org` refuses, as it
does some to programs with a 406, is fetched from `export.arxiv.org`, arXiv's
host for automated clients) → HTML pages inspected for the `citation_pdf_url`
meta tag, a page that only redirects by `<meta http-equiv="refresh">` followed
first (up to two hops; Elsevier's DOI landing, linkinghub, is one) → Unpaywall
open-access fallback for DOIs (`_open_access_pdfs`: every location with a PDF,
published before accepted before submitted, the publisher's copy before a
repository's, each URL once). Up to four copies (`OA_TRIES`) are tried in that
order and the first that answers with a PDF wins, so one broken repository
link does not end the fallback. When none confirms, the best one is still
handed on for the proxy to try. The fallback is disabled when the
request sends `allow_oa: false` and identifies itself with a fixed project
email in `routers/pdf.py` (`CONTACT_EMAIL`, no config). Non-published
substitutions return a `note` the frontend surfaces.

The answer also carries a `version` when the walk knows it: `publisher` (the
article page's own PDF), `preprint` (an arXiv PDF), or an open-access copy's
`published` / `accepted` / `submitted`; a PDF the link itself served is of
unknown version. `resolve_source(published_only=True)` (the agent's
`fetch_paper` with `version: "published"`) substitutes only published
open-access copies; when the only copies are other versions it answers 400
naming them.

Resolution only picks a candidate URL — the download behind it can still fail
(paywall, blocked server-side fetch, HTML behind the link). So `openPdf` in
`app/App.jsx` preflights the resolved URL with `probePdfUrl` (`shared/lib/utils.js`): it opens
`/api/pdf` without `save=1`, keeps the headers and cancels the body, and only
then creates the page. `/api/pdf` is the single arbiter of "is this a PDF" —
its 400 `detail` becomes the failure status, and no page is left behind. A URL
whose paper is already in the library skips the preflight, so an existing page
stays openable even after its source goes away.

### Connected publisher sessions

The Connector's cookie button (the popup footer's **Publisher sessions**
drawer) imports a snapshot of cookies for the current HTTPS publisher host. `GET /api/publisher-sessions`
returns supported publisher roots and the caller's connection metadata;
`POST` replaces one host's snapshot and `DELETE /{host}` disconnects it.
Cookie values are never returned. Guest accounts and share links cannot use
these endpoints. Imports require HTTPS (including the existing trusted proxy
configuration) or localhost and are bounded to 256 KiB / 200 cookies.

`users.db.publisher_sessions` stores authenticated Fernet ciphertext
per `(user_id, host)`, each sealed with its account's id. The key is generated at `GAMMA_DATA_DIR/publisher-sessions.key`
with private file permissions where supported, or supplied as a Fernet key in
`GAMMA_PUBLISHER_SESSION_KEY`. Keep it stable across workers and restarts. Encryption
protects a database copy without the key; the server operator can access the key
and credentials. Workspace exports and backups do not include this account table.
Full server backups contain the encrypted rows but do not copy the key: retain
the key separately or reconnect after moving/restoring to another machine.

A snapshot also keeps the connecting browser's User-Agent (`user_agent` in the
`POST`, the Connector's `navigator.userAgent`; optional, dropped when it is not
a plain header value). Every request to that host then presents it
(`net_guard._BrowserAgent`, redirects included), so a cookie the site bound to
that browser — a bot check's clearance, which Cloudflare ties to the
User-Agent and the IP address — is sent the way it was issued. That helps
where the server shares the browser's network (the desktop app, a server on
the same machine); it cannot help a server behind another IP address.

Authenticated `/api/resolve-pdf`, `/api/pdf`, and `/api/clip` requests seed their
outbound cookie jar from the caller's snapshots via a request-local ContextVar.
Each guarded fetch gets its own jar, except inside `net_guard.browsing_session`:
`/api/clip` and the AI's `fetch_paper` run the resolver's walk and the download
in one, so a cookie the landing page sets reaches the PDF request, as in a
browser tab. The resolver fetches an advertised `citation_pdf_url` with the
article page as `Referer` and returns it (`referer`) for the download.
AI chat's `fetch_paper` tool also uses the caller's snapshots: `_chat_scope`
captures the authenticated account, and the tool binds and resets the ContextVar
inside its worker (streamed tools run in a separate thread). The model cannot
choose an account and never receives the cookie values. **Fetch documents**
controls the tool; the per-chat-kind **Use journal sign-ins** permission
(`publisher_cookies`, default on) controls cookie use. When off, `_chat_scope`
excludes the account from the fetch context, so it also bypasses authenticated
cached text. Stored connections and interactive PDF downloads are unchanged.
Host, path, HTTPS and expiry checks apply on every redirect. Parent-domain cookies
are narrowed to the exact connected host. Guest, anonymous and share requests,
other AI tools and background jobs do not use these credentials. Fetched text
and URL aliases are cached by account and a fingerprint of its usable cookies,
so one account cannot reuse another's authenticated document. Connecting,
refreshing, disconnecting or expiring cookies changes that cache partition,
so an abstract cached under the old access is fetched again under the new. Proxy responses are
private and not cached by shared HTTP caches. Saved PDFs retain the workspace's
normal access rules; connecting a session does not alter workspace permissions.

Session cookies are capped at 24 hours, others at 30 days or original expiry.
Upstream cookie changes are transient; the Connector re-imports a connected
host's snapshot on its own when the user visits that host and the copy is
over an hour old (its `autoRefreshSessions` setting, on by default; the rule
in [extension.md](extension.md#publisher-sessions)), and **Refresh now** in
its drawer does so by hand. Disconnect removes the live record; existing full server
backups may retain encrypted older snapshots. Deleting an account deletes its
connections. Supported roots are explicit in `publisher_sessions.py`; a different
publisher host (even a sibling) needs its own connection. CAPTCHA clearance tied
to a browser/IP may still fail, so the browser upload fallback remains available;
in the AI chat that fallback is the browser handoff
([ai_tools.md](ai_tools.md#walls-and-the-browser-handoff)), after which the
Connector refreshes the connected host's snapshot from the session that worked.
