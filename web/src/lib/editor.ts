/**
 * The text editor. Loaded only when someone edits, because it is large.
 *
 * It lives in a shadow root. There, CodeMirror adds its styles in a way the
 * content security policy allows. In the page itself they would be blocked.
 */
import { markdown } from "@codemirror/lang-markdown";
import {
  closeSearchPanel,
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
  searchPanelOpen,
} from "@codemirror/search";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { minimalSetup } from "codemirror";

/** The find panel's own words, in plain language. */
const words = EditorState.phrases.of({
  next: "Next",
  previous: "Previous",
  all: "Select all",
  "match case": "Match capitals",
  "by word": "Whole words",
  replace: "Replace",
  "replace all": "Replace all",
});

const look = EditorView.theme({
  "&": { fontSize: "1rem", backgroundColor: "#ffffff", color: "#0f172a" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "ui-monospace, Menlo, Consolas, monospace", lineHeight: "1.6" },
  ".cm-content": { padding: "0.75rem 0", minHeight: "50vh" },
  // Find and replace, sized for a finger.
  ".cm-panels": { backgroundColor: "#f1f5f9", color: "#0f172a", position: "sticky", top: "var(--covered)" },
  ".cm-panel.cm-search": { padding: "0.5rem 2.75rem 0.5rem 0.5rem", fontSize: "1rem" },
  ".cm-panel.cm-search .cm-textfield": {
    fontSize: "1rem",
    minHeight: "44px",
    boxSizing: "border-box",
    border: "1px solid #64748b",
    borderRadius: "8px",
    padding: "0 0.5rem",
    maxWidth: "100%",
  },
  ".cm-panel.cm-search .cm-button": {
    fontSize: "1rem",
    minHeight: "44px",
    padding: "0 0.75rem",
    border: "0",
    borderRadius: "8px",
    background: "#e2e8f0",
  },
  ".cm-panel.cm-search label": {
    fontSize: "1rem",
    display: "inline-flex",
    alignItems: "center",
    minHeight: "44px",
  },
  // Searching by pattern is for programmers.
  ".cm-panel.cm-search label:has([name=re])": { display: "none" },
  ".cm-panel.cm-search [name=close]": {
    fontSize: "1.5rem",
    width: "44px",
    height: "44px",
    top: "0.5rem",
    right: "0",
    cursor: "pointer",
  },
});

export interface Editor {
  readonly text: string;
  focus(): void;
  setReadOnly(readOnly: boolean): void;
  toggleFind(): void;
  destroy(): void;
}

export function createEditor(
  parent: HTMLElement,
  text: string,
  label: string,
  onchange: () => void,
  /** Height of what stays at the top of the page, over the text. */
  covered: () => number,
): Editor {
  const root = parent.shadowRoot ?? parent.attachShadow({ mode: "open" });
  const readOnly = new Compartment();
  const view = new EditorView({
    parent: root,
    root,
    state: EditorState.create({
      doc: text,
      extensions: [
        minimalSetup,
        // A file with more than one kind of line end keeps them as they are.
        text.includes("\r") ? EditorState.lineSeparator.of("\n") : [],
        markdown(),
        EditorView.lineWrapping,
        search({ top: true }),
        highlightSelectionMatches(),
        keymap.of(searchKeymap),
        look,
        words,
        // Keeps a match that was found clear of the buttons and the find panel.
        EditorView.scrollMargins.of(({ dom }) => ({
          top: covered() + (dom.querySelector(".cm-panels-top")?.clientHeight ?? 0),
          bottom: 40,
        })),
        readOnly.of([]),
        EditorView.contentAttributes.of({
          "aria-label": label,
          spellcheck: "true",
          autocorrect: "on",
          autocapitalize: "sentences",
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onchange();
        }),
      ],
    }),
  });
  return {
    get text() {
      return view.state.sliceDoc();
    },
    focus: () => view.focus(),
    setReadOnly: (value) =>
      view.dispatch({
        effects: readOnly.reconfigure(
          value ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : [],
        ),
      }),
    toggleFind: () => void (searchPanelOpen(view.state) ? closeSearchPanel : openSearchPanel)(view),
    destroy: () => view.destroy(),
  };
}
