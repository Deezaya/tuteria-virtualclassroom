/**
 * The dark bar above a selection: text size (− 24 +), lock or unlock,
 * duplicate, bring forward, send backward, delete, and for PDF pages
 * "Remove whole PDF". It is plain DOM so the engine can move it with the
 * selection on every redraw without re-rendering React.
 */
const svg = (body: string) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const ICONS = {
  minus: svg('<path d="M5 12h14"/>'),
  plus: svg('<path d="M5 12h14"/><path d="M12 5v14"/>'),
  lock: svg('<rect width="16" height="11" x="4" y="11" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/><path d="M12 15.5v2"/>'),
  unlock: svg('<rect width="16" height="11" x="4" y="11" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.8-1.2"/>'),
  duplicate: svg(
    '<rect width="13" height="13" x="8" y="8" rx="2"/><path d="M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2"/><path d="M14.5 12v5"/><path d="M12 14.5h5"/>',
  ),
  // Front square filled: the item comes forward.
  forward: svg(
    '<rect width="12" height="12" x="9" y="3" rx="2"/><rect width="12" height="12" x="3" y="9" rx="2" fill="currentColor"/>',
  ),
  // Back square filled: the item goes behind.
  backward: svg(
    '<rect width="12" height="12" x="9" y="3" rx="2" fill="currentColor"/><rect width="12" height="12" x="3" y="9" rx="2" style="fill: var(--tb-bar-bg)"/>',
  ),
  trash: svg(
    '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
  ),
  removePdf: svg(
    '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="m14.5 12.5-5 5"/><path d="m9.5 12.5 5 5"/>',
  ),
};

export type SelectionBarState = {
  /** Selection bounds on screen, or null to hide the bar. */
  area: { x: number; y: number; w: number; h: number } | null;
  /** Size of the first selected text, or null when no text is selected. */
  textSize: number | null;
  showLock: boolean;
  showUnlock: boolean;
  /** Duplicate, bring forward and send backward. */
  showArrange: boolean;
  showRemovePdf: boolean;
  containerWidth: number;
};

export type SelectionBarHandlers = {
  onTextSize(direction: 1 | -1): void;
  onLock(): void;
  onUnlock(): void;
  onDuplicate(): void;
  onForward(): void;
  onBackward(): void;
  onDelete(): void;
  onRemovePdf(): void;
};

export class SelectionBar {
  private readonly element: HTMLDivElement;
  private readonly stepper: HTMLDivElement;
  private readonly sizeValue: HTMLSpanElement;
  private readonly lockButton: HTMLButtonElement;
  private readonly unlockButton: HTMLButtonElement;
  private readonly arrangeButtons: HTMLButtonElement[];
  private readonly removePdfButton: HTMLButtonElement;

  constructor(container: HTMLElement, handlers: SelectionBarHandlers) {
    const element = document.createElement("div");
    element.className = "tb-selection-bar";
    element.setAttribute("role", "toolbar");
    element.setAttribute("aria-label", "Selection");
    element.hidden = true;

    const make = (parent: HTMLElement, label: string, icon: string, onClick: () => void) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tb-selection-button";
      button.title = label;
      button.setAttribute("aria-label", label.replace(/ \(.*\)$/, ""));
      button.innerHTML = icon;
      // Keep focus on the board so keyboard shortcuts keep working.
      button.addEventListener("mousedown", (event) => event.preventDefault());
      button.addEventListener("click", onClick);
      parent.appendChild(button);
      return button;
    };

    const stepper = document.createElement("div");
    stepper.className = "tb-selection-stepper";
    stepper.setAttribute("role", "group");
    stepper.setAttribute("aria-label", "Text size");
    make(stepper, "Smaller text", ICONS.minus, () => handlers.onTextSize(-1));
    const sizeValue = document.createElement("span");
    sizeValue.className = "tb-selection-size";
    sizeValue.setAttribute("aria-live", "polite");
    stepper.appendChild(sizeValue);
    make(stepper, "Bigger text", ICONS.plus, () => handlers.onTextSize(1));
    element.appendChild(stepper);

    this.lockButton = make(element, "Lock", ICONS.lock, handlers.onLock);
    this.unlockButton = make(element, "Unlock", ICONS.unlock, handlers.onUnlock);
    this.arrangeButtons = [
      make(element, "Duplicate (Ctrl+D)", ICONS.duplicate, handlers.onDuplicate),
      make(element, "Bring forward (Ctrl+])", ICONS.forward, handlers.onForward),
      make(element, "Send backward (Ctrl+[)", ICONS.backward, handlers.onBackward),
    ];
    make(element, "Delete (Del)", ICONS.trash, handlers.onDelete);
    this.removePdfButton = make(element, "Remove whole PDF", ICONS.removePdf, handlers.onRemovePdf);

    container.appendChild(element);
    this.element = element;
    this.stepper = stepper;
    this.sizeValue = sizeValue;
  }

  update(state: SelectionBarState): void {
    const { element } = this;
    if (!state.area) {
      element.hidden = true;
      return;
    }
    this.stepper.hidden = state.textSize === null;
    if (state.textSize !== null) this.sizeValue.textContent = String(Math.round(state.textSize));
    this.lockButton.hidden = !state.showLock;
    this.unlockButton.hidden = !state.showUnlock;
    for (const button of this.arrangeButtons) button.hidden = !state.showArrange;
    this.removePdfButton.hidden = !state.showRemovePdf;
    element.hidden = false;
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const { x, y, w, h } = state.area;
    const left = Math.max(8, Math.min(x + w / 2 - width / 2, state.containerWidth - width - 8));
    // Above the selection when there is room, otherwise below it.
    const top = y - height - 12 >= 8 ? y - height - 12 : y + h + 12;
    element.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  destroy(): void {
    this.element.remove();
  }
}
