"use client";

import type { ReactNode } from "react";
import { useGroupTab, type GroupTab } from "./GroupTabs";
import { ActivityIcon, BalancesIcon, PlusIcon } from "./icons";

/**
 * Phone only (< 640px): the two views with Add between them, along the bottom
 * edge where a thumb reaches. Add opens the expense form; its title switches to a
 * payment (PanelHeader). Hidden while the viewer sheet is open. The page leaves
 * room for it, see GroupFrame.
 */
export function PhoneTabBar({ hidden = false, onAdd }: { hidden?: boolean; onAdd: () => void }) {
  const { tab, setTab } = useGroupTab();
  if (hidden) return null;

  const item = (value: GroupTab, label: string, icon: ReactNode) => (
    <button
      type="button"
      aria-current={tab === value ? "page" : undefined}
      onClick={() => {
        setTab(value);
        window.scrollTo(0, 0);
      }}
      className={`flex h-14 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-tile border-0 bg-transparent text-[12px] focus-visible:outline-2 focus-visible:outline-accent ${
        tab === value ? "font-extrabold text-text" : "font-semibold text-text-muted"
      }`}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <nav
      aria-label="Group"
      className="fixed inset-x-0 bottom-0 z-10 flex items-center gap-2 border-t border-line bg-surface px-4 pb-[max(4px,calc(env(safe-area-inset-bottom)-6px))] pt-1 sm:hidden"
    >
      {item("activity", "Activity", <ActivityIcon size={24} />)}
      <button
        type="button"
        aria-label="Add expense"
        onClick={onAdd}
        className="flex h-12 cursor-pointer items-center gap-1.5 rounded-pill border-0 bg-button-primary-bg pl-5 pr-6 text-[16px] font-bold text-button-primary-fg active:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <PlusIcon size={22} />
        Add
      </button>
      {item("balances", "Balances", <BalancesIcon size={24} />)}
    </nav>
  );
}
