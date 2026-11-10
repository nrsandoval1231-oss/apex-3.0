"use client";
import { useRef, useState, type MouseEvent } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ArrowRight, ChevronDown, Menu, X } from "lucide-react";
import { MarketingBrand } from "./brand";
import { divisions } from "./data";
export function MarketingHeader() {
  const pathname = usePathname();
  const division = divisions.find((d) => pathname === `/${d.slug}`);
  const [menuOpen, setMenuOpen] = useState(false);
  const pendingAnchor = useRef<string | null>(null);
  function selectMenuLink(event: MouseEvent<HTMLAnchorElement>, href: string) {
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      event.button !== 0
    )
      return;
    const destination = new URL(href, window.location.href);
    if (destination.pathname === pathname) {
      event.preventDefault();
      setMenuOpen(false);
      pendingAnchor.current = destination.hash || null;
    }
    // Cross-page menu links use document navigation so closing a modal cannot
    // interrupt a client router transition. Normal modified clicks still work.
  }
  const parentLinks = [
    { href: "/inspiration", label: "Inspiration & Possibilities" },
    { href: "/#difference", label: "The APEX Difference" },
    { href: "/company", label: "Company" },
  ];
  const links = division
    ? division.theme === "pools"
      ? [
          { href: "#service-1", label: "Outdoor Living" },
          { href: "#process", label: "Process" },
          { href: "/inspiration", label: "Inspiration" },
          { href: "/company", label: "About" },
        ]
      : division.theme === "coatings"
        ? [
            { href: "#service-2", label: "Applications" },
            { href: "#service-0", label: "Finishes" },
            { href: "/inspiration", label: "Inspiration" },
            { href: "/company", label: "About" },
          ]
        : [
            { href: "#service-2", label: "Additions" },
            { href: "#service-1", label: "Outdoor Living" },
            { href: "/inspiration", label: "Inspiration" },
            { href: "/company", label: "About" },
          ]
    : parentLinks;
  const serviceLinks = division
    ? division.services.map((service, index) => ({
        href: `#service-${index}`,
        label: service.name,
      }))
    : divisions.map((item) => ({ href: `/${item.slug}`, label: item.name }));
  const serviceLabel = division
    ? { pools: "Pools", coatings: "Surfaces", renovation: "Renovations" }[
        division.theme
      ]
    : "Our Services";
  return (
    <header className={`marketing-header theme-${division?.theme ?? "parent"}`}>
      <MarketingBrand division={division?.name} />
      <nav className="marketing-desktop-nav" aria-label="Main navigation">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger className="marketing-nav-trigger">
            {serviceLabel} <ChevronDown size={15} />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              className="marketing-dropdown"
              sideOffset={18}
              align="start"
            >
              {serviceLinks.map((item) => (
                <DropdownMenu.Item asChild key={item.href}>
                  <Link href={item.href}>
                    {item.label}
                    <ArrowRight size={16} />
                  </Link>
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        {links.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            aria-current={pathname === link.href ? "page" : undefined}
          >
            {link.label}
          </Link>
        ))}
      </nav>
      <Link
        className="m-button m-button-outline header-cta"
        href={`/contact${division ? `?division=${division.slug}` : ""}`}
      >
        {division?.theme === "pools"
          ? "Schedule a Consultation"
          : division?.theme === "coatings"
            ? "Schedule an Estimate"
            : division
              ? "Start a Consultation"
              : "Start a Project"}{" "}
        <ArrowRight size={19} />
      </Link>
      <Dialog.Root open={menuOpen} onOpenChange={setMenuOpen}>
        <Dialog.Trigger asChild>
          <button className="marketing-menu" aria-label="Open navigation">
            <Menu />
          </button>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="marketing-menu-overlay" />
          <Dialog.Content
            className="marketing-mobile-nav"
            onCloseAutoFocus={(event) => {
              const hash = pendingAnchor.current;
              pendingAnchor.current = null;
              if (!hash) return;
              event.preventDefault();
              window.history.pushState(null, "", hash);
              const target = document.getElementById(hash.slice(1));
              if (target) {
                target.tabIndex = -1;
                target.focus({ preventScroll: true });
                target.scrollIntoView();
              }
            }}
          >
            <Dialog.Title>Explore APEX</Dialog.Title>
            <Dialog.Description>
              One company. Three specialties.
            </Dialog.Description>
            <Dialog.Close
              className="marketing-menu-close"
              aria-label="Close navigation"
            >
              <X />
            </Dialog.Close>
            <nav aria-label="Mobile site navigation">
              {[
                ...divisions.map((d) => ({
                  href: `/${d.slug}`,
                  label: d.name,
                })),
                ...links,
                { href: "/contact", label: "Start a Project" },
              ].map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={(event) => selectMenuLink(event, link.href)}
                >
                  {link.label}
                  <ArrowRight size={18} />
                </a>
              ))}
            </nav>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </header>
  );
}
