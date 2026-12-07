import { useTranslator } from "@/hooks/useTranslator";
/**
 * TranslationPopover — compact floating popover for translation
 * Robust positioning: always stays within viewport
 */
import { useSettingsStore } from "@/stores/settings-store";
import { useSelectionTranslation } from "@readany/core/hooks/useSelectionTranslation";
import {
  TRANSLATOR_LANGS,
  TRANSLATOR_PROVIDERS,
  type TranslationTargetLang,
  type TranslatorName,
} from "@readany/core/types/translation";
import { loadWordWiseDictionary } from "@readany/core/wordwise/dictionary";
import { Check, ChevronDown, Copy, Languages, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

interface TranslationPopoverProps {
  text: string;
  position: { x: number; y: number };
  onClose: () => void;
}

const POPOVER_WIDTH = 288; // w-72 = 18rem = 288px
const POPOVER_MIN_HEIGHT = 100; // header + content min height
const POPOVER_MAX_HEIGHT = 340;
const PADDING = 16;
const GAP = 8;
const loadDictionary = () =>
  loadWordWiseDictionary(`${import.meta.env.BASE_URL}dicts/wordwise-en-zh.bin`);

export function TranslationPopover({ text, position, onClose }: TranslationPopoverProps) {
  const { t } = useTranslation();
  const translationConfig = useSettingsStore((s) => s.translationConfig);
  const updateTranslationConfig = useSettingsStore((s) => s.updateTranslationConfig);

  // Local state
  const [targetLang, setTargetLang] = useState<TranslationTargetLang>(translationConfig.targetLang);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [langOpen, setLangOpen] = useState(false);
  const [providerOpen, setProviderOpen] = useState(false);
  const pendingProviderRef = useRef<TranslatorName | null>(null);

  const { translate, provider } = useTranslator({ targetLang });
  const translateRemote = useCallback(
    async (input: string) => {
      const [translation] = await translate([input]);
      if (!translation?.trim()) throw new Error(t("translation.noResult"));
      return translation;
    },
    [t, translate],
  );
  const {
    dictResult,
    dictChecking,
    remoteRequested,
    remoteLoading,
    remoteError,
    remoteTranslation,
    triggerRemote,
  } = useSelectionTranslation({ text, targetLang, loadDictionary, translateRemote });

  useLayoutEffect(() => {
    // The translator captures the provider from the latest committed store snapshot.
    if (pendingProviderRef.current !== provider) return;
    pendingProviderRef.current = null;
    void triggerRemote();
  }, [provider, triggerRemote]);

  const containerRef = useRef<HTMLDivElement>(null);

  const calculatePosition = useCallback(() => {
    const popoverHeight = containerRef.current?.offsetHeight || POPOVER_MIN_HEIGHT;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const halfWidth = Math.min(POPOVER_WIDTH, viewportWidth - 2 * PADDING) / 2;
    const x = Math.max(
      halfWidth + PADDING,
      Math.min(position.x, viewportWidth - halfWidth - PADDING),
    );

    const spaceAbove = position.y - GAP - PADDING;
    const spaceBelow = viewportHeight - position.y - GAP - PADDING;
    const showAbove =
      spaceAbove >= popoverHeight || (spaceBelow < popoverHeight && spaceAbove > spaceBelow);
    const desiredTop = showAbove ? position.y - GAP - popoverHeight : position.y + GAP;
    const top = Math.max(PADDING, Math.min(desiredTop, viewportHeight - PADDING - popoverHeight));
    return { x, top };
  }, [position]);

  const [pos, setPos] = useState(() => calculatePosition());

  // biome-ignore lint/correctness/useExhaustiveDependencies: each translation state can change the measured height.
  useLayoutEffect(() => {
    const next = calculatePosition();
    setPos((prev) => (prev.x === next.x && prev.top === next.top ? prev : next));
  }, [
    calculatePosition,
    dictResult,
    dictChecking,
    remoteRequested,
    remoteLoading,
    remoteError,
    remoteTranslation,
  ]);

  // Update position on resize
  useEffect(() => {
    const handleResize = () => {
      const next = calculatePosition();
      setPos((prev) => (prev.x === next.x && prev.top === next.top ? prev : next));
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [calculatePosition]);

  // Click outside to close
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const timer = setTimeout(() => document.addEventListener("mousedown", handler), 50);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("mousedown", handler);
    };
  }, [onClose]);

  // Escape to close
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose]);

  useEffect(() => {
    if (!copiedText) return;
    const timer = setTimeout(() => setCopiedText(null), 2000);
    return () => clearTimeout(timer);
  }, [copiedText]);

  const handleLangChange = (lang: TranslationTargetLang) => {
    setTargetLang(lang);
    updateTranslationConfig({ targetLang: lang });
    setLangOpen(false);
  };

  const handleProviderChange = (providerId: TranslatorName, providerName: string) => {
    if (providerId !== provider) pendingProviderRef.current = providerId;
    updateTranslationConfig({
      provider: {
        ...translationConfig.provider,
        id: providerId,
        name: providerName,
      },
    });
    setProviderOpen(false);
    if (providerId === provider) void triggerRemote();
  };

  const copyText = remoteTranslation || dictResult?.gloss;
  const handleCopy = async () => {
    if (copyText) {
      await navigator.clipboard.writeText(copyText);
      setCopiedText(copyText);
    }
  };

  // Get provider display name
  const aiConfig = useSettingsStore((s) => s.aiConfig);
  const endpointId = translationConfig.provider.endpointId || aiConfig.activeEndpointId;
  const endpoint = aiConfig.endpoints.find((e) => e.id === endpointId);
  const providerLabel = TRANSLATOR_PROVIDERS.find((p) => p.id === provider);
  const providerName =
    provider === "ai"
      ? endpoint?.name || "AI"
      : providerLabel
        ? t(providerLabel.labelKey)
        : translationConfig.provider.name;

  return (
    <div
      ref={containerRef}
      className="fixed z-50 flex flex-col"
      style={{
        width: POPOVER_WIDTH,
        maxWidth: `calc(100vw - ${2 * PADDING}px)`,
        maxHeight: `calc(100dvh - ${2 * PADDING}px)`,
        left: pos.x,
        top: pos.top,
        transform: "translateX(-50%)",
      }}
    >
      <div
        className="flex min-h-0 flex-col rounded-lg border border-border bg-background shadow-lg"
        style={{ maxHeight: POPOVER_MAX_HEIGHT }}
      >
        {/* Header: Language selector + Close */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProviderOpen(false);
                  setLangOpen(!langOpen);
                }}
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                <Languages className="h-3.5 w-3.5" />
                <span>{TRANSLATOR_LANGS[targetLang]}</span>
                <ChevronDown className="h-3 w-3" />
              </button>

              {langOpen && (
                <div className="absolute left-0 top-full z-50 mt-1 w-36 rounded-md border bg-background p-1 shadow-lg">
                  <div className="max-h-48 overflow-y-auto">
                    {Object.entries(TRANSLATOR_LANGS).map(([code, name]) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => handleLangChange(code as TranslationTargetLang)}
                        className={`flex w-full items-center justify-between rounded-sm px-2 py-1 text-left text-xs ${
                          code === targetLang ? "bg-primary/10 text-primary" : "hover:bg-muted"
                        }`}
                      >
                        <span>{name}</span>
                        {code === targetLang && <Check className="h-3 w-3" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="relative min-w-0">
              <button
                type="button"
                onClick={() => {
                  setLangOpen(false);
                  setProviderOpen(!providerOpen);
                }}
                className="flex max-w-28 items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                title={providerName}
              >
                <span className="truncate">{providerName}</span>
                <ChevronDown className="h-3 w-3 shrink-0" />
              </button>

              {providerOpen && (
                <div className="absolute left-0 top-full z-50 mt-1 w-40 rounded-md border bg-background p-1 shadow-lg">
                  {TRANSLATOR_PROVIDERS.map((p) => {
                    const label = t(p.labelKey);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleProviderChange(p.id, label)}
                        className={`flex w-full items-center justify-between rounded-sm px-2 py-1 text-left text-xs ${
                          p.id === translationConfig.provider.id
                            ? "bg-primary/10 text-primary"
                            : "hover:bg-muted"
                        }`}
                      >
                        <span className="truncate">{label}</span>
                        {p.id === translationConfig.provider.id && <Check className="h-3 w-3" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="flex h-5 w-5 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Translation content */}
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {dictResult ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="break-all text-lg font-semibold">{dictResult.word}</p>
                <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                  {t("translation.localDictionary")}
                </span>
              </div>
              <p className="break-words text-xs text-muted-foreground">
                {dictResult.lemma}
                {dictResult.phonetic && ` · /${dictResult.phonetic}/`}
              </p>
              <p className="break-words text-sm font-medium">{dictResult.gloss}</p>
              {dictResult.detail && (
                <p className="whitespace-pre-line break-words border-t border-border pt-2 text-sm leading-relaxed">
                  {dictResult.detail}
                </p>
              )}
            </div>
          ) : dictChecking ? (
            <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{t("translation.lookingUpDictionary")}</span>
            </div>
          ) : null}

          {(dictResult || (dictChecking && remoteRequested)) && (
            <div className="my-2 border-t border-border" />
          )}

          {dictResult && !remoteRequested && (
            <button
              type="button"
              onClick={triggerRemote}
              className="rounded-md border border-border px-2 py-1 text-left text-xs text-primary hover:bg-muted"
            >
              {t("translation.translateWithProvider", { provider: providerName })}
            </button>
          )}

          {remoteLoading && (
            <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{t("translation.translating")}</span>
            </div>
          )}

          {remoteError && (
            <div className="space-y-2 py-1 text-sm">
              <p className="break-words text-destructive">{remoteError}</p>
              <button
                type="button"
                onClick={triggerRemote}
                className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted"
              >
                {t("common.retry")}
              </button>
            </div>
          )}

          {remoteTranslation && (
            <p className="whitespace-pre-line break-words text-sm leading-relaxed">
              {remoteTranslation}
            </p>
          )}

          {copyText && (
            <div className="flex items-center justify-end gap-2 pt-1">
              {remoteTranslation && (
                <span className="max-w-28 truncate text-[10px] text-muted-foreground">
                  {providerName}
                </span>
              )}
              <button
                type="button"
                onClick={handleCopy}
                className="flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {copiedText === copyText ? (
                  <>
                    <Check className="h-3 w-3" />
                    <span>{t("common.copied")}</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>{t("common.copy")}</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
