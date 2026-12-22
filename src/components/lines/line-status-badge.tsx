"use client";

import { useTranslations } from "next-intl";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  PlugZap,
  WifiOff,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { LineDerivedStatus } from "@/lib/lines/types";

const STATUS_VARIANT: Record<
  LineDerivedStatus,
  "success" | "warning" | "serious" | "destructive" | "info"
> = {
  operational: "success",
  warning: "warning",
  offline: "serious",
  disconnected: "destructive",
  pending_review: "info",
};

const STATUS_ICON: Record<LineDerivedStatus, typeof CheckCircle2> = {
  operational: CheckCircle2,
  warning: AlertTriangle,
  offline: WifiOff,
  disconnected: PlugZap,
  pending_review: Clock3,
};

export function LineStatusBadge({
  status,
  className,
}: {
  status: LineDerivedStatus;
  className?: string;
}) {
  const t = useTranslations("Lines.status");
  const Icon = STATUS_ICON[status];
  return (
    <Badge variant={STATUS_VARIANT[status]} className={className}>
      <Icon aria-hidden />
      {t(status)}
    </Badge>
  );
}
