import { DesktopWindowControls } from "@/components/layout/DesktopWindowControls";
import { evictBlobCache } from "@/components/reader/ReaderView";
/**
 * TabBar — draggable tab bar
 * macOS: native traffic lights (left), can optionally preview custom controls on the right
 * Windows/Linux: custom window controls (right), system decorations disabled in Tauri setup
 */
import { type Tab, useAppStore } from "@/stores/app-store";
import { cleanupBookChat } from "@/stores/book-chat-layout-store";
import { useLibraryStore } from "@/stores/library-store";
import { useReaderStore } from "@/stores/reader-store";
import { useSyncStore } from "@/stores/sync-store";
import { BookOpen, FilePenLine, Home, MessageSquare, NotebookPen, X } from "lucide-react";
import { useRef } from "react";

const TAB_ICONS: Record<string, React.ElementType> = {
  home: Home,
  reader: BookOpen,
  chat: MessageSquare,
  notes: NotebookPen,
  epubDraft: FilePenLine,
};

const NO_DRAG_STYLE = { WebkitAppRegion: "no-drag" } as Record<string, string>;

/**
 * Leading inset that keeps the tab row clear of the macOS window controls.
 *
 * `trafficLightPosition` in packages/app/src-tauri/tauri.conf.json pins the left edge
 * of the group to x = 12 and puts its vertical centre at about 16pt.
 * Current macOS draws three 14pt buttons on 23pt centres, so the group ends at
 * 12 + 3 * 14 + 2 * 9 = 72pt; older releases used 12pt buttons on 20pt centres and
 * ended at 64pt (hence the previous 68). Reserve the wider geometry plus 8pt of
 * breathing room — the extra space on older macOS is harmless.
 */
const MAC_TRAFFIC_LIGHTS_INSET = 80;

export function TabBar({
  isMac,
  isTauri,
  isFullscreen,
  compact,
}: { isMac: boolean; isTauri: boolean; isFullscreen: boolean; compact: boolean }) {
  const { tabs, activeTabId, setActiveTab, removeTab } = useAppStore();
  const removeReaderTab = useReaderStore((s) => s.removeTab);
  const books = useLibraryStore((s) => s.books);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const heightClass = compact ? "h-7" : "h-8";
  // Align the compact macOS row with the center of the native window buttons.
  const macAlignment = compact && isMac ? "pt-1" : "";

  const visibleTabs = tabs.filter((t) => t.type !== "home");

  const handleTabClose = (tabId: string) => {
    const closingTab = tabs.find((t) => t.id === tabId);
    const isBookTab = closingTab?.type === "reader" && !!closingTab.bookId;
    if (isBookTab && closingTab?.bookId) {
      cleanupBookChat(closingTab.bookId);
      const book = books.find((b) => b.id === closingTab.bookId);
      if (book?.filePath) evictBlobCache(book.filePath);
    }
    removeTab(tabId);
    removeReaderTab(tabId);
    const remainingNonHome = useAppStore.getState().tabs.filter((t) => t.type !== "home");
    if (remainingNonHome.length === 0) setActiveTab("home");
    if (isBookTab) {
      useSyncStore.getState().syncNow?.();
    }
  };

  return (
    <div
      ref={headerRef}
      className={`flex shrink-0 select-none items-center border-neutral-200 bg-muted ${heightClass} ${macAlignment}`}
    >
      {/* macOS: space for native traffic lights */}
      <div
        className="flex h-full shrink-0 items-center"
        style={{ paddingLeft: isMac && !isFullscreen ? MAC_TRAFFIC_LIGHTS_INSET : 4 }}
      >
        <button
          type="button"
          className={`flex items-center justify-center rounded-md text-neutral-500 transition-colors hover:bg-neutral-200/60 hover:text-neutral-800 ${
            compact ? "size-6" : "p-1"
          }`}
          style={NO_DRAG_STYLE}
          data-no-window-drag
          onClick={() => setActiveTab("home")}
        >
          <Home className="h-[18px] w-[18px]" />
        </button>
      </div>

      {/* Tabs */}
      <div className="flex h-full flex-1 items-center gap-0.5 overflow-x-auto px-1">
        {visibleTabs.map((tab) => (
          <TabItem
            key={tab.id}
            tab={tab}
            isActive={tab.id === activeTabId}
            compact={compact}
            onActivate={() => setActiveTab(tab.id)}
            onClose={() => handleTabClose(tab.id)}
          />
        ))}
      </div>

      {/* Desktop: custom window controls on right; macOS keeps native traffic lights only */}
      {isTauri && <DesktopWindowControls headerRef={headerRef} />}
    </div>
  );
}

function TabItem({
  tab,
  isActive,
  compact,
  onActivate,
  onClose,
}: {
  tab: Tab;
  isActive: boolean;
  compact: boolean;
  onActivate: () => void;
  onClose: () => void;
}) {
  const Icon = TAB_ICONS[tab.type] ?? BookOpen;

  return (
    <div
      className={`group flex cursor-pointer items-center gap-1.5 rounded-lg text-xs transition-all ${
        compact ? "h-[22px] px-2" : "h-7 px-2.5"
      } ${
        isActive
          ? "bg-background text-foreground shadow-sm"
          : "text-muted-foreground hover:text-foreground"
      }`}
      style={NO_DRAG_STYLE}
      data-no-window-drag
      onClick={onActivate}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="max-w-[120px] truncate">{tab.title}</span>
      <button
        type="button"
        className="ml-0.5 hidden h-4 w-4 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-neutral-200/80 hover:text-foreground group-hover:flex"
        data-no-window-drag
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}
