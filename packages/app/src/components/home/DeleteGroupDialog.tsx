import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useLibraryStore } from "@/stores/library-store";
import type { BookGroup } from "@readany/core/types";
import { useTranslation } from "react-i18next";

interface DeleteGroupDialogProps {
  group: BookGroup | null;
  onClose: () => void;
}

export function DeleteGroupDialog({ group, onClose }: DeleteGroupDialogProps) {
  const { t } = useTranslation();
  const removeGroup = useLibraryStore((s) => s.removeGroup);

  if (!group) return null;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="mr-6 max-h-40 overflow-y-auto leading-snug [overflow-wrap:anywhere]">
            {group.name}
          </DialogTitle>
          <DialogDescription>{t("sidebar.deleteGroupConfirm")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              onClose();
              void removeGroup(group.id);
            }}
          >
            {t("common.delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
