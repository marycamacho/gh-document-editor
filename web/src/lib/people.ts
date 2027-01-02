/** Sentences about other people who work on a document (spec sections 4.4 and 4.5). */
import type { ChangeAnswer, EditorView } from "../../../shared/api";

const when = (time: number) =>
  new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

const list = new Intl.ListFormat("en");

/** For example "Ana since Mar 3, 2027, 10:42 AM and Ben since Mar 3, 2027, 11:00 AM". */
export const whoSince = (editors: EditorView[]) =>
  list.format(editors.map(({ name, since }) => `${name} since ${when(since)}`));

/** "Being edited by …" for each document that someone else is editing. */
export function beingEdited(editors: EditorView[]): ReadonlyMap<string, string> {
  const paths = new Set(editors.map(({ path }) => path));
  return new Map(
    [...paths].map((path) => [
      path,
      `Being edited by ${whoSince(editors.filter((e) => e.path === path))}`,
    ]),
  );
}

/** The other person's name, or null when it was this person, or GitHub does not know. */
export const otherName = ({ name, you }: ChangeAnswer) => (you ? null : name);

/** For example "Ana updated it on March 3." */
export function whoUpdated({ name, you, at }: ChangeAnswer): string {
  const date = at && new Date(at).toLocaleDateString(undefined, { month: "long", day: "numeric" });
  const on = date ? ` on ${date}` : "";
  return you ? `You saved another version of it${on}.` : `${name ?? "Someone"} updated it${on}.`;
}
