import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/** Sidebar preferences shared by all books on this desktop. */
export const useReaderLayoutStore = create<{
  tocOpen: boolean;
  chatOpen: boolean;
  toggleToc: () => void;
  setTocOpen: (open: boolean) => void;
  setChatOpen: (open: boolean) => void;
}>()(
  persist(
    (set) => ({
      tocOpen: false,
      chatOpen: false,
      toggleToc: () => set((state) => ({ tocOpen: !state.tocOpen })),
      setTocOpen: (tocOpen) => set({ tocOpen }),
      setChatOpen: (chatOpen) => set({ chatOpen }),
    }),
    {
      name: "readany-desktop-reader-layout",
      storage: createJSONStorage(() => localStorage),
      partialize: ({ tocOpen, chatOpen }) => ({ tocOpen, chatOpen }),
      merge: (saved, current) => {
        const layout = saved as { tocOpen?: unknown; chatOpen?: unknown } | undefined;
        return {
          ...current,
          tocOpen: layout?.tocOpen === true,
          chatOpen: layout?.chatOpen === true,
        };
      },
    },
  ),
);
