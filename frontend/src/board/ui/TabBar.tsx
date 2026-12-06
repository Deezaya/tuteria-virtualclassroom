import { Calculator, FilePlus2, FileText, ImagePlus, Plus, SquarePlus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { BoardTab } from "../model/schema";
import { IMAGE_TYPES } from "./useBoardImport";

/** What the "+" menu offers this person. */
export type AddOptions = { page: boolean; pdf: boolean; image: boolean };

type TabBarProps = {
  tabs: readonly BoardTab[];
  current: string;
  /** Tutors and admins: add, rename and delete tabs. */
  canManage: boolean;
  /** Leading Mode is following the tutor, so tabs can't be switched. */
  switchLocked: boolean;
  addOptions: AddOptions;
  onSwitch(id: string): void;
  onAdd(): void;
  onAddPdf(file: File): void;
  onAddImage(file: File): void;
  onRename(id: string, name: string): void;
  onDelete(id: string): void;
  onRemovePdf(pdfId: string): void;
  describePdf(pdfId: string): { name: string; pages: number; tabs: number };
};

type Menu = { kind: "add"; left: number } | { kind: "pdf"; tab: BoardTab; left: number } | null;

const MENU_WIDTH = 260;

/** The board's pages, under the toolbar, with "+" to add a page or a file. */
export function TabBar(props: TabBarProps) {
  const { tabs, current, canManage, switchLocked, addOptions } = props;
  const [renaming, setRenaming] = useState<{ id: string; draft: string } | null>(null);
  const [menu, setMenu] = useState<Menu>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  // Close the menu on a click elsewhere or Escape.
  useEffect(() => {
    if (!menu) return;
    const close = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenu(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  // Stop renaming a tab someone else deleted.
  useEffect(() => {
    if (renaming && !tabs.some((tab) => tab.id === renaming.id)) setRenaming(null);
  }, [renaming, tabs]);

  function menuLeft(button: HTMLElement): number {
    const bar = barRef.current?.getBoundingClientRect();
    const at = button.getBoundingClientRect();
    return bar ? Math.max(8, Math.min(at.left - bar.left - 8, bar.width - MENU_WIDTH - 8)) : 8;
  }

  function finishRename() {
    if (!renaming) return;
    const name = renaming.draft.trim();
    const tab = tabs.find((candidate) => candidate.id === renaming.id);
    if (tab && name && name !== tab.name) props.onRename(tab.id, name);
    setRenaming(null);
  }

  function askDelete(tab: BoardTab, button: HTMLElement) {
    if (tab.pdfId) {
      setMenu({ kind: "pdf", tab, left: menuLeft(button) });
      return;
    }
    if (window.confirm(`Delete "${tab.name}" and everything on it? You can undo this.`)) {
      props.onDelete(tab.id);
    }
  }

  const canAdd = addOptions.page || addOptions.pdf || addOptions.image;
  const canDeleteTab = (tab: BoardTab) => canManage && (tabs.length > 1 || tab.pdfId !== null);
  // One page: no bar. Adding a page and uploading are in the toolbar.
  if (tabs.length <= 1) return null;
  const pdf = menu?.kind === "pdf" && menu.tab.pdfId ? props.describePdf(menu.tab.pdfId) : null;

  return (
    <div className="tb-tabbar" ref={barRef}>
      <div aria-label="Board pages" className="tb-tabs" role="tablist">
        {tabs.map((tab) => {
          const active = tab.id === current;
          if (renaming?.id === tab.id) {
            return (
              <input
                aria-label="Tab name"
                autoFocus
                className="tb-tab-input"
                key={tab.id}
                maxLength={40}
                onBlur={finishRename}
                onChange={(event) => setRenaming({ id: tab.id, draft: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter") finishRename();
                  if (event.key === "Escape") setRenaming(null);
                }}
                value={renaming.draft}
              />
            );
          }
          return (
            <div className={`tb-tab${active ? " is-active" : ""}`} key={tab.id}>
              <button
                aria-selected={active}
                className="tb-tab-name"
                disabled={switchLocked && !active}
                onClick={() => props.onSwitch(tab.id)}
                onDoubleClick={() => {
                  if (canManage) setRenaming({ id: tab.id, draft: tab.name });
                }}
                role="tab"
                title={canManage ? `${tab.name} (double-click to rename)` : tab.name}
                type="button"
              >
                {tab.kind === "app" && tab.app === "calculator"
                  ? <Calculator aria-hidden="true" size={13} />
                  : tab.pdfId
                    ? <FileText aria-hidden="true" size={13} />
                    : null}
                <span>{tab.name}</span>
              </button>
              {canDeleteTab(tab) && (
                <button
                  aria-label={tab.pdfId ? `Remove ${tab.name}` : `Delete ${tab.name}`}
                  className="tb-tab-close"
                  onClick={(event) => askDelete(tab, event.currentTarget)}
                  title={tab.pdfId ? "Remove this tab or the whole PDF" : "Delete tab"}
                  type="button"
                >
                  <X aria-hidden="true" size={13} />
                </button>
              )}
            </div>
          );
        })}
        {canAdd && (
          <button
            aria-expanded={menu?.kind === "add"}
            aria-haspopup="menu"
            aria-label="Add"
            className="tb-tab-add"
            onClick={(event) =>
              setMenu(menu?.kind === "add" ? null : { kind: "add", left: menuLeft(event.currentTarget) })
            }
            title="Add a page, a PDF or an image"
            type="button"
          >
            <Plus aria-hidden="true" size={15} />
          </button>
        )}
      </div>

      <input
        accept="application/pdf"
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) props.onAddPdf(file);
        }}
        ref={pdfInputRef}
        tabIndex={-1}
        type="file"
      />
      <input
        accept={IMAGE_TYPES.join(",")}
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) props.onAddImage(file);
        }}
        ref={imageInputRef}
        tabIndex={-1}
        type="file"
      />

      {menu?.kind === "add" && (
        <div className="tb-panel tb-tab-menu" ref={menuRef} role="menu" aria-label="Add" style={{ left: menu.left }}>
          <div className="tb-menu">
            {addOptions.page && (
              <button
                className="tb-menu-item"
                onClick={() => {
                  setMenu(null);
                  props.onAdd();
                }}
                role="menuitem"
                type="button"
              >
                <SquarePlus aria-hidden="true" size={17} />
                <span>Blank whiteboard page</span>
              </button>
            )}
            {addOptions.pdf && (
              <button
                className="tb-menu-item"
                onClick={() => {
                  setMenu(null);
                  pdfInputRef.current?.click();
                }}
                role="menuitem"
                type="button"
              >
                <FilePlus2 aria-hidden="true" size={17} />
                <span>Upload PDF</span>
              </button>
            )}
            {addOptions.image && (
              <button
                className="tb-menu-item"
                onClick={() => {
                  setMenu(null);
                  imageInputRef.current?.click();
                }}
                role="menuitem"
                type="button"
              >
                <ImagePlus aria-hidden="true" size={17} />
                <span>Upload image</span>
              </button>
            )}
          </div>
        </div>
      )}

      {menu?.kind === "pdf" && pdf && (
        <div className="tb-panel tb-tab-menu" ref={menuRef} role="dialog" aria-label="Remove PDF" style={{ left: menu.left }}>
          <p className="tb-panel-label">{pdf.name}</p>
          <div className="tb-menu">
            {tabs.length > 1 && (
              <button
                className="tb-menu-item"
                onClick={() => {
                  props.onDelete(menu.tab.id);
                  setMenu(null);
                }}
                type="button"
              >
                <X aria-hidden="true" size={16} />
                <span>Remove only this tab</span>
              </button>
            )}
            <button
              className="tb-menu-item is-danger"
              onClick={() => {
                if (menu.tab.pdfId) props.onRemovePdf(menu.tab.pdfId);
                setMenu(null);
              }}
              type="button"
            >
              <FileText aria-hidden="true" size={16} />
              <span>
                Remove the whole PDF ({pdf.pages} page{pdf.pages === 1 ? "" : "s"}
                {pdf.tabs > 0 ? `, ${pdf.tabs} tab${pdf.tabs === 1 ? "" : "s"}` : ""})
              </span>
            </button>
          </div>
          <p className="tb-tab-menu-note">Everything drawn on removed tabs goes too. You can undo this.</p>
        </div>
      )}
    </div>
  );
}
