import React from "react";
import clsx, { type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/* ---------------------------------------------------------------- labels */

export function Label({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <span className={cn("log-label", className)}>{children}</span>;
}

export function Count({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "font-mono text-2xs tabular-nums text-ink-faint",
        className
      )}
    >
      {children}
    </span>
  );
}

/* ---------------------------------------------------------------- shells */

export function Panel({
  children,
  className,
  as: Tag = "section",
}: {
  children: React.ReactNode;
  className?: string;
  as?: React.ElementType;
}) {
  return (
    <Tag className={cn("relative border border-rule bg-panel", className)}>
      {children}
    </Tag>
  );
}

export function PanelHeader({
  title,
  count,
  hint,
  action,
  className,
}: {
  title: React.ReactNode;
  count?: React.ReactNode;
  hint?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 border-b border-rule px-4 py-2.5",
        className
      )}
    >
      <div className="flex min-w-0 items-baseline gap-2.5">
        <h3 className="truncate text-xs font-semibold tracking-wide text-ink">
          {title}
        </h3>
        {count !== undefined && count !== null && <Count>{count}</Count>}
        {hint && (
          <span className="hidden truncate text-2xs text-ink-faint sm:inline">
            {hint}
          </span>
        )}
      </div>
      {action}
    </div>
  );
}

export function SectionTitle({
  title,
  meta,
  children,
}: {
  title: React.ReactNode;
  meta?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex items-baseline gap-3">
        <h2 className="text-lg font-semibold tracking-tight text-ink">{title}</h2>
        {meta && <Count>{meta}</Count>}
      </div>
      {children}
    </div>
  );
}

export function EmptyState({
  title,
  body,
  action,
  className,
}: {
  title: React.ReactNode;
  body?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 border border-dashed border-rule px-6 py-10 text-center",
        className
      )}
    >
      <p className="text-sm font-medium text-ink-dim">{title}</p>
      {body && <p className="max-w-md text-xs text-ink-faint">{body}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

/* ---------------------------------------------------------------- state */

export type Tone = "ochre" | "iron" | "verd" | "silt" | "warn" | "neutral";

const toneText: Record<Tone, string> = {
  ochre: "text-ochre",
  iron: "text-iron",
  verd: "text-verd",
  silt: "text-silt",
  warn: "text-warn",
  neutral: "text-ink-dim",
};

const toneDot: Record<Tone, string> = {
  ochre: "bg-ochre",
  iron: "bg-iron",
  verd: "bg-verd",
  silt: "bg-silt",
  warn: "bg-warn",
  neutral: "bg-ink-faint",
};

const toneWash: Record<Tone, string> = {
  ochre: "border-ochre/35 bg-ochre/10 text-ochre",
  iron: "border-iron/35 bg-panel text-iron",
  verd: "border-verd/35 bg-verd/10 text-verd",
  silt: "border-silt/35 bg-silt/10 text-silt",
  warn: "border-warn/35 bg-panel text-warn",
  neutral: "border-rule bg-panel-2 text-ink-dim",
};

export function toneForState(state?: string | null): Tone {
  switch ((state || "").toLowerCase()) {
    case "healthy":
    case "ok":
    case "complete":
    case "ready":
    case "clear":
    case "merged":
    case "closed":
      return "verd";
    case "critical":
    case "error":
    case "failed":
    case "high":
    case "alert":
    case "attention_needed":
    case "disconnected":
    case "open":
      return "iron";
    case "warning":
    case "stable":
    case "medium":
    case "moderate":
    case "indexing":
    case "degraded":
    case "pending":
      return "warn";
    case "info":
      return "silt";
    default:
      return "neutral";
  }
}

export function Lamp({
  tone = "neutral",
  pulse = false,
  label,
  className,
}: {
  tone?: Tone;
  pulse?: boolean;
  label?: React.ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <span
        aria-hidden
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          toneDot[tone],
          pulse && "animate-pulse"
        )}
        style={{
          boxShadow: `0 0 6px 0 hsl(var(--${tone === "neutral" ? "ink-faint" : tone}) / 0.55)`,
        }}
      />
      {label && (
        <span className={cn("text-2xs font-medium", toneText[tone])}>
          {label}
        </span>
      )}
    </span>
  );
}

export function Badge({
  tone = "neutral",
  children,
  className,
}: {
  tone?: Tone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 border px-1.5 py-0.5 text-3xs font-semibold uppercase tracking-wide",
        toneWash[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

/* ---------------------------------------------------------------- controls */

type ButtonVariant = "primary" | "quiet" | "ghost" | "danger";
type ButtonSize = "sm" | "md";

const buttonBase =
  "inline-flex items-center justify-center gap-1.5 border font-medium transition-colors disabled:cursor-not-allowed";

const buttonVariants: Record<ButtonVariant, string> = {
  primary:
    "border-ochre bg-ochre text-on-accent hover:border-ochre-bright hover:bg-ochre-bright disabled:border-rule disabled:bg-panel-2 disabled:text-ink-faint",
  quiet:
    "border-rule bg-panel-2 text-ink hover:border-ink-faint hover:bg-rule-soft disabled:border-rule-soft disabled:bg-panel disabled:text-ink-faint",
  ghost:
    "border-transparent bg-transparent text-ink-dim hover:border-rule hover:bg-panel-2 hover:text-ink disabled:border-transparent disabled:bg-transparent disabled:text-ink-faint",
  danger:
    "border-iron/45 bg-iron/10 text-iron hover:border-iron hover:bg-iron/15 disabled:border-rule-soft disabled:bg-panel disabled:text-ink-faint",
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: "px-2.5 py-1 text-2xs",
  md: "px-3.5 py-1.5 text-xs",
};

export function buttonClass({
  variant = "quiet",
  size = "md",
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}) {
  return cn(buttonBase, buttonVariants[variant], buttonSizes[size], className);
}

export function Button({
  variant = "quiet",
  size = "md",
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <button
      className={buttonClass({ variant, size, className })}
      {...props}
    />
  );
}

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("block space-y-1.5", className)}>
      <span className="flex items-baseline justify-between gap-2">
        <Label>{label}</Label>
        {hint && <span className="text-2xs text-ink-faint">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export const inputClass =
  "w-full border border-rule bg-well px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-dim/70 focus:border-ochre/70 focus:outline-none";

/* ---------------------------------------------------------------- data */

export function Stat({
  label,
  value,
  unit,
  tone = "neutral",
  className,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  unit?: React.ReactNode;
  tone?: Tone;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1 px-3 py-2.5", className)}>
      <Label>{label}</Label>
      <span className="flex items-baseline gap-1">
        <span
          className={cn(
            "font-mono text-lg font-semibold tabular-nums leading-none",
            toneText[tone] === "text-ink-dim" ? "text-ink" : toneText[tone]
          )}
        >
          {value}
        </span>
        {unit && (
          <span className="text-2xs uppercase tracking-wide text-ink-faint">
            {unit}
          </span>
        )}
      </span>
    </div>
  );
}

export function Meter({
  value,
  tone = "ochre",
  className,
  height = "h-1",
  label = "Metric",
}: {
  value: number;
  tone?: Tone;
  className?: string;
  height?: string;
  label?: string;
}) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div
      className={cn("w-full overflow-hidden bg-rule-soft", height, className)}
      role="meter"
      aria-label={label}
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className={cn("h-full transition-[width] duration-700 ease-out", toneDot[tone])}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function KeyValue({
  label,
  children,
  className,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-3 border-b border-rule-soft py-1.5 last:border-0",
        className
      )}
    >
      <span className="text-2xs uppercase tracking-wide text-ink-faint">
        {label}
      </span>
      <span className="text-right font-mono text-2xs tabular-nums text-ink-dim">
        {children}
      </span>
    </div>
  );
}
