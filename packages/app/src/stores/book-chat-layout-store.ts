import { useAppStore } from "@/stores/app-store";
import { useReaderLayoutStore } from "@/stores/reader-layout-store";
import { stopChatStream } from "@readany/core/hooks/use-streaming-chat";
import type { Book, CitationPart } from "@readany/core/types";
import { create } from "zustand";

export const getBookChatTabId = (bookId: string) => `book-chat-${bookId}`;

/** Session-only desktop layout. Conversation state stays in the mounted ChatPanel. */
export const useBookChatLayoutStore = create<{
  sidebarHosts: Record<string, HTMLDivElement | null>;
  citationNavigators: Record<string, ((citation: CitationPart) => void) | undefined>;
  setSidebarHost: (bookId: string, host: HTMLDivElement | null) => void;
  setCitationNavigator: (bookId: string, navigate?: (citation: CitationPart) => void) => void;
  clearBook: (bookId: string) => void;
}>((set) => ({
  sidebarHosts: {},
  citationNavigators: {},
  setSidebarHost: (bookId, host) =>
    set((state) => ({
      sidebarHosts: { ...state.sidebarHosts, [bookId]: host },
    })),
  setCitationNavigator: (bookId, navigate) =>
    set((state) => ({
      citationNavigators: { ...state.citationNavigators, [bookId]: navigate },
    })),
  clearBook: (bookId) =>
    set((state) => {
      const sidebarHosts = { ...state.sidebarHosts };
      const citationNavigators = { ...state.citationNavigators };
      delete sidebarHosts[bookId];
      delete citationNavigators[bookId];
      return { sidebarHosts, citationNavigators };
    }),
}));

/** Stop any in-flight book stream and release its sidebar/navigation state. */
export function cleanupBookChat(bookId: string) {
  stopChatStream(bookId);
  useBookChatLayoutStore.getState().clearBook(bookId);
}

export function openBookChatInTab(book: Book) {
  useAppStore.getState().addTab({
    id: getBookChatTabId(book.id),
    type: "chat",
    bookId: book.id,
    title: `${book.meta.title} · AI`,
  });
}

export function showBookChatSidebar(bookId: string) {
  const app = useAppStore.getState();
  app.removeTab(getBookChatTabId(bookId));
  useReaderLayoutStore.getState().setChatOpen(true);
  const reader = useAppStore
    .getState()
    .tabs.find((tab) => tab.type === "reader" && tab.bookId === bookId);
  if (reader) app.setActiveTab(reader.id);
}
