import type { ReactNode, ButtonHTMLAttributes } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CircleHelp,
  CircleOff,
  Clock3,
  LockKeyhole,
  SearchX,
} from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { StockImage, type ImageKey } from "./marketing/stock-image";
import { twMerge } from "tailwind-merge";
const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));
const buttonStyles = cva("button", {
  variants: {
    variant: {
      primary: "button-primary",
      secondary: "button-secondary",
      ghost: "button-ghost",
      outline: "button-outline",
    },
    size: { default: "", small: "button-small" },
  },
  defaultVariants: { variant: "secondary", size: "default" },
});
export interface ButtonProps
  extends
    ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonStyles> {}
export function Button({ className, variant, size, ...props }: ButtonProps) {
  return (
    <button
      className={cn(buttonStyles({ variant, size }), className)}
      {...props}
    />
  );
}
/** The public website's header language: an eyebrow with an accent rule, a light
 * display headline and, optionally, a photographic band (decorative, labeled). */
export function PageHeader({
  title,
  description,
  eyebrow,
  image,
  children,
}: {
  title: string;
  description?: string;
  eyebrow?: string;
  image?: ImageKey;
  children?: ReactNode;
}) {
  return (
    <div className={cn("page-header", image && "page-hero")}>
      {image && (
        <>
          <StockImage
            image={image}
            className="page-hero-image"
            sizes="(max-width: 1300px) 100vw, 1248px"
            decorative
            priority
          />
          <span className="page-hero-credit">Illustrative imagery</span>
        </>
      )}
      <div className="page-header-copy">
        {eyebrow && (
          <p className="page-eyebrow">
            <span aria-hidden="true" />
            {eyebrow}
          </p>
        )}
        <h1>{title}</h1>
        {description && (
          <p className="page-header-description">{description}</p>
        )}
      </div>
      {children && <div className="page-header-actions">{children}</div>}
    </div>
  );
}
export function StatusBadge({ children }: { children: ReactNode }) {
  const value = typeof children === "string" ? children.toLowerCase() : "";
  const tone =
    value.includes("block") ||
    value.includes("attention") ||
    value.includes("overdue")
      ? "danger"
      : value.includes("await") || value.includes("due")
        ? "warning"
        : value.includes("track") || value.includes("complete")
          ? "success"
          : "neutral";
  return (
    <span className={`badge badge-${tone}`}>
      <span className="badge-dot" />
      {children}
    </span>
  );
}
const stateIcons = {
  search: SearchX,
  empty: CircleOff,
  error: AlertTriangle,
  locked: LockKeyhole,
  calendar: CalendarClock,
  loading: Clock3,
};
export function EmptyState({
  title,
  description,
  action,
  kind = "empty",
}: {
  title: string;
  description: string;
  action?: ReactNode;
  kind?: keyof typeof stateIcons;
}) {
  const Icon = stateIcons[kind] ?? CircleHelp;
  return (
    <div className={`empty-state empty-state-${kind}`}>
      <span className="empty-state-icon">
        <Icon size={20} strokeWidth={1.7} />
      </span>
      <div>
        <h3>{title}</h3>
        <p>{description}</p>
        {action && <div className="empty-state-action">{action}</div>}
      </div>
    </div>
  );
}
export function formatMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(cents / 100);
}
export function formatDate(iso: string): string {
  const date = new Date(`${iso}T12:00:00`);
  return Number.isNaN(date.valueOf())
    ? "Date unavailable"
    : new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
      }).format(date);
}
