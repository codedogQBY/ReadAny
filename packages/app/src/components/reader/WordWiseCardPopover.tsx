import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import type { WordWiseTap } from "@readany/core/wordwise/dictionary";
import { useTranslation } from "react-i18next";

export function WordWiseCardPopover({
  tap,
  onClose,
  onKnown,
  onAskAI,
}: { tap: WordWiseTap; onClose: () => void; onKnown: () => void; onAskAI: () => void }) {
  const { t } = useTranslation();
  const { rect } = tap;
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <PopoverAnchor asChild>
        <span
          aria-hidden="true"
          className="pointer-events-none fixed"
          style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
        />
      </PopoverAnchor>
      <PopoverContent className="z-[130] w-80 space-y-3" sideOffset={8} aria-label={tap.word}>
        <div>
          <p className="font-serif text-2xl leading-none">{tap.word}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {tap.lemma !== tap.word.toLowerCase() ? `${tap.lemma} · ` : ""}/{tap.phonetic}/
          </p>
        </div>
        <p className="text-sm font-medium">
          {tap.aiGloss && (
            <span className="mr-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
              {t("reader.wordwise.contextual")}
            </span>
          )}
          {tap.aiGloss || tap.gloss}
        </p>
        <p className="max-h-44 overflow-auto whitespace-pre-line border-t pt-3 text-sm leading-relaxed">
          {tap.detail}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={onKnown}>
            {t("reader.wordwise.markKnown")}
          </Button>
          <Button size="sm" variant="ghost" onClick={onAskAI}>
            {t("reader.wordwise.askAI")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
