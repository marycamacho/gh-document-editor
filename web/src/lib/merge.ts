/**
 * Putting a person's changes into a newer version of the document (spec section
 * 4.5). Compares whole lines. Changes to the same line, or to lines next to each
 * other, are for the person to choose between.
 */
import { diff3Merge } from "node-diff3";

/** A place that both people changed, as lines. */
export interface Place {
  mine: string[];
  theirs: string[];
}
/** The document from top to bottom: lines that are settled, and places to choose. */
export type Part = string[] | Place;
export type Choice = "mine" | "theirs" | "both";

const isPlace = (part: Part): part is Place => !Array.isArray(part);

/** `start` is the version that both `mine` and `theirs` began from. */
export function compareVersions(start: string, mine: string, theirs: string): Part[] {
  return diff3Merge(mine.split("\n"), start.split("\n"), theirs.split("\n")).map((region) =>
    region.conflict ? { mine: region.conflict.a, theirs: region.conflict.b } : region.ok,
  );
}

export const placesIn = (parts: Part[]): Place[] => parts.filter(isPlace);

/** The whole text, with one choice for each place, in order. */
export function combine(parts: Part[], choices: Choice[]): string {
  let next = 0;
  return parts
    .flatMap((part) => {
      if (!isPlace(part)) return part;
      const choice = choices[next++];
      if (choice === "mine") return part.mine;
      if (choice === "theirs") return part.theirs;
      return [...part.mine, ...part.theirs];
    })
    .join("\n");
}
