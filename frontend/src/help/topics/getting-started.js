// Help topic "Getting started" (docs/dev/help.md "Topics"): Help's Start
// here, in no group. Its tour is the first run on a real paper; its parts
// are the two things that tour does first, adding a paper and highlighting
// it. Steps name beats of their clips (data-beats in help/clips/).
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "getting-started",
  group: null,
  ...TITLES["getting-started"],
  keywords: T("start, begin, first steps, basics, how to, tutorial, welcome, tour, new account, first paper, onboarding"),
  parts: [
    { clip: "paper-fetch", title: T("Add a paper"),
      steps: [
        { beat: 0, text: T("Press **+** at the top of the window") },
        { beat: 1, text: T("Paste a link, a DOI or an arXiv id") },
        { beat: 2, text: T("Press **Enter**: Gamma finds the PDF") },
        { beat: 3, text: T("The paper opens beside its notes; Gamma looks up its title and details") },
      ] },
    { clip: "highlight-note", title: T("Highlight and take notes"),
      steps: [
        { beat: 0, text: T("Drag across a sentence to select it") },
        { beat: 1, text: T("Pick a colour in the popup that opens") },
        { beat: 3, text: T("The highlight lands in **Notes**, linked to its place") },
        { text: T("Type under it to add your own note") },
      ] },
  ],
  tour: "first-run",
  tryIt: "welcome",
  guide: "getting-started",
  related: ["add-papers", "highlights", "notes", "handwriting"],
};
