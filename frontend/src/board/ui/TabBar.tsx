import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import type { BoardTab } from "../model/schema";

type TabBarProps = {
  tabs: readonly BoardTab[];
  current: string;
  canManage: boolean;
  switchLocked: boolean;
  onSwitch(id: string): void;
  onAdd(): void;
};

/** Compact page navigation that stays over the board instead of taking a row. */
export function TabBar({ tabs, current, canManage, switchLocked, onSwitch, onAdd }: TabBarProps) {
  const index = tabs.findIndex((tab) => tab.id === current);
  if (index < 0) return null;

  return (
    <nav aria-label="Board pages" className="tb-page-pager">
      <button
        aria-label="Previous page"
        disabled={switchLocked || index === 0}
        onClick={() => onSwitch(tabs[index - 1].id)}
        type="button"
      >
        <ChevronLeft aria-hidden="true" size={16} />
      </button>
      <span aria-live="polite">Page {index + 1} of {tabs.length}</span>
      <button
        aria-label="Next page"
        disabled={switchLocked || index === tabs.length - 1}
        onClick={() => onSwitch(tabs[index + 1].id)}
        type="button"
      >
        <ChevronRight aria-hidden="true" size={16} />
      </button>
      {canManage && (
        <button className="tb-page-add" onClick={onAdd} type="button">
          <Plus aria-hidden="true" size={15} />
          Page
        </button>
      )}
    </nav>
  );
}
