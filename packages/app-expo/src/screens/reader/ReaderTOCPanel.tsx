/**
 * ReaderTOCPanel — bottom-sheet modal with two tabs: Table of Contents and Bookmarks.
 */
import { BookmarkFilledIcon, BookmarkIcon, Trash2Icon, XIcon } from "@/components/ui/Icon";
import { useResponsiveLayout } from "@/hooks/use-responsive-layout";
import { useColors } from "@/styles/theme";
import { fontSize } from "@/styles/theme";
import type { TOCItem } from "@readany/core/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, Modal, Pressable, ScrollView, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TOCTreeItem } from "./TOCTreeItem";
import { SCREEN_HEIGHT } from "./reader-constants";
import { ListIcon } from "./reader-icons";
import { makeStyles } from "./reader-styles";
import type { FlatTocRow } from "./toc-utils";
import { findFlatTocIndex, findTocPath, flattenVisibleToc, getAncestorPaths } from "./toc-utils";

export type Bookmark = {
  id: string;
  bookId: string;
  cfi: string;
  label?: string;
  chapterTitle?: string;
  createdAt: number;
};

interface Props {
  visible: boolean;
  activeTab: "toc" | "bookmarks";
  toc: TOCItem[];
  bookmarks: Bookmark[];
  currentChapter: string;
  onClose: () => void;
  onTabChange: (tab: "toc" | "bookmarks") => void;
  onSelectTocItem: (href: string) => void;
  onGoToBookmark: (cfi: string) => void;
  onDeleteBookmark: (id: string) => void;
}

export function ReaderTOCPanel({
  visible,
  activeTab,
  toc,
  bookmarks,
  currentChapter,
  onClose,
  onTabChange,
  onSelectTocItem,
  onGoToBookmark,
  onDeleteBookmark,
}: Props) {
  const colors = useColors();
  const s = makeStyles(colors);
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const { t, i18n } = useTranslation();
  const tocListRef = useRef<FlatList<FlatTocRow>>(null);
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set());
  const flatTocRows = useMemo(() => flattenVisibleToc(toc, expandedPaths), [expandedPaths, toc]);
  const flatTocRowsRef = useRef(flatTocRows);
  flatTocRowsRef.current = flatTocRows;
  const extraData = useMemo(
    () => ({ currentChapter, expandedPaths }),
    [currentChapter, expandedPaths],
  );

  const scrollToCurrentChapter = useCallback(() => {
    const index = findFlatTocIndex(flatTocRowsRef.current, currentChapter);
    if (index < 0) return;
    tocListRef.current?.scrollToIndex({ index, animated: false, viewPosition: 0.2 });
  }, [currentChapter]);

  useEffect(() => {
    if (!visible || activeTab !== "toc") return;
    const currentPath = findTocPath(toc, currentChapter);
    const ancestors = currentPath ? getAncestorPaths(currentPath) : [];
    if (ancestors.length > 0) {
      setExpandedPaths((previous) => {
        if (ancestors.every((path) => previous.has(path))) return previous;
        const next = new Set(previous);
        for (const path of ancestors) next.add(path);
        return next;
      });
    }
    const initialTimer = setTimeout(scrollToCurrentChapter, 50);
    const settledTimer = setTimeout(scrollToCurrentChapter, 350);
    return () => {
      clearTimeout(initialTimer);
      clearTimeout(settledTimer);
    };
  }, [activeTab, currentChapter, scrollToCurrentChapter, toc, visible]);

  const handleToggleExpand = useCallback((path: string) => {
    setExpandedPaths((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const renderTocItem = useCallback(
    ({ item: row }: { item: FlatTocRow }) => (
      <TOCTreeItem
        item={row.item}
        level={row.level}
        currentChapter={currentChapter}
        expanded={expandedPaths.has(row.path)}
        onToggle={() => handleToggleExpand(row.path)}
        onSelect={onSelectTocItem}
      />
    ),
    [currentChapter, expandedPaths, handleToggleExpand, onSelectTocItem],
  );

  const handleScrollToIndexFailed = useCallback(
    (info: { index: number; averageItemLength: number }) => {
      const averageLength = info.averageItemLength > 0 ? info.averageItemLength : 48;
      tocListRef.current?.scrollToOffset({
        offset: info.index * averageLength,
        animated: false,
      });
      setTimeout(() => {
        tocListRef.current?.scrollToIndex({
          index: info.index,
          animated: false,
          viewPosition: 0.2,
        });
      }, 120);
    },
    [],
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.modalBackdrop} onPress={onClose} />
      <View
        style={[
          s.bottomSheet,
          { maxHeight: SCREEN_HEIGHT * 0.7, paddingBottom: insets.bottom || 16 },
          layout.isTablet && {
            width: "100%",
          },
        ]}
      >
        <View style={s.sheetHeader}>
          <View style={s.tocTabBar}>
            <TouchableOpacity
              style={[s.tocTab, activeTab === "toc" && { backgroundColor: `${colors.primary}14` }]}
              onPress={() => onTabChange("toc")}
            >
              <ListIcon
                size={14}
                color={activeTab === "toc" ? colors.primary : colors.mutedForeground}
              />
              <Text
                style={[
                  s.tocTabText,
                  { color: activeTab === "toc" ? colors.primary : colors.mutedForeground },
                ]}
              >
                {t("reader.toc", "目录")}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                s.tocTab,
                activeTab === "bookmarks" && { backgroundColor: `${colors.primary}14` },
              ]}
              onPress={() => onTabChange("bookmarks")}
            >
              {activeTab === "bookmarks" ? (
                <BookmarkFilledIcon size={14} color={colors.primary} />
              ) : (
                <BookmarkIcon size={14} color={colors.mutedForeground} />
              )}
              <Text
                style={[
                  s.tocTabText,
                  {
                    color: activeTab === "bookmarks" ? colors.primary : colors.mutedForeground,
                  },
                ]}
              >
                {t("bookmarks.title", "书签")}
                {bookmarks.length > 0 ? ` (${bookmarks.length})` : ""}
              </Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity onPress={onClose}>
            <XIcon size={18} color={colors.mutedForeground} />
          </TouchableOpacity>
        </View>

        {activeTab === "toc" ? (
          <FlatList
            ref={tocListRef}
            data={flatTocRows}
            keyExtractor={(row) => row.path}
            renderItem={renderTocItem}
            extraData={extraData}
            showsVerticalScrollIndicator={false}
            style={s.sheetScroll}
            initialNumToRender={16}
            maxToRenderPerBatch={16}
            updateCellsBatchingPeriod={50}
            windowSize={7}
            removeClippedSubviews
            onScrollToIndexFailed={handleScrollToIndexFailed}
            ListEmptyComponent={
              <Text style={s.sheetEmpty}>{t("reader.noToc", "暂无目录信息")}</Text>
            }
          />
        ) : bookmarks.length > 0 ? (
          <ScrollView showsVerticalScrollIndicator={false} style={s.sheetScroll}>
            {bookmarks.map((bm) => (
              <TouchableOpacity
                key={bm.id}
                style={s.bookmarkItem}
                onPress={() => onGoToBookmark(bm.cfi)}
                activeOpacity={0.6}
              >
                <BookmarkFilledIcon size={14} color={colors.primary} />
                <View style={s.bookmarkContent}>
                  <Text style={[s.bookmarkLabel, { color: colors.foreground }]} numberOfLines={1}>
                    {bm.chapterTitle || t("common.unnamed")}
                  </Text>
                  {bm.label ? (
                    <Text
                      style={[s.bookmarkSnippet, { color: colors.mutedForeground }]}
                      numberOfLines={2}
                    >
                      {bm.label}
                    </Text>
                  ) : null}
                  <Text style={[s.bookmarkDate, { color: colors.mutedForeground }]}>
                    {new Date(bm.createdAt).toLocaleDateString(i18n.language, {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </Text>
                </View>
                <TouchableOpacity
                  style={s.bookmarkDeleteBtn}
                  onPress={() => onDeleteBookmark(bm.id)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Trash2Icon size={14} color={colors.mutedForeground} />
                </TouchableOpacity>
              </TouchableOpacity>
            ))}
          </ScrollView>
        ) : (
          <View style={s.notebookPlaceholder}>
            <BookmarkIcon size={32} color={`${colors.mutedForeground}60`} />
            <Text style={s.notebookPlaceholderText}>{t("bookmarks.empty", "暂无书签")}</Text>
            <Text style={[s.notebookPlaceholderText, { fontSize: fontSize.xs, opacity: 0.6 }]}>
              {t("bookmarks.emptyHint", "使用工具栏的书签按钮来标记页面")}
            </Text>
          </View>
        )}
      </View>
    </Modal>
  );
}
