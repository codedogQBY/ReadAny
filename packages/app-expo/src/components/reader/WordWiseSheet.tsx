import { SheetShell } from "@/components/ui/SheetShell";
import { useColors } from "@/styles/theme";
import { useWordWiseStore } from "@readany/core/stores/wordwise-store";
import type { WordWiseAIStatus } from "@readany/core/wordwise/ai";
import { clearWordWiseAICache } from "@readany/core/wordwise/cache";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";

export function WordWiseSheet({
  visible,
  bookId,
  isFixedLayout,
  status,
  onClose,
}: {
  visible: boolean;
  bookId: string;
  isFixedLayout: boolean;
  status: WordWiseAIStatus;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  const {
    bookWordWiseEnabled,
    hintLevel,
    aiRefineEnabled,
    setBookWordWise,
    setHintLevel,
    setAIRefineEnabled,
  } = useWordWiseStore();
  const [showKnown, setShowKnown] = useState(false);
  const title = t("reader.wordwise.title");
  const enabled = !isFixedLayout && bookWordWiseEnabled[bookId] === true;
  return (
    <SheetShell
      visible={visible}
      onClose={() => {
        setShowKnown(false);
        onClose();
      }}
      placement="bottom"
      maxHeight={580}
      keyboardAware={showKnown}
    >
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.stack}>
        <View style={styles.row}>
          <Text style={[styles.title, { color: colors.foreground }]}>{title}</Text>
          <Switch
            accessibilityLabel={title}
            value={enabled}
            disabled={isFixedLayout}
            onValueChange={(value) => setBookWordWise(bookId, value)}
          />
        </View>
        {isFixedLayout ? (
          <Text style={{ color: colors.mutedForeground }}>{t("reader.wordwise.unsupported")}</Text>
        ) : (
          <>
            <Text style={{ color: colors.foreground }}>
              {t("reader.wordwise.level", { level: hintLevel })}
            </Text>
            <View style={styles.row}>
              {([1, 2, 3, 4, 5] as const).map((level) => (
                <Pressable
                  key={level}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: level === hintLevel }}
                  accessibilityLabel={t(`reader.wordwise.level${level}`)}
                  onPress={() => setHintLevel(level)}
                  style={[
                    styles.level,
                    { backgroundColor: level === hintLevel ? colors.primary : colors.muted },
                  ]}
                >
                  <Text style={{ color: level === hintLevel ? "#fff" : colors.foreground }}>
                    {level}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={{ color: colors.mutedForeground }}>
              {t(`reader.wordwise.level${hintLevel}`)}
            </Text>
            <View style={styles.row}>
              <View>
                <Text style={{ color: colors.foreground }}>{t("reader.wordwise.ai")}</Text>
                {enabled && aiRefineEnabled && (
                  <Text accessibilityLiveRegion="polite" style={{ color: colors.mutedForeground }}>
                    {t(`reader.wordwise.${status}`)}
                  </Text>
                )}
              </View>
              <Switch
                accessibilityLabel={t("reader.wordwise.ai")}
                value={aiRefineEnabled}
                onValueChange={setAIRefineEnabled}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: showKnown }}
              onPress={() => setShowKnown(!showKnown)}
              style={styles.action}
            >
              <Text style={{ color: colors.primary }}>{t("reader.wordwise.known")}</Text>
            </Pressable>
            {showKnown && <WordWiseSettingsRow />}
          </>
        )}
      </ScrollView>
    </SheetShell>
  );
}

export function WordWiseSettingsRow() {
  const { t } = useTranslation();
  const colors = useColors();
  const { knownWords, removeKnownWord, clearKnownWords } = useWordWiseStore();
  const [query, setQuery] = useState("");
  const [cacheMessage, setCacheMessage] = useState("");
  const [clearing, setClearing] = useState(false);
  const words = knownWords.filter((word) => word.includes(query.trim().toLowerCase()));
  return (
    <View style={styles.stack}>
      <Text style={[styles.title, { color: colors.foreground }]}>{t("reader.wordwise.known")}</Text>
      <TextInput
        accessibilityLabel={t("reader.wordwise.search")}
        placeholder={t("reader.wordwise.search")}
        placeholderTextColor={colors.mutedForeground}
        value={query}
        onChangeText={setQuery}
        autoCapitalize="none"
        autoCorrect={false}
        style={[styles.input, { color: colors.foreground, borderColor: colors.border }]}
      />
      {words.length === 0 && (
        <Text style={{ color: colors.mutedForeground }}>{t("reader.wordwise.empty")}</Text>
      )}
      {words.map((word) => (
        <View key={word} style={styles.row}>
          <Text style={{ color: colors.foreground }}>{word}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t("reader.wordwise.remove")} ${word}`}
            onPress={() => removeKnownWord(word)}
            style={styles.action}
          >
            <Text style={{ color: colors.primary }}>{t("reader.wordwise.remove")}</Text>
          </Pressable>
        </View>
      ))}
      <View style={[styles.row, { justifyContent: "flex-start", flexWrap: "wrap", gap: 12 }]}>
        <Pressable
          accessibilityRole="button"
          disabled={!knownWords.length}
          onPress={clearKnownWords}
          style={styles.action}
        >
          <Text style={{ color: knownWords.length ? colors.primary : colors.mutedForeground }}>
            {t("reader.wordwise.clearKnown")}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={clearing}
          onPress={async () => {
            setClearing(true);
            try {
              await clearWordWiseAICache();
              setCacheMessage(t("reader.wordwise.cacheCleared"));
            } catch {
              setCacheMessage(t("reader.wordwise.cacheError"));
            } finally {
              setClearing(false);
            }
          }}
          style={styles.action}
        >
          <Text style={{ color: colors.primary }}>{t("reader.wordwise.clearCache")}</Text>
        </Pressable>
      </View>
      {!!cacheMessage && (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.mutedForeground }}>
          {cacheMessage}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 10, paddingVertical: 8 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  title: { fontSize: 17, fontWeight: "600" },
  level: {
    flex: 1,
    minHeight: 44,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  action: { minHeight: 44, justifyContent: "center" },
  input: {
    minHeight: 44,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 12,
  },
});
