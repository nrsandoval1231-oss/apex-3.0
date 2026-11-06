"use client";
import {
  CalendarDays,
  ChevronDown,
  FolderKanban,
  LayoutDashboard,
  Menu,
  MoreHorizontal,
  Search,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { opportunities, projects } from "../lib/demo";
const destinations = [
  { label: "Today", href: "/", icon: LayoutDashboard },
  { label: "Opportunities", href: "/opportunities", icon: Users },
  { label: "Projects", href: "/projects", icon: FolderKanban },
  { label: "Calendar", href: "/calendar", icon: CalendarDays },
  { label: "More", href: "/more", icon: MoreHorizontal },
];
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [navOpen, setNavOpen] = useState(false);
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
  if (pathname.startsWith("/workspace") || pathname === "/sign-in") {
    return <div className="app-frame"><a className="skip-link" href="#main-content">Skip to content</a>
      <header className="topbar"><Link href="/workspace" className="wordmark"><span className="wordmark-glyph">A</span><span>APEX</span><small>DESIGNER POOLS</small></Link>
        <nav aria-label="Workspace navigation"><Link href="/workspace">Workspace</Link></nav></header>
      <main id="main-content" className="main-content" tabIndex={-1}>{children}</main></div>;
  }
  const matches = [
    ...opportunities.map((record) => ({
      ...record,
      href: `/opportunities/${record.id}`,
      kind: "Opportunity",
    })),
    ...projects.map((record) => ({
      ...record,
      href: `/projects/${record.id}`,
      kind: "Project",
    })),
  ].filter((item) =>
    `${item.name} ${item.customer} ${item.property}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const current =
    destinations.find((item) => item.href === pathname) ??
    destinations.find(
      (item) => pathname.startsWith(item.href) && item.href !== "/",
    ) ??
    destinations[0];
  return (
    <div className="app-frame">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="topbar">
        <Link href="/" className="wordmark" aria-label="APEX home">
          <span className="wordmark-glyph">A</span>
          <span>APEX</span>
          <small>DESIGNER POOLS</small>
        </Link>
        <nav className="desktop-nav" aria-label="Primary navigation">
          {destinations.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`nav-link ${current.href === item.href ? "active" : ""}`}
              aria-current={current.href === item.href ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="topbar-actions">
          <Dialog.Root open={searchOpen} onOpenChange={setSearchOpen}>
            <Dialog.Trigger asChild>
              <button className="search-trigger" aria-label="Search records">
                <Search size={16} />
                <span>Search</span>
                <kbd>⌘ K</kbd>
              </button>
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="dialog-overlay" />
              <Dialog.Content className="search-dialog">
                <Dialog.Title className="search-title">
                  Search records
                </Dialog.Title>
                <Dialog.Description className="sr-only">
                  Search fictional demonstration opportunities and projects by
                  name, customer, or property.
                </Dialog.Description>
                <div className="search-input-wrap">
                  <Search size={18} />
                  <input
                    autoFocus
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search opportunities and projects…"
                    aria-label="Search opportunities and projects"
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
                      No demonstration records match that search.
                    </p>
                  )}
                </div>
                <div className="search-foot">
                  <span>Fictional demo records</span>
                  <span>ESC to close</span>
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                className="account-trigger"
                aria-label="Open account menu"
              >
                <span className="avatar">DO</span>
                <span className="account-name">Demo Owner</span>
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
                  <strong>Demo Owner</strong>
                  <span>Owner · local demonstration</span>
                </div>
                <DropdownMenu.Separator className="menu-rule" />
                <div className="menu-note">
                  <Sparkles size={14} /> No live account is connected.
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
                className={current.href === item.href ? "active" : ""}
              >
                <Icon size={18} />
                {item.label}
              </Link>
            );
          })}
        </nav>
      )}
      {pathname !== "/" && (
        <div className="context-nav">
          <span>{current.label}</span>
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
        </div>
      )}
      <div className="demo-strip">
        <span className="demo-indicator" /> DEMONSTRATION MODE{" "}
        <span className="demo-divider">·</span> All records and amounts are
        fictional · <Link href="/sign-in">Open saved workspace</Link>
      </div>
      <main id="main-content" className="main-content" tabIndex={-1}>
        {children}
      </main>
      <nav className="bottom-nav" aria-label="Mobile primary navigation">
        {destinations.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              href={item.href}
              key={item.href}
              className={current.href === item.href ? "active" : ""}
              aria-current={current.href === item.href ? "page" : undefined}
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

