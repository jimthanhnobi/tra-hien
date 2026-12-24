"use client";

import { useEffect, useRef, useState } from "react";
import { EditorContent, Extension, Node, useEditor, useEditorState, type Editor, type JSONContent } from "@tiptap/react";
import type { Node as DocumentNode } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { Bold, Heading2, Heading3, Italic, List, ListOrdered, Table2 } from "lucide-react";
import { cn } from "../../lib/cn";
import { Alert, Badge } from "../ui/index";

const richImage = Image.extend({
  parseHTML() { return [{ tag: 'img[src^="https://"]' }]; }
}).configure({ HTMLAttributes: { referrerpolicy: "no-referrer" } });

const figure = Node.create({
  name: "figure", group: "block", content: "(block | caption)*",
  parseHTML: () => [{ tag: "figure" }], renderHTML: () => ["figure", 0]
});
const caption = Node.create({
  name: "figcaption", group: "caption", content: "inline*",
  parseHTML: () => [{ tag: "figcaption", getAttrs: element => hasBlocks(element) ? false : null }],
  renderHTML: () => ["figcaption", 0]
});
const blockTags = "p,h2,h3,h4,ul,ol,blockquote,table,figure";
const hasBlocks = (element: HTMLElement) => Array.from(element.children).some(child => child.matches(blockTags));
const blockCaption = Node.create({
  name: "figcaptionBlock", group: "caption", content: "block+",
  parseHTML: () => [{ tag: "figcaption", getAttrs: element => hasBlocks(element) ? null : false }],
  renderHTML: () => ["figcaption", 0]
});
const inlineCell = Extension.create({
  name: "productInlineCell",
  addGlobalAttributes() {
    return [{ types: ["tableCell", "tableHeader"], attributes: {
      inlineCell: {
        default: false,
        parseHTML: (element: HTMLElement) => element.hasChildNodes() && !hasBlocks(element),
        renderHTML: attributes => attributes.inlineCell ? { "data-product-inline-cell": "" } : {}
      }
    } }];
  }
});

const productCard = Node.create({
  name: "productCard",
  group: "block",
  atom: true,
  addAttributes: () => ({ productId: { default: null } }),
  renderHTML: ({ node }) => ["div", { "aria-label": "Thẻ sản phẩm" }, "Thẻ sản phẩm · " + node.attrs.productId]
});

const extensions = [
  StarterKit.configure({ code: false, codeBlock: false, horizontalRule: false, strike: false, underline: false,
    trailingNode: false, heading: { levels: [2, 3, 4] }, link: { openOnClick: false, autolink: false,
      HTMLAttributes: { target: null, rel: null, class: null } } }),
  TableKit, richImage, figure, caption, blockCaption, inlineCell
];

// Project only the generated presentation attributes removed by the server.
// Keep the persisted side independent of ProseMirror and its normalization.
function htmlStructure(html: string, fromEditor = false) {
  const body = new DOMParser().parseFromString(html, "text/html").body;
  if (fromEditor) {
    for (const colgroup of body.querySelectorAll("table > colgroup")) colgroup.remove();
    for (const table of body.querySelectorAll("table[style]")) table.removeAttribute("style");
    for (const image of body.querySelectorAll('img[referrerpolicy="no-referrer"]')) image.removeAttribute("referrerpolicy");
    for (const link of body.querySelectorAll("a[href]")) {
      if (/^https?:\/\//i.test(link.getAttribute("href") ?? "")) link.setAttribute("rel", "noopener nofollow");
    }
  }
  function structure(node: globalThis.Node): unknown {
    if (!(node instanceof Element)) return [node.nodeType, node.nodeValue];
    const attrs = new Map(Array.from(node.attributes, ({ name, value }) => [name, value]));
    if (node.matches("th,td")) {
      if (!attrs.has("colspan")) attrs.set("colspan", "1");
      if (!attrs.has("rowspan")) attrs.set("rowspan", "1");
    }
    return [node.localName, [...attrs].sort(), Array.from(node.childNodes, structure)];
  }
  return JSON.stringify(Array.from(body.childNodes, structure));
}

function htmlForSave(editor: Editor) {
  const html = editor.getHTML();
  if (!html.includes("data-product-inline-cell")) return html;
  const { body } = new DOMParser().parseFromString(html, "text/html");
  for (const cell of body.querySelectorAll("td[data-product-inline-cell],th[data-product-inline-cell]")) {
    cell.removeAttribute("data-product-inline-cell");
    const paragraph = cell.firstChild;
    // ProseMirror wraps inline-only cells. Unwrap while the cell remains a single paragraph.
    if (cell.childNodes.length === 1 && paragraph instanceof Element && paragraph.matches("p")) {
      paragraph.replaceWith(...paragraph.childNodes);
    }
  }
  return body.innerHTML;
}

const jsonNodeAttributes = new Set(["level", "src", "alt", "width", "height", "colspan", "rowspan", "colwidth", "start", "productId"]);
const jsonLinkAttributes = new Set(["href", "rel", "target"]);
const blockNodes = new Set(["paragraph", "heading", "bulletList", "orderedList", "blockquote", "table", "figure", "image"]);

function editorJson(node: JSONContent): JSONContent {
  const type = node.type === "figcaption" && node.content?.some(child => blockNodes.has(child.type ?? "")) ? "figcaptionBlock" : node.type;
  return { ...node, type, content: node.content?.map(editorJson) };
}

function wireJson(node: JSONContent): JSONContent {
  function attributes(values: JSONContent["attrs"], allowed: Set<string>) {
    const attrs = Object.fromEntries(Object.entries(values ?? {}).filter(([key, value]) => allowed.has(key) && value != null).sort(([a], [b]) => a.localeCompare(b)));
    return Object.keys(attrs).length ? { attrs } : {};
  }
  return { type: node.type === "figcaptionBlock" ? "figcaption" : node.type,
    ...attributes(node.attrs, jsonNodeAttributes),
    ...(node.text !== undefined && { text: node.text }),
    ...(node.marks?.length && { marks: node.marks.map(mark => ({ type: mark.type, ...attributes(mark.attrs, jsonLinkAttributes) })) }),
    ...(node.content?.length && { content: node.content.map(wireJson) }) };
}

function sameWireSource(original: JSONContent, roundTrip: JSONContent): boolean {
  if (original.type !== roundTrip.type || original.text !== roundTrip.text) return false;
  const before = original.attrs ?? {};
  const after = roundTrip.attrs ?? {};
  const isCell = original.type === "tableCell" || original.type === "tableHeader";
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
    // Tiptap emits these defaults for omitted attributes. Explicit values
    // remain authoritative, including spans greater than one.
    const defaultOne = (isCell && (key === "rowspan" || key === "colspan")) ||
      (original.type === "orderedList" && key === "start");
    if (!Object.hasOwn(before, key) && defaultOne && after[key] === 1) continue;
    return false;
  }
  const sameList = (first: JSONContent[] = [], second: JSONContent[] = []) =>
    first.length === second.length && first.every((node, index) => sameWireSource(node, second[index]));
  return sameList(original.content, roundTrip.content) && sameList(original.marks, roundTrip.marks);
}

type RichChange = { html: string | null } | { json: JSONContent };
function loadDocument(editor: Editor, content: string | DocumentNode) {
  editor.commands.setContent(content, { emitUpdate: false });
  // setContent dispatches synchronously. The resulting document includes
  // every appended normalization transaction. Keep that document and reset
  // the history so undo cannot cross between authoritative sources.
  const { doc, plugins } = editor.state;
  editor.view.updateState(EditorState.create({ doc, plugins }));
  return editor.state.doc;
}

function installSource(editor: Editor, html: string | null | undefined, json: string | null | undefined) {
  if (json != null) {
    try {
      const source: JSONContent = JSON.parse(json);
      const doc = editor.schema.nodeFromJSON(editorJson(structuredClone(source)));
      doc.check();
      const settled = loadDocument(editor, doc);
      if (sameWireSource(source, wireJson(settled.toJSON()))) return true;
    } catch { /* The saved HTML remains available as a read-only preview. */ }
    loadDocument(editor, html ?? "");
    return false;
  }
  loadDocument(editor, html ?? "");
  return !html || htmlStructure(html) === htmlStructure(htmlForSave(editor), true);
}

export function ProductRichText({
  id,
  label,
  initialHtml,
  initialJson,
  onChange,
  disabled,
  productCards = false,
  contentTools,
  showWordCount = false,
  minWords = 150,
  error
}: {
  id: string;
  label: string;
  initialHtml?: string | null;
  initialJson?: string | null;
  onChange?: (value: RichChange | undefined) => void;
  disabled?: boolean;
  productCards?: boolean;
  contentTools?: (editor: Editor) => React.ReactNode;
  showWordCount?: boolean;
  minWords?: number;
  error?: string;
}) {
  const [verified, setVerified] = useState<{ editor: Editor; html: typeof initialHtml; json: typeof initialJson; editing: boolean; supported: boolean }>();
  const baseline = useRef<DocumentNode | null>(null);
  const editing = !!onChange;
  const currentVerification = verified?.html === initialHtml && verified?.json === initialJson && verified?.editing === editing ? verified : undefined;
  const editor = useEditor({ extensions: productCards ? [...extensions, productCard] : extensions, immediatelyRender: false, editable: false,
    editorProps: {
      attributes: {
        id,
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": label,
        class: "product-rich-content m-0 min-h-[168px] max-h-[440px] overflow-y-auto rounded-none border-0 bg-transparent px-3.5 py-3 text-[13.5px] leading-relaxed text-[var(--fg)] focus:outline-none"
      }
    },
    onUpdate: ({ editor }) => {
      if (disabled || !editing || currentVerification?.editor !== editor || !currentVerification.supported || !baseline.current) return;
      if (baseline.current.eq(editor.state.doc)) onChange?.(undefined);
      else if (initialJson != null) onChange?.({ json: wireJson(editor.getJSON()) });
      else onChange?.({ html: editor.isEmpty ? null : htmlForSave(editor) });
    } });
  const supported = currentVerification?.editor === editor && !!currentVerification?.supported;
  const editable = editing && supported && !disabled;
  const marks = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const text = showWordCount ? current?.getText().trim() ?? "" : "";
      return {
        bold: current?.isActive("bold"),
        italic: current?.isActive("italic"),
        heading: current?.isActive("heading", { level: 2 }),
        subheading: current?.isActive("heading", { level: 3 }),
        list: current?.isActive("bulletList"),
        ordered: current?.isActive("orderedList"),
        wordCount: text ? text.split(/\s+/).filter(Boolean).length : 0
      };
    }
  });
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(editable, false);
    editor.view.dom.setAttribute("aria-readonly", String(!editable));
  }, [editor, editable]);
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(false, false);
    baseline.current = null;
    const supported = installSource(editor, initialHtml, initialJson);
    if (supported) baseline.current = editor.state.doc;
    // Compatibility is determined by parsing with the live browser editor.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setVerified({ editor, html: initialHtml, json: initialJson, editing, supported });
  }, [editor, initialHtml, initialJson, editing]);

  const words = marks?.wordCount ?? 0;

  if (!editor) {
    return (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-medium leading-5 text-[var(--fg)]">{label}</span>
        </div>
        <p
          role="status"
          className="rounded-[10px] border border-[var(--border)] bg-[var(--canvas)] px-3.5 py-6 text-xs text-[var(--muted)]"
        >
          Đang mở trình soạn thảo…
        </p>
      </div>
    );
  }

  const toolbarBtnClass = (active?: boolean) =>
    cn(
      "inline-flex h-7 items-center gap-1 rounded-[var(--radius-sm)] border px-2 text-xs font-medium transition-colors disabled:pointer-events-none disabled:opacity-50",
      active
        ? "border-[var(--primary-border)] bg-[var(--primary-soft)] text-[var(--primary-ink)]"
        : "border-transparent bg-transparent text-[var(--fg-2)] hover:border-[var(--border)] hover:bg-[var(--bg)] hover:text-[var(--fg)]"
    );

  return (
    <section className="space-y-1.5" aria-label={label}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="text-[13px] font-medium leading-5 text-[var(--fg)]">
          {label}
        </label>
        {showWordCount && (
          <Badge tone={words >= minWords ? "ok" : "warn"} className="tabular-nums">
            {words >= minWords
              ? `${words} từ · đạt ngưỡng ${minWords}`
              : `${words}/${minWords} từ · dễ noindex mỏng`}
          </Badge>
        )}
      </div>

      {editing && currentVerification?.editor === editor && !supported && (
        <Alert tone="warn" role="status">
          Nội dung này có cấu trúc mà trình soạn thảo chưa thể lưu nguyên vẹn. Bạn vẫn có thể sửa và lưu các thông tin khác.
        </Alert>
      )}

      <div
        className={cn(
          "overflow-hidden rounded-[10px] border transition-colors",
          error
            ? "border-[var(--bad)] focus-within:border-[var(--bad)] focus-within:ring-2 focus-within:ring-[var(--bad-bg)]"
            : "border-[var(--border)] focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--primary-soft)]",
          editable ? "bg-[var(--bg)]" : "bg-[var(--canvas)]"
        )}
      >
        {editing && supported && (
          <div
            className="flex flex-wrap items-center gap-1 border-b border-[var(--border-soft)] bg-[var(--canvas)] px-2 py-1.5"
            role="group"
            onMouseDown={(event) => {
              if (event.target instanceof Element && event.target.closest("button")) {
                event.preventDefault();
              }
            }}
            aria-label={`Định dạng ${label.toLowerCase()}`}
          >
            <button
              type="button"
              disabled={disabled}
              className={toolbarBtnClass(marks?.bold)}
              aria-pressed={marks?.bold}
              aria-label="Đậm"
              title="Đậm"
              onClick={() => editor.chain().toggleBold().run()}
            >
              <Bold size={13} aria-hidden="true" />
              <span className="hidden sm:inline">Đậm</span>
            </button>
            <button
              type="button"
              disabled={disabled}
              className={toolbarBtnClass(marks?.italic)}
              aria-pressed={marks?.italic}
              aria-label="Nghiêng"
              title="Nghiêng"
              onClick={() => editor.chain().toggleItalic().run()}
            >
              <Italic size={13} aria-hidden="true" />
              <span className="hidden sm:inline">Nghiêng</span>
            </button>
            <button
              type="button"
              disabled={disabled}
              className={toolbarBtnClass(marks?.heading)}
              aria-pressed={marks?.heading}
              aria-label="Tiêu đề"
              title="Tiêu đề H2"
              onClick={() => editor.chain().toggleHeading({ level: 2 }).run()}
            >
              <Heading2 size={13} aria-hidden="true" />
              <span className="hidden sm:inline">Tiêu đề</span>
            </button>
            <button
              type="button"
              disabled={disabled}
              className={toolbarBtnClass(marks?.subheading)}
              aria-pressed={marks?.subheading}
              aria-label="Mục nhỏ"
              title="Tiêu đề nhỏ H3"
              onClick={() => editor.chain().toggleHeading({ level: 3 }).run()}
            >
              <Heading3 size={13} aria-hidden="true" />
              <span className="hidden sm:inline">Mục nhỏ</span>
            </button>
            <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[var(--border)]" />
            <button
              type="button"
              disabled={disabled}
              className={toolbarBtnClass(marks?.list)}
              aria-pressed={marks?.list}
              aria-label="Danh sách dấu đầu dòng"
              title="Danh sách dấu đầu dòng"
              onClick={() => editor.chain().toggleBulletList().run()}
            >
              <List size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={disabled}
              className={toolbarBtnClass(marks?.ordered)}
              aria-pressed={marks?.ordered}
              aria-label="Danh sách đánh số"
              title="Danh sách đánh số"
              onClick={() => editor.chain().toggleOrderedList().run()}
            >
              <ListOrdered size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={disabled}
              className={toolbarBtnClass(false)}
              aria-label="Thêm bảng"
              title="Thêm bảng 2×2"
              onClick={() => editor.chain().insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run()}
            >
              <Table2 size={13} aria-hidden="true" />
              <span className="hidden sm:inline">Bảng</span>
            </button>
          </div>
        )}

        {editable && contentTools && (
          <div className="border-b border-[var(--border-soft)] bg-[var(--canvas)]/60 px-2.5 py-1.5">
            {contentTools(editor)}
          </div>
        )}

        <EditorContent editor={editor} />
      </div>

      {error && (
        <p id={`${id}-error`} role="alert" className="text-[12px] font-medium leading-relaxed text-[var(--bad-fg)]">
          {error}
        </p>
      )}
    </section>
  );
}
