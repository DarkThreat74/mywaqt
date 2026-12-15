/**
 * What's-new log — bump APP_VERSION and prepend an entry every release.
 * Written for people, not engineers: what changed for them, in one line.
 *
 * The notifications page shows an envelope card once per unseen version;
 * missed versions fold into a single card so a user who skipped three
 * releases still sees one envelope, not three.
 */

export interface AppUpdate {
  /** bump on every deploy that should announce itself */
  version: number;
  /** envelope headline */
  title: string;
  /** card body lines — plain language, one change per line */
  lines: string[];
}

export const APP_VERSION = 1;

export const APP_UPDATES: AppUpdate[] = [
  {
    version: 1,
    title: "A fresh update landed",
    lines: [
      "The Qibla compass steadies itself faster and warns you when the phone is tilted or near metal.",
      "Scroll stats now sync between your devices — and say which phone they came from.",
      "Share a friend's profile straight to their Waqt inbox, wrapped in an envelope.",
      "Birthdays learned new tricks: your own card shows your photo, and shared profiles can show a birthday.",
      "The Recite coach names the maqam more honestly — and you can wipe old stats from the Stats tab.",
      "Your profile now shows your lifting history and a more honest time-to-peak.",
      "Friend requests are simpler: search a name, tap Add — no more codes.",
      "Lots of small fixes under the hood: notifications spacing, the scroll counter pill, and more.",
    ],
  },
];

/** Versions the user hasn't seen yet — newest first. */
export function unseenUpdates(seenVersion: number): AppUpdate[] {
  return APP_UPDATES.filter((u) => u.version > seenVersion)
    .sort((a, b) => b.version - a.version);
}
