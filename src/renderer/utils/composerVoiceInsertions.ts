interface Insertion {
  node: Text | HTMLBRElement;
  original: string;
}

/** Voice appends never focus the editor. Undo removes only unchanged nodes owned by that capture. */
export class ComposerVoiceInsertions {
  private id?: string;
  private nodes: Insertion[] = [];
  append(root: HTMLElement, id: string, text: string): void {
    const body = text.trim();
    if (!body) return;
    if (id !== this.id) {
      this.id = id;
      this.nodes = [];
    }
    const hasVoice = this.nodes.some(({ node }) => root.contains(node));
    const prefix = hasVoice ? " " : root.textContent?.trim() ? "\n\n" : "";
    const fragment = document.createDocumentFragment();
    (prefix + body).split("\n").forEach((part, index) => {
      if (index) {
        const node = document.createElement("br");
        this.nodes.push({ node, original: "" });
        fragment.append(node);
      }
      if (part) {
        const node = document.createTextNode(part);
        this.nodes.push({ node, original: part });
        fragment.append(node);
      }
    });
    root.append(fragment);
  }
  undo(root: HTMLElement, id: string): void {
    if (id !== this.id) return;
    const intact = this.nodes.every(
      ({ node, original }) => root.contains(node) && node.textContent === original,
    );
    for (const { node, original } of this.nodes) {
      if (!root.contains(node) || node.textContent !== original) continue;
      // Keep separating whitespace around anything the user may have edited.
      if (node.nodeType !== Node.TEXT_NODE && !intact) continue;
      node.remove();
    }
    this.id = undefined;
    this.nodes = [];
  }
}
