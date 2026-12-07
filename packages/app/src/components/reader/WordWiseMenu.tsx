import { WordWiseKnownWords } from "@/components/settings/ReadSettings";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { useWordWiseStore } from "@readany/core/stores/wordwise-store";
import type { WordWiseAIStatus } from "@readany/core/wordwise/ai";
import type { WordWiseLevel } from "@readany/core/wordwise/dictionary";
import { BookOpen } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

export function WordWiseMenu({
  bookId,
  isFixedLayout,
  status,
}: { bookId: string; isFixedLayout: boolean; status: WordWiseAIStatus }) {
  const { t } = useTranslation();
  const {
    bookWordWiseEnabled,
    hintLevel,
    aiRefineEnabled,
    setBookWordWise,
    setHintLevel,
    setAIRefineEnabled,
  } = useWordWiseStore();
  const [open, setOpen] = useState(false);
  const [knownOpen, setKnownOpen] = useState(false);
  const id = useId();
  const enabled = !isFixedLayout && bookWordWiseEnabled[bookId] === true;
  const title = t("reader.wordwise.title");
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant={enabled ? "secondary" : "ghost"}
            size="icon"
            className="size-7"
            aria-label={title}
            title={title}
          >
            <BookOpen className="size-4" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="z-[120] space-y-4">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor={`${id}-enabled`} className="font-medium">
              {title}
            </label>
            <Switch
              id={`${id}-enabled`}
              checked={enabled}
              disabled={isFixedLayout}
              onCheckedChange={(value) => setBookWordWise(bookId, value)}
            />
          </div>
          {isFixedLayout ? (
            <p className="text-sm text-muted-foreground">{t("reader.wordwise.unsupported")}</p>
          ) : (
            <>
              <div className="space-y-2">
                <p id={`${id}-level`} className="text-sm font-medium">
                  {t("reader.wordwise.level", { level: hintLevel })}
                </p>
                <Slider
                  min={1}
                  max={5}
                  step={1}
                  value={[hintLevel]}
                  onValueChange={([value]) => setHintLevel(value as WordWiseLevel)}
                  aria-labelledby={`${id}-level`}
                />
                <p className="text-xs text-muted-foreground">
                  {t(`reader.wordwise.level${hintLevel}`)}
                </p>
              </div>
              <div className="flex items-center justify-between gap-3 border-t pt-3">
                <div>
                  <label htmlFor={`${id}-ai`} className="text-sm font-medium">
                    {t("reader.wordwise.ai")}
                  </label>
                  {enabled && aiRefineEnabled && (
                    <output className="text-xs text-muted-foreground">
                      {t(`reader.wordwise.${status}`)}
                    </output>
                  )}
                </div>
                <Switch
                  id={`${id}-ai`}
                  checked={aiRefineEnabled}
                  onCheckedChange={setAIRefineEnabled}
                />
              </div>
              <Button
                variant="link"
                className="h-auto justify-start p-0"
                onClick={() => {
                  setOpen(false);
                  setKnownOpen(true);
                }}
              >
                {t("reader.wordwise.known")}
              </Button>
            </>
          )}
        </PopoverContent>
      </Popover>
      <Dialog open={knownOpen} onOpenChange={setKnownOpen}>
        <DialogContent>
          <DialogTitle>{t("reader.wordwise.known")}</DialogTitle>
          <WordWiseKnownWords />
        </DialogContent>
      </Dialog>
    </>
  );
}
