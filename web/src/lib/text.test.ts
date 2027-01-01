import { describe, expect, it } from "vitest";
import { decodeText, encodeText, versionOf } from "./text";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("a document's text", () => {
  it.each([
    ["ordinary lines", "One\nTwo\n"],
    ["no last line end", "One\nTwo"],
    ["Windows lines", "One\r\nTwo\r\n"],
    ["a mix of line ends", "One\r\nTwo\nThree\rFour\r\r\n"],
    ["an invisible mark at the start", "\uFEFFOne\r\nTwo"],
    ["two marks", "\uFEFF\uFEFFx"],
    ["nothing", ""],
    ["other alphabets and emoji", "Café 日本語 \u{1F600}\n"],
  ])("comes back exactly the same with %s", (_, text) => {
    expect(encodeText(decodeText(bytes(text))!)).toBe(text);
  });

  it("gives new lines the same line end as the rest of the file", () => {
    const content = decodeText(bytes("One\r\nTwo\r\n"))!;
    expect(encodeText({ ...content, text: `${content.text}Three\n` })).toBe(
      "One\r\nTwo\r\nThree\r\n",
    );
  });

  it("is refused when it is not UTF-8", () => {
    expect(decodeText(new Uint8Array([0x43, 0x61, 0x66, 0xe9]))).toBeNull();
  });

  it("has the version git gives it", async () => {
    // git hash-object
    expect(await versionOf(bytes(""))).toBe("e69de29bb2d1d6434b8b29ae775ad8c2e48c5391");
    expect(await versionOf(bytes("hello\n"))).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
  });
});
