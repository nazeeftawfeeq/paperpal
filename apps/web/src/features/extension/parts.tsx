import { useState } from "react";
import { Check, Copy, Download, ExternalLink } from "lucide-react";

import { Button } from "../../components/ui/button";
import { EXTENSION_RELEASES_URL } from "../../lib/links";
import { cn } from "../../lib/utils";

const INSTALL_STEPS = [
  "Unzip the download.",
  "Open chrome://extensions and turn on Developer mode.",
  "Click Load unpacked and pick the unzipped folder.",
] as const;

/** Where to get the extension: a zip on GitHub Releases, loaded unpacked (no Chrome Web Store). */
export function InstallSteps({
  afterInstall,
  className,
}: {
  afterInstall?: string;
  className?: string;
}) {
  return (
    <section
      aria-label="Install the Chrome extension"
      data-testid="install-extension-card"
      className={cn("rounded-lg border border-border bg-muted/35 px-3 py-2.5", className)}
    >
      <a
        href={EXTENSION_RELEASES_URL}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="install-extension-download"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground underline-offset-4 transition-colors hover:text-primary hover:underline"
      >
        <Download className="size-3.5" aria-hidden="true" />
        <span>Download the latest release zip</span>
        <ExternalLink className="size-3 opacity-70" aria-hidden="true" />
        <span className="sr-only"> (opens GitHub Releases in a new tab)</span>
      </a>
      <ol className="mt-2 space-y-1 text-xs leading-relaxed text-muted-foreground">
        {INSTALL_STEPS.map((step, i) => (
          <li key={step} className="flex gap-2">
            <span
              aria-hidden="true"
              className="mt-px inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-background text-[10px] font-semibold tabular-nums text-foreground ring-1 ring-border"
            >
              {i + 1}
            </span>
            <span>
              <span className="sr-only">{`Step ${i + 1}: `}</span>
              {step}
            </span>
          </li>
        ))}
      </ol>
      {afterInstall && (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{afterInstall}</p>
      )}
    </section>
  );
}

/** The one-time token, for when the extension in this browser couldn't be reached. */
export function ManualTokenBox({ token }: { token: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard permission denied */
    }
  };
  return (
    <div data-testid="manual-token" className="rounded-lg border border-border bg-muted/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">One-time extension token</span>
        <Button type="button" variant="outline" size="sm" onClick={copy} className="h-7 px-2.5 text-xs">
          {copied ? <Check className="size-3.5 text-primary" /> : <Copy className="size-3.5" />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </Button>
      </div>
      <code className="mt-2 block break-all rounded-md border border-border bg-background px-2.5 py-2 font-mono text-[11px] leading-relaxed text-foreground">
        {token}
      </code>
      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
        Paste it into the extension&apos;s popup or side panel. It won&apos;t be shown again.
      </p>
    </div>
  );
}
