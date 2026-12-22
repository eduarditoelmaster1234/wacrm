"use client";

import { useTranslations } from "next-intl";
import {
  Archive,
  Eye,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Unplug,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { LineView } from "@/lib/lines/types";

interface LineActionsMenuProps {
  line: LineView;
  canManage: boolean;
  onOpen: () => void;
  onSync: () => void;
  onReconnect: () => void;
  onRegister: () => void;
  onArchiveToggle: () => void;
}

export function LineActionsMenu({
  line,
  canManage,
  onOpen,
  onSync,
  onReconnect,
  onRegister,
  onArchiveToggle,
}: LineActionsMenuProps) {
  const t = useTranslations("Lines.actions");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("menuLabel", { name: line.displayName })}
        className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none data-popup-open:bg-secondary"
      >
        <MoreHorizontal className="size-4" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={onOpen}>
            <Eye aria-hidden />
            {t("openDetails")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onSync} disabled={!canManage}>
            <RefreshCw aria-hidden />
            {t("reviewStatus")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onReconnect} disabled={!canManage}>
            <Unplug aria-hidden />
            {t("reconnect")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={onRegister}
            disabled={!canManage || line.isArchived}
          >
            <ShieldAlert aria-hidden />
            {t("reRegister")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem
            onClick={onArchiveToggle}
            disabled={!canManage}
            variant={line.isArchived ? "default" : "destructive"}
          >
            {line.isArchived ? (
              <RotateCcw aria-hidden />
            ) : (
              <Archive aria-hidden />
            )}
            {line.isArchived ? t("restore") : t("archive")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
