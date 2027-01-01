import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App.svelte";
import * as api from "./lib/api";
import { type Draft, Drafts } from "./lib/drafts";
import { versionOf } from "./lib/text";

vi.mock("./lib/api", async (original) => ({
  ...(await original<typeof api>()),
  getSession: vi.fn(),
  getRepositories: vi.fn(),
  getTree: vi.fn(),
  getDocument: vi.fn(),
  canPublish: vi.fn(),
  publish: vi.fn(),
}));

/** Stands in for the text editor, which needs a real browser. */
let typeText: (text: string) => void;
let shownText: () => string;
vi.mock("./lib/editor", () => ({
  createEditor: (_: HTMLElement, text: string, _label: string, onchange: () => void) => {
    let now = text;
    typeText = (next) => {
      now = next;
      onchange();
      flushSync();
    };
    shownText = () => now;
    return {
      get text() {
        return now;
      },
      focus: () => undefined,
      toggleFind: () => undefined,
      destroy: () => undefined,
    };
  },
}));

const REPOSITORY = "team/handbook";
const HOME = `#/${REPOSITORY}`;
const A = `${HOME}/a.md`;
const B = `${HOME}/b.md`;
const SAVED = "Saved. Everyone";
const ASKS = "Do you want to save your changes?";
const KEEPS = "Your changes are not saved";
const NAMING_ASKS = "Leave and lose your text?";
const REMINDS = "You have changes that are not saved";

const bytes = (text: string) => new TextEncoder().encode(text);
const version = (text: string) => versionOf(bytes(text));
const drafts = () => new Drafts("writer");
const kept = (path: string) => drafts().get(REPOSITORY, path);

let documents: Record<string, string>;
let app: ReturnType<typeof mount> | undefined;

const page = () => document.body.textContent?.replace(/\s+/g, " ") ?? "";
const shows = (text: string) => vi.waitFor(() => expect(page()).toContain(text));
const button = (name: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const dialogButton = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("dialog button")].find(
    (b) => b.textContent?.trim() === name,
  );
async function tap(name: string) {
  await vi.waitFor(() => expect(button(name)?.disabled, `"${name}" can be tapped`).toBe(false));
  button(name)?.click();
  flushSync();
}
const editing = (path: string) =>
  vi.waitFor(() =>
    expect(document.querySelector("section")?.getAttribute("aria-label")).toBe(`Editing ${path}`),
  );
const marked = () =>
  [...document.querySelectorAll("nav a")]
    .filter((a) => a.textContent?.includes("Not saved"))
    .map((a) => a.querySelector("span")?.textContent);
async function goTo(hash: string) {
  const moved = new Promise((done) => addEventListener("hashchange", done, { once: true }));
  location.hash = hash;
  await moved;
  flushSync();
}
async function open(hash: string) {
  history.replaceState(null, "", hash);
  app = mount(App, { target: document.body });
  await shows("Find a document");
}
async function edit(path: string) {
  await tap("Edit");
  await editing(path);
}
/** Holds the answer to the next publish until the test gives it. */
function holdPublish() {
  let answer!: (error?: Error) => void;
  vi.mocked(api.publish).mockImplementationOnce(
    (_repository, path, text) =>
      new Promise((resolve, reject) => {
        answer = (error) => {
          if (error) return reject(error);
          documents[path] = text;
          void version(text).then((v) => resolve({ version: v } as never));
        };
      }),
  );
  return (error?: Error) => answer(error);
}
const sent = (times: number) =>
  vi.waitFor(() => expect(api.publish).toHaveBeenCalledTimes(times));
function breakStorage() {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
}
const stopsAsking = () => vi.waitFor(() => expect(page()).not.toContain(ASKS));
function keep(draft: Partial<Draft>) {
  drafts().save({
    repository: REPOSITORY, path: "a.md", base: null, text: "", lineEnd: "\n", mark: false,
    savedAt: 1, editor: "earlier", ...draft,
  });
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal("scrollTo", () => undefined);
  // Missing from jsdom.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = () => undefined;
      unobserve = () => undefined;
      disconnect = () => undefined;
    },
  );
  Element.prototype.scrollIntoView = () => undefined;
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
    // Browsers send this a moment later.
    setTimeout(() => this.dispatchEvent(new Event("close")));
  };
  documents = { "a.md": "A first\n", "b.md": "B first\n" };
  const repository = { owner: "team", name: "handbook", access: "write" as const };
  vi.mocked(api.getSession).mockResolvedValue({ login: "writer", name: "A Writer" });
  vi.mocked(api.getRepositories).mockResolvedValue({
    repositories: [repository], checking: false, incomplete: false,
  } as never);
  vi.mocked(api.getTree).mockImplementation(() =>
    Promise.resolve({ repository, documents: Object.keys(documents), folders: [], complete: true }),
  );
  vi.mocked(api.getDocument).mockImplementation((_, path) =>
    Promise.resolve(bytes(documents[path] ?? "")),
  );
  vi.mocked(api.canPublish).mockResolvedValue(true);
  vi.mocked(api.publish).mockReset().mockImplementation(async (_, path, text) => {
    documents[path] = text;
    return { version: await version(text) } as never;
  });
});

afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  document.body.replaceChildren();
});

describe("leaving a document while it is being published", () => {
  async function publishAndLeave(hash: string) {
    await open(A);
    await edit("a.md");
    typeText("A second\n");
    const answer = holdPublish();
    await tap("Save");
    await sent(1);
    await goTo(hash);
    return answer;
  }

  it("removes its unpublished text and its mark", async () => {
    const answer = await publishAndLeave(B);
    expect(marked()).toEqual(["a.md"]);
    answer();
    await vi.waitFor(() => expect(marked()).toEqual([]));
    expect(kept("a.md")).toBeNull();
    expect(page()).toContain("B first");
    expect(page()).not.toContain(SAVED);
  });

  it("leaves another document that is being edited alone", async () => {
    const answer = await publishAndLeave(B);
    await edit("b.md");
    typeText("B second\n");
    answer();
    await vi.waitFor(() => expect(kept("a.md")).toBeNull());
    await editing("b.md");
    expect(shownText()).toBe("B second\n");
    expect(page()).not.toContain(SAVED);
    await tap("Save");
    await shows(SAVED);
    expect(api.publish).toHaveBeenLastCalledWith(
      REPOSITORY, "b.md", "B second\n", await version("B first\n"),
    );
  });

  it("keeps what was typed after opening it again, and continues from what was published", async () => {
    const answer = await publishAndLeave(B);
    await goTo(A);
    await tap("Continue editing");
    await editing("a.md");
    typeText("A third\n");
    answer();
    const published = await version("A second\n");
    await vi.waitFor(() => expect(kept("a.md")).toMatchObject({ text: "A third\n", base: published }));
    await editing("a.md");
    expect(shownText()).toBe("A third\n");
    await tap("Save");
    await shows(SAVED);
    expect(api.publish).toHaveBeenLastCalledWith(REPOSITORY, "a.md", "A third\n", published);
  });

  it("does the same when it was opened again, changed, and the tab was closed", async () => {
    const answer = await publishAndLeave(B);
    await goTo(A);
    await tap("Continue editing");
    await editing("a.md");
    const sentBefore = kept("a.md")!;
    await goTo(B);
    await tap("Don't save");
    // What another tab kept, after it opened the same text.
    keep({ ...sentBefore, text: "A third\n", editor: "other tab" });
    answer();
    const published = await version("A second\n");
    await vi.waitFor(() => expect(kept("a.md")).toMatchObject({ text: "A third\n", base: published }));
    expect(marked()).toEqual(["a.md"]);
  });

  it("does not change the start of text that another tab wrote", async () => {
    const answer = await publishAndLeave(B);
    const base = await version("A first\n");
    keep({ text: "Other tab\n", base, editor: "other tab" });
    answer();
    // The tree shows what is kept, so wait for the publish to be dealt with.
    await new Promise((done) => setTimeout(done, 50));
    expect(kept("a.md")).toMatchObject({ text: "Other tab\n", base });
  });

  it("shows the published text to a person who came back to read it", async () => {
    const answer = await publishAndLeave(B);
    await goTo(A);
    await shows("A first");
    answer();
    await shows(SAVED);
    await shows("A second");
  });

  it("does not remind the person while it is under way, and does if it fails", async () => {
    const answer = await publishAndLeave("#/");
    await shows("Your repositories");
    expect(page()).not.toContain(REMINDS);
    answer(new api.Problem("GitHub is not responding.", "github_unavailable"));
    await shows(REMINDS);
  });

  it("adds a new document to the tree", async () => {
    await open(HOME);
    await tap("New document");
    const title = await vi.waitFor(() => {
      const input = document.querySelector<HTMLInputElement>("form input");
      expect(input).not.toBeNull();
      return input!;
    });
    title.value = "Goals";
    title.dispatchEvent(new Event("input", { bubbles: true }));
    await tap("Start writing");
    await editing("goals.md");
    const answer = holdPublish();
    await tap("Save");
    await sent(1);
    await goTo(B);
    answer();
    await vi.waitFor(() => expect(marked()).toEqual([]));
    expect(document.querySelector("nav")?.textContent).toContain("goals.md");
  });

  it("keeps the text and the mark when the publish fails", async () => {
    const answer = await publishAndLeave(B);
    await edit("b.md");
    answer(new api.Problem("You are signed out. Sign in to continue.", "signed_out"));
    await new Promise((done) => setTimeout(done, 50));
    await editing("b.md");
    expect(kept("a.md")?.text).toBe("A second\n");
    expect(marked()).toEqual(["a.md"]);
  });
});

describe("saving", () => {
  const press = (keys: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", { key: "s", cancelable: true, ...keys });
    window.dispatchEvent(event);
    flushSync();
    return event.defaultPrevented;
  };

  it.each([{ ctrlKey: true }, { metaKey: true }])("works with the keys %o", async (keys) => {
    await open(A);
    await edit("a.md");
    expect(press(keys)).toBe(true);
    expect(api.publish).not.toHaveBeenCalled();
    typeText("A second\n");
    expect(press(keys)).toBe(true);
    await shows(SAVED);
    expect(documents["a.md"]).toBe("A second\n");
    expect(press({ ...keys, shiftKey: true })).toBe(false);
  });

  it("leaves the document open, and the next save continues from it", async () => {
    await open(A);
    await edit("a.md");
    typeText("A second\n");
    await tap("Save");
    await shows(SAVED);
    await editing("a.md");
    expect(kept("a.md")).toBeNull();
    expect(marked()).toEqual([]);
    expect(button("Save")?.disabled).toBe(true);
    typeText("A third\n");
    expect(page()).not.toContain(SAVED);
    await tap("Save");
    await shows(SAVED);
    expect(api.publish).toHaveBeenLastCalledWith(
      REPOSITORY, "a.md", "A third\n", await version("A second\n"),
    );
    await tap("Close");
    await shows("A third");
    expect(document.querySelector("section")).toBeNull();
  });

  it("keeps what is typed meanwhile, and saves it when asked again", async () => {
    await open(A);
    await edit("a.md");
    typeText("A second\n");
    const answer = holdPublish();
    await tap("Save");
    await sent(1);
    typeText("A third\n");
    press({ ctrlKey: true });
    expect(api.publish).toHaveBeenCalledTimes(1);
    answer();
    await shows(SAVED);
    expect(api.publish).toHaveBeenCalledTimes(2);
    expect(documents["a.md"]).toBe("A third\n");
    expect(shownText()).toBe("A third\n");
  });

  it("asks about text typed meanwhile, and saves it before leaving", async () => {
    await open(A);
    await edit("a.md");
    typeText("A second\n");
    const answer = holdPublish();
    await tap("Save");
    await sent(1);
    typeText("A third\n");
    await goTo(B);
    await shows(ASKS);
    answer();
    await vi.waitFor(() => expect(dialogButton("Save")?.disabled).toBe(false));
    dialogButton("Save")?.click();
    await shows("B first");
    expect(documents["a.md"]).toBe("A third\n");
    expect(api.publish).toHaveBeenLastCalledWith(
      REPOSITORY, "a.md", "A third\n", await version("A second\n"),
    );
    expect(kept("a.md")).toBeNull();
  });
});

describe("saving after the answer to an earlier save was lost", () => {
  const code = (c: string) => new api.Problem(`Refused: ${c}`, c as api.Problem["code"]);
  /** Answers as the service does, and loses the answer to the first save. */
  function loseFirstAnswer() {
    let lost = false;
    vi.mocked(api.publish).mockImplementation(async (_, path, text, base) => {
      const current = documents[path];
      const now = current === undefined ? null : await version(current);
      if (now !== (await version(text))) {
        if (now !== base) throw code(base === null ? "name_taken" : "document_changed");
        documents[path] = text;
      }
      if (!lost) {
        lost = true;
        throw new api.Problem("Cannot connect.", "no_connection");
      }
      return { version: await version(text) } as never;
    });
  }
  async function saveAndLoseAnswer() {
    await open(A);
    await edit("a.md");
    loseFirstAnswer();
    typeText("A second\n");
    await tap("Save");
    await shows("Cannot connect.");
    expect(documents["a.md"]).toBe("A second\n");
  }

  it("continues from it in an existing document", async () => {
    await saveAndLoseAnswer();
    typeText("A third\n");
    await tap("Save");
    await shows(SAVED);
    expect(documents).toEqual({ "a.md": "A third\n", "b.md": "B first\n" });
    expect(kept("a.md")).toBeNull();
  });

  it("continues from it in a new document", async () => {
    keep({ path: "new.md", text: "Draft\n" });
    await open(`${HOME}/new.md`);
    await tap("Continue editing");
    await editing("new.md");
    loseFirstAnswer();
    await tap("Save");
    await shows("Cannot connect.");
    typeText("Draft and more\n");
    await tap("Save");
    await shows(SAVED);
    expect(documents).toEqual({
      "a.md": "A first\n", "b.md": "B first\n", "new.md": "Draft and more\n",
    });
  });

  it("works after the tab was closed too", async () => {
    await saveAndLoseAnswer();
    typeText("A third\n");
    window.dispatchEvent(new Event("pagehide"));
    await unmount(app!);
    await open(A);
    await tap("Continue editing");
    await editing("a.md");
    await tap("Save");
    await shows(SAVED);
    expect(documents["a.md"]).toBe("A third\n");
  });

  it("does not overwrite someone else's change", async () => {
    await saveAndLoseAnswer();
    documents["a.md"] = "Theirs\n";
    typeText("A third\n");
    await tap("Save");
    await shows("Refused: document_changed");
    expect(documents["a.md"]).toBe("Theirs\n");
    expect(kept("a.md")?.text).toBe("A third\n");
  });

  it("does not overwrite a change made just after it looked", async () => {
    await saveAndLoseAnswer();
    vi.mocked(api.getDocument).mockImplementationOnce((_, path) => {
      const found = bytes(documents[path]!);
      documents[path] = "Theirs\n";
      return Promise.resolve(found);
    });
    typeText("A third\n");
    await tap("Save");
    await shows("Refused: document_changed");
    expect(documents["a.md"]).toBe("Theirs\n");
    // Once more, and not again and again.
    expect(api.publish).toHaveBeenCalledTimes(3);
  });

  it("does not mistake an older version that someone put back for a lost save", async () => {
    await saveAndLoseAnswer();
    await tap("Try again");
    await shows(SAVED);
    typeText("A third\n");
    await tap("Save");
    await shows(SAVED);
    documents["a.md"] = "A second\n";
    typeText("A fourth\n");
    await tap("Save");
    await shows("Refused: document_changed");
    expect(documents["a.md"]).toBe("A second\n");
  });

  it("shows the message when the document cannot be fetched", async () => {
    await saveAndLoseAnswer();
    vi.mocked(api.getDocument).mockRejectedValueOnce(code("document_not_found"));
    typeText("A third\n");
    await tap("Save");
    await shows("Refused: document_changed");
    await editing("a.md");
    expect(shownText()).toBe("A third\n");
  });

  /** Saves "A third", and holds the moment where the app looks at the document. */
  async function holdLook() {
    await saveAndLoseAnswer();
    let look!: () => void;
    vi.mocked(api.getDocument).mockImplementationOnce(
      (_, path) => new Promise((done) => (look = () => done(bytes(documents[path]!)))),
    );
    typeText("A third\n");
    await tap("Save");
    await vi.waitFor(() => expect(look).toBeDefined());
    return () => look();
  }

  it("keeps what is typed meanwhile", async () => {
    const look = await holdLook();
    typeText("A fourth\n");
    look();
    await vi.waitFor(() => expect(button("Save")?.disabled).toBe(false));
    expect(documents["a.md"]).toBe("A third\n");
    expect(shownText()).toBe("A fourth\n");
    await tap("Save");
    await shows(SAVED);
    expect(documents["a.md"]).toBe("A fourth\n");
  });

  it("finishes when the person has left", async () => {
    const look = await holdLook();
    await goTo(B);
    await shows("B first");
    look();
    await vi.waitFor(() => expect(kept("a.md")).toBeNull());
    expect(documents["a.md"]).toBe("A third\n");
    expect(marked()).toEqual([]);
  });
});

describe("putting the old text back during a save", () => {
  async function undoDuringSave() {
    await open(A);
    await edit("a.md");
    typeText("A second\n");
    const answer = holdPublish();
    await tap("Save");
    await sent(1);
    typeText("A first\n");
    return answer;
  }

  it("is asked about when the person leaves, and can be saved", async () => {
    const answer = await undoDuringSave();
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    await goTo(B);
    await shows(ASKS);
    expect(kept("a.md")?.text).toBe("A first\n");
    answer();
    await vi.waitFor(() => expect(dialogButton("Save")?.disabled).toBe(false));
    dialogButton("Save")?.click();
    await shows("B first");
    expect(documents["a.md"]).toBe("A first\n");
  });

  it("is a change once the save has worked", async () => {
    const answer = await undoDuringSave();
    answer();
    await vi.waitFor(() => expect(button("Save")?.disabled).toBe(false));
    expect(marked()).toEqual(["a.md"]);
    expect(kept("a.md")).toMatchObject({ text: "A first\n", base: await version("A second\n") });
  });

  it("is no change when the save failed", async () => {
    const answer = await undoDuringSave();
    answer(new api.Problem("GitHub is not responding.", "github_unavailable"));
    await shows("GitHub is not responding.");
    expect(button("Save")?.disabled).toBe(true);
    expect(button("Try again")?.disabled).toBe(true);
    expect(marked()).toEqual([]);
    expect(kept("a.md")).toBeNull();
    await goTo(B);
    await shows("B first");
    expect(page()).not.toContain(ASKS);
  });
});

describe("leaving changes that are not saved", () => {
  const down = () => new api.Problem("GitHub is not responding.", "github_unavailable");
  async function typeAndLeave(hash = B) {
    await open(A);
    await edit("a.md");
    typeText("A second\n");
    await goTo(hash);
    await shows(ASKS);
  }

  it("asks nothing when nothing changed", async () => {
    await open(A);
    await edit("a.md");
    await goTo(B);
    await shows("B first");
    expect(page()).not.toContain(ASKS);
  });

  it("saves them and goes on", async () => {
    await typeAndLeave();
    dialogButton("Save")?.click();
    await shows("B first");
    expect(location.hash).toBe(B);
    expect(documents["a.md"]).toBe("A second\n");
    expect(kept("a.md")).toBeNull();
    expect(page()).not.toContain(REMINDS);
  });

  it("deletes them when the person says not to save", async () => {
    await typeAndLeave();
    await tap("Don't save");
    await shows("B first");
    expect(api.publish).not.toHaveBeenCalled();
    expect(kept("a.md")).toBeNull();
    expect(page()).not.toContain(REMINDS);
  });

  it("stays when the person cancels", async () => {
    await typeAndLeave();
    await tap("Cancel");
    await vi.waitFor(() => expect(page()).not.toContain(ASKS));
    expect(location.hash).toBe(A);
    expect(shownText()).toBe("A second\n");
    expect(kept("a.md")?.text).toBe("A second\n");
  });

  it("stops asking when the browser goes back to the document", async () => {
    await typeAndLeave();
    history.back();
    await vi.waitFor(() => expect(page()).not.toContain(ASKS));
    expect(location.hash).toBe(A);
    await editing("a.md");
  });

  it("asks the same from the Close button", async () => {
    await open(A);
    await edit("a.md");
    typeText("A second\n");
    await tap("Close");
    await shows(ASKS);
    dialogButton("Save")?.click();
    await vi.waitFor(() => expect(document.querySelector("section[aria-label^=Editing]")).toBeNull());
    await shows("A second");
    expect(location.hash).toBe(A);
  });

  it("stays when saving fails, then can keep them for later and remind the person", async () => {
    await typeAndLeave();
    vi.mocked(api.publish).mockRejectedValueOnce(down());
    dialogButton("Save")?.click();
    await shows("GitHub is not responding.");
    expect(page()).not.toContain(ASKS);
    expect(location.hash).toBe(A);
    await editing("a.md");

    await goTo(B);
    await shows(KEEPS);
    expect(dialogButton("Save")).toBeUndefined();
    await tap("Keep for later");
    await shows("B first");
    expect(kept("a.md")?.text).toBe("A second\n");
    await shows(REMINDS);

    await tap("Continue editing");
    await editing("a.md");
    expect(location.hash).toBe(A);
    expect(shownText()).toBe("A second\n");
    expect(page()).not.toContain(REMINDS);
  });

  it("offers to keep them when the person is offline", async () => {
    await open(A);
    await edit("a.md");
    typeText("A second\n");
    window.dispatchEvent(new Event("offline"));
    await goTo(B);
    await shows("You are offline, so they cannot be saved now.");
    await tap("Keep for later");
    await shows(REMINDS);
  });

  it("goes back to the document's address when the sign-in has expired", async () => {
    await typeAndLeave();
    vi.mocked(api.publish).mockRejectedValueOnce(new api.Problem("You are signed out.", "signed_out"));
    dialogButton("Save")?.click();
    await shows("Sign in with GitHub");
    expect(location.hash).toBe(A);
    expect(kept("a.md")?.text).toBe("A second\n");
  });

  it("warns before the tab closes, only while there are changes", async () => {
    await open(A);
    await edit("a.md");
    const closes = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(closes()).toBe(true);
    typeText("A second\n");
    expect(closes()).toBe(false);
  });
});

describe("the message about changes that are not saved", () => {
  it("is there when the person comes back, and deletes them after asking", async () => {
    keep({ path: "a.md", base: "a".repeat(40), text: "Old\n" });
    await open(HOME);
    await shows(REMINDS);
    await tap("Delete changes");
    expect(kept("a.md")).not.toBeNull();
    document.querySelector<HTMLButtonElement>("dialog .danger")?.click();
    await vi.waitFor(() => expect(page()).not.toContain(REMINDS));
    expect(kept("a.md")).toBeNull();
  });

  it("opens the document from the list of repositories", async () => {
    keep({ path: "a.md", base: "a".repeat(40), text: "Old\n" });
    history.replaceState(null, "", "#/");
    app = mount(App, { target: document.body });
    await shows(REMINDS);
    await tap("Continue editing");
    await editing("a.md");
    expect(shownText()).toBe("Old\n");
  });

  it("goes back to the tree when a document that was never saved is deleted", async () => {
    keep({ path: "new.md", text: "Draft\n" });
    await open(`${HOME}/new.md`);
    await shows("not saved yet");
    await tap("Delete changes");
    document.querySelector<HTMLButtonElement>("dialog .danger")?.click();
    await vi.waitFor(() => expect(location.hash).toBe(HOME));
    expect(kept("new.md")).toBeNull();
  });
});

describe("the name of a new document", () => {
  it("cannot be one that unpublished text on this device uses", async () => {
    const old = { path: "goals.md", base: "a".repeat(40), text: "My goals\n" };
    keep(old);
    await open(HOME);
    await tap("New document");
    const title = await vi.waitFor(() => {
      const input = document.querySelector<HTMLInputElement>("form input");
      expect(input).not.toBeNull();
      return input!;
    });
    title.value = "Goals";
    title.dispatchEvent(new Event("input", { bubbles: true }));
    await tap("Start writing");
    await shows("A document with this name is already in this folder.");
    expect(kept("goals.md")).toMatchObject(old);
  });
});

describe("text that the browser cannot keep", () => {
  async function typeUnkept() {
    await open(A);
    await edit("a.md");
    breakStorage();
    typeText("Only here\n");
  }

  it.each([["another document", B], ["the tree", HOME], ["the repositories", "#/"]])(
    "is asked about before going to %s",
    async (_, hash) => {
      await typeUnkept();
      await goTo(hash);
      await shows(ASKS);
      await tap("Cancel");
      await stopsAsking();
      expect(location.hash).toBe(A);
      await editing("a.md");
      expect(shownText()).toBe("Only here\n");

      await goTo(hash);
      await tap("Don't save");
      expect(location.hash).toBe(hash);
      await vi.waitFor(() => expect(document.querySelector("section[aria-label^=Editing]")).toBeNull());
      expect(page()).not.toContain(ASKS);
    },
  );

  it("is asked about before the browser's Back button leaves it", async () => {
    await open(B);
    await goTo(A);
    await edit("a.md");
    breakStorage();
    typeText("Only here\n");
    history.back();
    await shows(ASKS);
    await tap("Cancel");
    await stopsAsking();
    expect(location.hash).toBe(A);
    expect(shownText()).toBe("Only here\n");
  });

  it("offers no later when saving failed, because there is no copy", async () => {
    await typeUnkept();
    vi.mocked(api.publish).mockRejectedValueOnce(new api.Problem("Down.", "github_unavailable"));
    await tap("Save");
    await shows("Down.");
    await goTo(B);
    await shows("This browser could not keep a copy of your text.");
    expect(button("Keep for later")).toBeUndefined();
  });

  const namingStopsAsking = () =>
    vi.waitFor(() => expect(page()).not.toContain(NAMING_ASKS));
  async function nameTaken() {
    keep({ path: "new.md", text: "Draft\n" });
    await open(`${HOME}/new.md`);
    await tap("Continue editing");
    await editing("new.md");
    breakStorage();
    typeText("Only here\n");
    vi.mocked(api.publish).mockRejectedValueOnce(new api.Problem("Taken.", "name_taken"));
    await tap("Save");
    await tap("Choose another name");
    await tap("Cancel");
    await shows(NAMING_ASKS);
  }

  it("is lost from the form for another name only after saying yes", async () => {
    await nameTaken();
    await tap("Leave");
    await namingStopsAsking();
    await vi.waitFor(() => expect(document.querySelector("form")).toBeNull());
  });

  it("is asked about before the form for another name closes", async () => {
    await nameTaken();
    expect(button("New document")?.disabled).toBe(true);
    document.querySelector<HTMLButtonElement>("dialog .secondary")?.click();
    await namingStopsAsking();
    expect(page()).toContain("Choose another name");

    await goTo(B);
    await shows(NAMING_ASKS);
    document.querySelector<HTMLButtonElement>("dialog .secondary")?.click();
    await namingStopsAsking();
    expect(location.hash).toBe(`${HOME}/new.md`);

    const name = document.querySelector<HTMLInputElement>("form input")!;
    name.value = "other.md";
    name.dispatchEvent(new Event("input", { bubbles: true }));
    await tap("Use this name");
    await editing("other.md");
    expect(shownText()).toBe("Only here\n");
    expect(page()).not.toContain(NAMING_ASKS);
  });
});
