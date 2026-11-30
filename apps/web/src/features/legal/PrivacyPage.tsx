/**
 * `/privacy`: what PaperPal keeps, who else handles it, and how to remove it (specs/privacy-page.md).
 * Public (outside RequireAuth) and lazy-loaded. The prose is `privacy.md`; the date, contact, the
 * services table and "the short version" are `legalConfig.ts`. Both must stay true to the code:
 * see AGENTS.md, "Privacy page".
 */
import { Children, isValidElement, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import { Link, useLocation } from "react-router-dom";
import remarkGfm from "remark-gfm";
import { format, parseISO } from "date-fns";
import { Check, ChevronDown, Copy, ExternalLink, Link2 } from "lucide-react";
import { toast } from "sonner";

import { PaperPalLogo } from "../../components/PaperPalLogo";
import { ThemeToggle } from "../../components/ThemeToggle";
import { Button } from "../../components/ui/button";
import { useUser } from "../../contexts/useUser";
import { cn } from "../../lib/utils";
import { domScrollBehavior } from "../viewer/shell/a11y";
import {
  CANONICAL_URL,
  CONTACT_EMAIL,
  GITHUB_PRIVACY_URL,
  GITHUB_REPO_URL,
  PAGE_DESCRIPTION,
  PRIVACY_LAST_UPDATED,
  PROCESSORS,
  SHORT_VERSION,
  fillPrivacyTemplate,
} from "./legalConfig";
import privacyMarkdown from "./privacy.md?raw";
import { extractHeadings, slugify, splitHeading, type Heading } from "./toc";

const PROCESSORS_MARKER = "<!-- processors -->";
const SHORT_VERSION_ID = "short-version";
/** How far below the scroll container's top a heading counts as "the section you're reading". */
const SPY_OFFSET_PX = 112;

function textOf(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) => {
      if (typeof child === "string" || typeof child === "number") return String(child);
      if (isValidElement<{ children?: ReactNode }>(child)) return textOf(child.props.children);
      return "";
    })
    .join("");
}

async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
  } catch {
    toast.error("Couldn't copy. Select the text and copy it instead.");
  }
}

/** Swap the page title, description and canonical link while the page is open. */
function useDocumentMeta() {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = "Privacy · PaperPal";

    const setTag = (selector: string, create: () => HTMLElement, attr: string, value: string) => {
      let el = document.head.querySelector<HTMLElement>(selector);
      const created = !el;
      if (!el) {
        el = create();
        document.head.appendChild(el);
      }
      const previous = el.getAttribute(attr);
      el.setAttribute(attr, value);
      return () => {
        if (created) el?.remove();
        else if (previous === null) el?.removeAttribute(attr);
        else el?.setAttribute(attr, previous);
      };
    };
    const restoreDescription = setTag(
      'meta[name="description"]',
      () => Object.assign(document.createElement("meta"), { name: "description" }),
      "content",
      PAGE_DESCRIPTION,
    );
    const restoreCanonical = setTag(
      'link[rel="canonical"]',
      () => Object.assign(document.createElement("link"), { rel: "canonical" }),
      "href",
      CANONICAL_URL,
    );
    return () => {
      document.title = previousTitle;
      restoreDescription();
      restoreCanonical();
    };
  }, []);
}

function SectionHeading({
  id,
  flashed,
  className,
  children,
}: {
  id: string;
  flashed: boolean;
  className?: string;
  children: ReactNode;
}) {
  const title = textOf(children);
  return (
    <h2
      id={id}
      className={cn(
        "group relative -mx-2 mt-12 flex scroll-mt-6 items-center gap-1.5 rounded-md px-2 py-0.5 font-serif text-xl font-normal leading-snug tracking-[-0.01em] text-balance text-foreground transition-colors duration-700 sm:text-2xl min-[1200px]:scroll-mt-24",
        flashed && "bg-primary/10 duration-150",
        className,
      )}
    >
      <span>{children}</span>
      <button
        type="button"
        data-print-hide
        aria-label={`Copy link to section ${title}`}
        title="Copy link"
        onClick={() => void copyText(`${window.location.origin}/privacy#${id}`, "Link copied")}
        className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring outline-none group-hover:opacity-100 max-[767px]:size-11 max-[767px]:opacity-60"
      >
        <Link2 className="size-4" aria-hidden />
      </button>
    </h2>
  );
}

function ExternalAnchor({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "inline-flex items-baseline gap-1 font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground",
        className,
      )}
    >
      {children}
      <ExternalLink className="size-3 shrink-0 self-center text-muted-foreground" aria-hidden />
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

function MailLink({ email }: { email: string }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <a
        href={`mailto:${email}`}
        className="font-medium text-foreground underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground"
      >
        {email}
      </a>
      <button
        type="button"
        data-print-hide
        aria-label={`Copy ${email}`}
        title="Copy address"
        onClick={() => void copyText(email, "Address copied")}
        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md align-middle text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none max-[767px]:size-11"
      >
        <Copy className="size-3.5" aria-hidden />
      </button>
    </span>
  );
}

function ProcessorsTable() {
  const policyLinks = (name: string, url: string) =>
    name === "Google / GitHub" ? (
      <>
        <ExternalAnchor href={url}>Google</ExternalAnchor> /{" "}
        <ExternalAnchor href={GITHUB_PRIVACY_URL}>GitHub</ExternalAnchor>
      </>
    ) : (
      <ExternalAnchor href={url}>{name}</ExternalAnchor>
    );

  return (
    <div className="my-6">
      {/* Tablet and up: a real table */}
      <div className="hidden overflow-hidden rounded-lg border border-border sm:block" data-testid="processors-table">
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">Services that handle PaperPal data</caption>
          <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-2.5 font-medium">Service</th>
              <th scope="col" className="px-4 py-2.5 font-medium">What it receives</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Why</th>
            </tr>
          </thead>
          <tbody>
            {PROCESSORS.map((p) => (
              <tr key={p.name} className="border-t border-border align-top">
                <td className="px-4 py-3 font-medium">{policyLinks(p.name, p.policyUrl)}</td>
                <td className="px-4 py-3 leading-6 text-foreground/90">{p.receives}</td>
                <td className="px-4 py-3 leading-6 text-muted-foreground">{p.why}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Phones: one small card per service, so nothing scrolls sideways */}
      <ul className="space-y-2.5 sm:hidden" data-testid="processors-cards" aria-label="Services that handle PaperPal data">
        {PROCESSORS.map((p) => (
          <li key={p.name} className="rounded-lg border border-border bg-card px-4 py-3">
            <h3 className="text-[15px] font-medium">{policyLinks(p.name, p.policyUrl)}</h3>
            <dl className="mt-1.5 space-y-1 text-sm leading-6">
              <div>
                <dt className="inline text-muted-foreground">Receives: </dt>
                <dd className="inline text-foreground/90">{p.receives}</dd>
              </div>
              <div>
                <dt className="inline text-muted-foreground">Why: </dt>
                <dd className="inline text-foreground/90">{p.why}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Contents({
  headings,
  active,
  onPick,
  variant,
}: {
  headings: Heading[];
  active: string;
  onPick: (id: string) => void;
  variant: "rail" | "disclosure";
}) {
  return (
    <ul className={cn("text-sm", variant === "rail" ? "space-y-0.5" : "space-y-0.5 py-1")}>
      {headings.map((h) => {
        const current = h.id === active;
        return (
          <li key={h.id}>
            <a
              href={`#${h.id}`}
              aria-current={variant === "rail" && current ? "location" : undefined}
              onClick={(e) => {
                e.preventDefault();
                onPick(h.id);
              }}
              className={cn(
                "block rounded-sm border-l-2 py-1.5 pl-3 pr-2 leading-snug transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring max-[767px]:py-2.5",
                variant === "rail" && current
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {h.text}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export default function PrivacyPage() {
  const { currentUser } = useUser();
  const location = useLocation();
  const scrollRef = useRef<HTMLDivElement>(null);
  useDocumentMeta();

  const markdown = useMemo(() => fillPrivacyTemplate(privacyMarkdown), []);
  const [beforeTable, afterTable = ""] = useMemo(() => markdown.split(PROCESSORS_MARKER), [markdown]);
  const sections = useMemo(() => extractHeadings(markdown), [markdown]);
  const headings = useMemo<Heading[]>(
    () => [{ id: SHORT_VERSION_ID, text: "The short version" }, ...sections],
    [sections],
  );
  const idByText = useMemo(() => new Map(sections.map((h) => [h.text, h.id])), [sections]);

  const [active, setActive] = useState(SHORT_VERSION_ID);
  const [tocOpen, setTocOpen] = useState(false);
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<number | undefined>(undefined);

  const flash = useCallback((id: string) => {
    window.clearTimeout(flashTimer.current);
    setFlashId(id);
    flashTimer.current = window.setTimeout(() => setFlashId(null), 1400);
  }, []);
  useEffect(() => () => window.clearTimeout(flashTimer.current), []);

  const goTo = useCallback(
    (id: string, behavior: ScrollBehavior = domScrollBehavior()) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.scrollIntoView({ behavior, block: "start" });
      window.history.replaceState(window.history.state, "", `#${id}`);
      setActive(id);
      flash(id);
    },
    [flash],
  );

  // Deep links: /privacy#cookies scrolls to that section once it has rendered.
  useEffect(() => {
    const id = decodeURIComponent(location.hash.replace(/^#/, ""));
    if (!id) return;
    const frame = window.requestAnimationFrame(() => goTo(id, "auto"));
    return () => window.cancelAnimationFrame(frame);
  }, [location.hash, goTo]);

  // Scroll-spy: the last heading above the top band is the section being read.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = root.getBoundingClientRect().top;
      let current = headings[0].id;
      for (const h of headings) {
        const el = document.getElementById(h.id);
        if (el && el.getBoundingClientRect().top - top <= SPY_OFFSET_PX) current = h.id;
      }
      if (root.scrollTop + root.clientHeight >= root.scrollHeight - 2) current = headings[headings.length - 1].id;
      setActive(current);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    root.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      root.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [headings]);

  const components: Components = useMemo(
    () => ({
      h2: ({ children }) => {
        const { text, id } = splitHeading(textOf(children));
        const sectionId = id ?? idByText.get(text) ?? slugify(text);
        return (
          <SectionHeading id={sectionId} flashed={flashId === sectionId}>
            {text}
          </SectionHeading>
        );
      },
      p: ({ children }) => <p className="mt-4 text-pretty">{children}</p>,
      strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
      a: ({ href, children }) => {
        if (href?.startsWith("mailto:")) return <MailLink email={href.slice("mailto:".length)} />;
        if (href && /^https?:\/\//.test(href)) return <ExternalAnchor href={href}>{children}</ExternalAnchor>;
        return <a href={href}>{children}</a>;
      },
      ul: ({ children }) => <ul className="mt-4 space-y-3">{children}</ul>,
      li: ({ children }) => (
        <li className="flex gap-2.5">
          <Check className="mt-[0.4rem] size-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0">{children}</span>
        </li>
      ),
      code: ({ children }) => (
        <span className="inline-flex flex-wrap items-center gap-1 align-baseline">
          {textOf(children)
            .split("→")
            .map((part, i, all) => (
              <span key={part} className="inline-flex items-center gap-1">
                <kbd className="rounded border border-border bg-muted/50 px-1.5 py-px font-sans text-xs font-medium text-foreground">
                  {part.trim()}
                </kbd>
                {i < all.length - 1 && (
                  <>
                    <span className="text-muted-foreground" aria-hidden>
                      →
                    </span>
                    <span className="sr-only">, then</span>
                  </>
                )}
              </span>
            ))}
        </span>
      ),
      blockquote: ({ children }) => (
        <aside
          aria-label="Note about AI hosts"
          className="mt-5 rounded-r-md border-l-2 border-primary/60 bg-muted/40 px-4 py-1 [&>p]:mt-2 [&>p:last-child]:mb-2"
        >
          {children}
        </aside>
      ),
      img: () => null,
    }),
    [flashId, idByText],
  );

  const signedIn = Boolean(currentUser);
  const updated = format(parseISO(PRIVACY_LAST_UPDATED), "d MMMM yyyy");

  const renderMarkdown = (text: string) => (
    <Markdown remarkPlugins={[remarkGfm]} skipHtml components={components}>
      {text}
    </Markdown>
  );

  return (
    <div
      ref={scrollRef}
      data-legal-page
      className="relative h-full w-full overflow-y-auto bg-canvas text-foreground"
    >
      <a
        href="#privacy-main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("privacy-main")?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:shadow-md focus:ring-2 focus:ring-ring"
      >
        Skip to content
      </a>

      <header
        data-print-hide
        className="z-20 border-b border-border bg-background/95 backdrop-blur-sm min-[1200px]:sticky min-[1200px]:top-0"
      >
        <div className="mx-auto flex h-14 max-w-[1120px] items-center justify-between gap-3 px-5 sm:px-8">
          <Link
            to="/"
            className="flex items-center gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <PaperPalLogo className="size-7" />
            <span className="text-sm font-semibold tracking-tight text-foreground">PaperPal</span>
          </Link>
          <div className="flex items-center gap-1.5">
            <ThemeToggle className="pp-top-btn inline-flex bg-background/60" />
            <Button asChild variant="ghost" size="sm" className="pp-top-btn h-8 text-sm">
              <Link to={signedIn ? "/library" : "/login"}>{signedIn ? "Back to PaperPal" : "Sign in"}</Link>
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1120px] px-0 sm:px-8 sm:pt-10 sm:pb-12 min-[1200px]:grid min-[1200px]:grid-cols-[220px_minmax(0,calc(68ch+5rem))] min-[1200px]:justify-center min-[1200px]:gap-12">
        <nav aria-label="On this page" data-print-hide className="hidden min-[1200px]:block">
          <div className="sticky top-24">
            <p className="mb-2 pl-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">On this page</p>
            <Contents headings={headings} active={active} onPick={(id) => goTo(id)} variant="rail" />
          </div>
        </nav>

        <main
          id="privacy-main"
          tabIndex={-1}
          className="mx-auto w-full max-w-[calc(68ch+5rem)] bg-background px-5 py-9 text-[15px] leading-7 text-foreground/90 outline-none sm:rounded-xl sm:border sm:border-border sm:px-10 sm:py-12 sm:text-base min-[1200px]:mx-0"
        >
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Legal · Plain language</p>
          <h1 className="mt-2 font-serif text-[2rem] font-normal leading-[1.14] tracking-[-0.02em] text-balance text-foreground sm:text-[2.25rem]">
            Privacy
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Last updated <time dateTime={PRIVACY_LAST_UPDATED}>{updated}</time>
          </p>

          {/* Contents for phones and tablets */}
          <div data-print-hide className="mt-6 rounded-lg border border-border min-[1200px]:hidden">
            <button
              type="button"
              aria-expanded={tocOpen}
              aria-controls="privacy-contents"
              onClick={() => setTocOpen((open) => !open)}
              className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-4 text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              On this page
              <ChevronDown
                className={cn("size-4 text-muted-foreground transition-transform", tocOpen && "rotate-180")}
                aria-hidden
              />
            </button>
            {tocOpen && (
              <nav id="privacy-contents" aria-label="On this page" className="border-t border-border px-1 pb-1">
                <Contents
                  headings={headings}
                  active={active}
                  onPick={(id) => {
                    setTocOpen(false);
                    goTo(id);
                  }}
                  variant="disclosure"
                />
              </nav>
            )}
          </div>

          <p className="mt-7 text-pretty">
            PaperPal is a research library built and run by Nazeef Tawfeeq as a personal portfolio
            project. This page explains, in plain language, what PaperPal keeps about you, who else
            handles it, and how to remove it. There are no ads, no trackers, and nothing is sold.
          </p>

          <section aria-labelledby={SHORT_VERSION_ID} className="mt-8 rounded-xl border border-border bg-card p-5 sm:p-6">
            <SectionHeading id={SHORT_VERSION_ID} flashed={flashId === SHORT_VERSION_ID} className="mt-0">
              The short version
            </SectionHeading>
            <ul className="mt-4 space-y-3.5">
              {SHORT_VERSION.map(({ icon: Icon, lead, text }) => (
                <li key={lead} className="flex gap-3">
                  <Icon className="mt-[0.35rem] size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 text-pretty">
                    <strong className="font-semibold text-foreground">{lead}</strong> {text}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          {renderMarkdown(beforeTable)}
          <ProcessorsTable />
          {renderMarkdown(afterTable)}
        </main>
      </div>

      <footer data-print-hide className="border-t border-border bg-background">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-5 text-xs text-muted-foreground sm:px-8">
          <span>© 2026 PaperPal</span>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <ExternalAnchor href={GITHUB_REPO_URL} className="text-xs font-medium text-foreground/80 no-underline">
              View source on GitHub
            </ExternalAnchor>
            <a
              href={`mailto:${CONTACT_EMAIL}`}
              className="font-medium text-foreground/80 transition-colors hover:text-foreground"
            >
              {CONTACT_EMAIL}
            </a>
            <button
              type="button"
              onClick={() => {
                scrollRef.current?.scrollTo({ top: 0, behavior: domScrollBehavior() });
                document.getElementById("privacy-main")?.focus({ preventScroll: true });
              }}
              className="cursor-pointer font-medium text-foreground/80 transition-colors hover:text-foreground"
            >
              Back to top
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
