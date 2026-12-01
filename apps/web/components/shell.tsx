"use client";
import {
  CalendarDays,
  ChevronDown,
  FolderKanban,
  LayoutDashboard,
  Megaphone,
  Menu,
  MoreHorizontal,
  Search,
  ListChecks,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useOperations, WorkspaceGate } from "./operations-provider";
import { BrandLogo } from "./brand-logo";
import { clearAllSavedDrafts } from "../lib/estimate-drafts";
const workspaceDestinations = [
  { label: "Today", href: "/today", icon: LayoutDashboard },
  { label: "Opportunities", href: "/opportunities", icon: Users },
  { label: "Tasks", href: "/tasks", icon: ListChecks },
  { label: "Projects", href: "/projects", icon: FolderKanban },
  { label: "Calendar", href: "/calendar", icon: CalendarDays },
  { label: "More", href: "/more", icon: MoreHorizontal },
  { label: "Marketing Studio", href: "/marketing-studio", icon: Megaphone },
];
/** Workspace pages that are reached from More rather than the primary navigation. */
const moreModules: Record<string, string> = {
  "/proposal-studio": "Proposal Studio",
  "/design-studio": "Design Studio",
};
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { data, refresh, clearSession } = useOperations();
  const destinations = workspaceDestinations.filter(
    (item) =>
      (item.href !== "/opportunities" && item.href !== "/marketing-studio") ||
      data?.role === "admin" ||
      data?.role === "manager",
  );
  // Keep five mobile destinations; Tasks and Marketing Studio remain in the menu and More.
  const mobileDestinations =
    destinations.length > 5
      ? destinations.filter(
          (item) => item.href !== "/tasks" && item.href !== "/marketing-studio",
        )
      : destinations;
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [navOpen, setNavOpen] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const signOut = async () => {
    setSignOutError("");
    try {
      const response = await fetch("/api/auth/sign-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (response.ok) {
        // Unsaved estimate edits belong to this session only.
        clearAllSavedDrafts();
        clearSession();
        return;
      }
      setSignOutError("Sign out did not complete. Please retry.");
    } catch {
      setSignOutError(
        "Sign out could not reach the server. Check your connection and retry.",
      );
    }
    // Show the session as the server now reports it; if it ended anyway the
    // sign-in screen replaces the workspace and the message is not shown.
    await refresh().catch(() => undefined);
  };
  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const matches = (data?.projects ?? [])
    .map((record) => ({
      ...record,
      href: `/projects/${record.id}`,
      kind: "Project",
      customer:
        data?.customers.find((c) => c.id === record.customerId)?.name ?? "",
    }))
    .filter((item) =>
      `${item.name} ${item.customer} ${item.address}`
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    );
  const moduleKey = Object.keys(moreModules).find(
    (href) => pathname === href || pathname.startsWith(`${href}/`),
  );
  // An unlisted page marks no destination: it never falls back to Today.
  const current =
    destinations.find((item) => item.href === pathname) ??
    destinations.find(
      (item) => pathname.startsWith(`${item.href}/`) && item.href !== "/today",
    ) ??
    (moduleKey
      ? destinations.find((item) => item.href === "/more")
      : undefined);
  const isCurrent = (href: string) => current?.href === href;
  return (
    <div className="app-frame">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="topbar">
        <BrandLogo />
        <nav className="desktop-nav" aria-label="Primary navigation">
          {destinations.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`nav-link ${isCurrent(item.href) ? "active" : ""}`}
              aria-current={isCurrent(item.href) ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="topbar-actions">
          <Dialog.Root open={searchOpen} onOpenChange={setSearchOpen}>
            <Dialog.Trigger asChild>
              <button
                className="search-trigger"
                aria-label="Search ⌘ K — records"
              >
                <Search size={16} />
                <span>Search</span>
                <kbd aria-hidden="true">⌘ K</kbd>
              </button>
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="dialog-overlay" />
              <Dialog.Content className="search-dialog">
                <Dialog.Title className="search-title">
                  Search records
                </Dialog.Title>
                <Dialog.Description className="sr-only">
                  Search your workspace projects by name, customer, or address.
                </Dialog.Description>
                <div className="search-input-wrap">
                  <Search size={18} />
                  <input
                    autoFocus
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search projects…"
                    aria-label="Search projects"
                  />
                  <Dialog.Close asChild>
                    <button aria-label="Close search" className="icon-button">
                      <X size={16} />
                    </button>
                  </Dialog.Close>
                </div>
                <div className="search-results">
                  {matches.length ? (
                    matches.map((item) => (
                      <Link
                        className="search-result"
                        href={item.href}
                        key={item.id}
                        onClick={() => setSearchOpen(false)}
                      >
                        <span className="search-result-icon">
                          {item.kind === "Project" ? (
                            <FolderKanban size={16} />
                          ) : (
                            <Users size={16} />
                          )}
                        </span>
                        <span>
                          <strong>{item.name}</strong>
                          <small>
                            {item.customer} · {item.kind}
                          </small>
                        </span>
                        <span className="search-result-arrow">↗</span>
                      </Link>
                    ))
                  ) : (
                    <p className="search-empty">
                      No projects match that search.
                    </p>
                  )}
                </div>
                <div className="search-foot">
                  <span>Workspace projects</span>
                  <span>ESC to close</span>
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                className="account-trigger"
                aria-label={`Open account menu for ${data?.currentUser.name.slice(0, 2).toUpperCase() || "AP"} ${data?.currentUser.name || "Sign in"}`}
              >
                <span className="avatar" aria-hidden="true">
                  {data?.currentUser.name.slice(0, 2).toUpperCase() || "AP"}
                </span>{" "}
                <span className="account-name">
                  {data?.currentUser.name || "Sign in"}
                </span>
                <ChevronDown size={14} />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                className="account-menu"
                align="end"
                sideOffset={8}
              >
                <div className="menu-user">
                  <strong>{data?.currentUser.name || "APEX"}</strong>
                  <span>{data?.role || "Private workspace"}</span>
                </div>
                <DropdownMenu.Separator className="menu-rule" />
                <div className="menu-note">
                  {data ? (
                    <DropdownMenu.Item asChild>
                      <button onClick={() => void signOut()}>Sign out</button>
                    </DropdownMenu.Item>
                  ) : (
                    "Sign in to access project operations."
                  )}
                </div>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          <button
            className="mobile-menu-toggle"
            onClick={() => setNavOpen(!navOpen)}
            aria-expanded={navOpen}
            aria-label={navOpen ? "Close navigation" : "Open navigation"}
          >
            {navOpen ? <X size={21} /> : <Menu size={21} />}
          </button>
        </div>
      </header>
      {navOpen && (
        <nav className="mobile-drawer" aria-label="Mobile navigation">
          {destinations.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                onClick={() => setNavOpen(false)}
                href={item.href}
                className={isCurrent(item.href) ? "active" : ""}
              >
                <Icon size={18} />
                {item.label}
              </Link>
            );
          })}
        </nav>
      )}
      {pathname !== "/today" && current && (
        <nav className="context-nav" aria-label="Page context">
          {moduleKey ? (
            <>
              <Link href="/more">{current.label}</Link>
              <span className="context-dot">/</span>
              <span>{moreModules[moduleKey]}</span>
            </>
          ) : (
            <span>{current.label}</span>
          )}
          {pathname.startsWith("/projects/") && (
            <>
              <span className="context-dot">/</span>
              <span>Project workspace</span>
            </>
          )}
          {pathname.startsWith("/opportunities/") && (
            <>
              <span className="context-dot">/</span>
              <Link href={pathname}>Opportunity detail</Link>
            </>
          )}
        </nav>
      )}
      <main id="main-content" className="main-content" tabIndex={-1}>
        {signOutError && data && (
          <div
            className="panel operations-section workspace-refresh-error"
            role="alert"
          >
            <p>{signOutError}</p>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setSignOutError("")}
            >
              Dismiss
            </button>
          </div>
        )}
        <WorkspaceGate>{children}</WorkspaceGate>
      </main>
      <nav className="bottom-nav" aria-label="Mobile primary navigation">
        {mobileDestinations.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              href={item.href}
              key={item.href}
              className={isCurrent(item.href) ? "active" : ""}
              aria-current={isCurrent(item.href) ? "page" : undefined}
            >
              <Icon size={20} strokeWidth={1.75} />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
