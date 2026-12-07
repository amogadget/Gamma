// Help topic "Recording" (docs/dev/help.md "Topics"): record while you
// write, then play it back with the writing coming back in step. The steps'
// beats are record-replay's data-beats (the microphone, the writing, Stop,
// Play, the writing faded, the word back).
import { T } from "../../shared/i18n/i18n.js";
import { TITLES } from "../titles.js";

export default {
  id: "recording",
  group: "read",
  ...TITLES["recording"],
  keywords: T("audio, record, microphone, mic, voice, sound, lecture, meeting, class, playback, replay, transcribe, transcript"),
  needs: [
    { text: T("A page you can edit"), fact: "editable" },
    { text: T("HTTPS, localhost or the desktop app: a browser blocks the microphone on plain HTTP") },
  ],
  parts: [
    { clip: "record-replay", title: T("Record and play back"),
      steps: [
        { beat: 1, text: T("Press the **microphone**, then write as usual") },
        { beat: 2, text: T("Press **Stop** on the pill at the foot of the page") },
        { beat: 4, text: T("Press **Play** on its card: strokes not reached yet fade") },
        { beat: 5, text: T("Each stroke comes back as the sound reaches it") },
      ] },
  ],
  show: {
    requires: { editable: true },
    missing: T("Open a PDF or a notebook you can edit, then press Show me again."),
    steps: [
      { anchor: "viewer.record", placement: "right", title: T("Press the microphone to record"),
        body: T("Tap any stroke or note while it plays to hear that moment."),
        scene: [{ point: "viewer.record" }] },
    ],
  },
  guide: "record-audio",
  related: ["handwriting", "notebooks"],
};
