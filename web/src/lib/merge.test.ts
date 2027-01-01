import { describe, expect, it } from "vitest";
import { type Choice, combine, compareVersions, placesIn } from "./merge";

const START = "# Goals\n\nOne\n\nTwo\n\nThree\n";
const update = (mine: string, theirs: string, ...choices: Choice[]) => {
  const parts = compareVersions(START, mine, theirs);
  expect(placesIn(parts)).toHaveLength(choices.length);
  return combine(parts, choices);
};

describe("putting changes into a newer version", () => {
  it("keeps both when they are in different places", () => {
    const mine = START.replace("One", "One, mine");
    const theirs = START.replace("Three", "Three, theirs") + "Four\n";
    expect(update(mine, theirs)).toBe("# Goals\n\nOne, mine\n\nTwo\n\nThree, theirs\nFour\n");
  });

  it("asks nothing when both made the same change, or only one changed anything", () => {
    const changed = START.replace("Two", "2");
    expect(update(changed, changed)).toBe(changed);
    expect(update(START, changed)).toBe(changed);
    expect(update(changed, START)).toBe(changed);
  });

  it.each<[Choice, string]>([
    ["mine", "Mine"],
    ["theirs", "Theirs"],
    ["both", "Mine\nTheirs"],
  ])("keeps %s where both changed the same line", (choice, kept) => {
    const result = update(START.replace("Two", "Mine"), START.replace("Two", "Theirs"), choice);
    expect(result).toBe(START.replace("Two", kept));
  });

  it("uses each choice in its own place", () => {
    const mine = START.replace("One", "Mine 1").replace("Three", "Mine 3");
    const theirs = START.replace("One", "Theirs 1").replace("Three", "Theirs 3");
    expect(update(mine, theirs, "theirs", "mine")).toBe("# Goals\n\nTheirs 1\n\nTwo\n\nMine 3\n");
  });

  it("asks when one person deleted what the other changed", () => {
    const mine = START.replace("Two\n", "");
    const theirs = START.replace("Two", "Two, theirs");
    const [place] = placesIn(compareVersions(START, mine, theirs));
    expect(place).toEqual({ mine: [], theirs: ["Two, theirs"] });
    expect(update(mine, theirs, "mine")).toBe(mine);
  });

  it("asks when both added something in the same place", () => {
    expect(update(`${START}Mine\n`, `${START}Theirs\n`, "both")).toBe(`${START}Mine\nTheirs\n`);
  });

  it("keeps the last line as it is, with or without a line end", () => {
    const mine = START.replace("One", "Mine");
    expect(update(mine, START.trimEnd())).toBe(mine.trimEnd());
  });

  it("leaves everything to the person when the start is not known", () => {
    const parts = compareVersions("", "Mine\nSame\n", "Theirs\nSame\n");
    expect(placesIn(parts)).toHaveLength(1);
    expect(combine(parts, ["theirs"])).toBe("Theirs\nSame\n");
  });
});
