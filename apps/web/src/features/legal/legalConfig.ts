/**
 * What the privacy page states that isn't prose: the date, the contact address, the services
 * that handle data, and "the short version". Keep it true (AGENTS.md, "Privacy page"): a change
 * that adds a service, sends it new data, adds a cookie or localStorage key, or changes how long
 * something is kept updates this file or `privacy.md`, and `PRIVACY_LAST_UPDATED`, in the same change.
 */
import { EyeOff, Lock, LogIn, Sparkles, Trash2, type LucideIcon } from "lucide-react";

/** ISO date shown as "Last updated …". */
export const PRIVACY_LAST_UPDATED = "2026-12-06";

export const CONTACT_EMAIL = (import.meta.env.VITE_CONTACT_EMAIL || "hello@nazeef.dev").trim();

export { GITHUB_REPO_URL } from "../../lib/links";

/** The demo button shows a Cloudflare Turnstile check only when a site key is configured. */
export const TURNSTILE_ENABLED = Boolean((import.meta.env.VITE_TURNSTILE_SITE_KEY || "").trim());

export const CANONICAL_URL = "https://paperpal.nazeef.dev/privacy";

export const PAGE_DESCRIPTION = "How PaperPal handles your data, in plain language.";

export interface Processor {
  name: string;
  receives: string;
  why: string;
  policyUrl: string;
}

export const PROCESSORS: Processor[] = [
  {
    name: "Cloudflare",
    receives: "Every request (including your IP address); stored PDFs",
    why: "Hosting, HTTPS, file storage",
    policyUrl: "https://www.cloudflare.com/privacypolicy/",
  },
  {
    name: "Neon",
    receives: "The database: your account and everything you create",
    why: "Database (Singapore)",
    policyUrl: "https://neon.com/privacy-policy",
  },
  {
    name: "OpenRouter and the model host it chooses",
    receives: "Passages from your papers, your questions, page text for summaries",
    why: "Summaries, answers, search",
    policyUrl: "https://openrouter.ai/privacy",
  },
  {
    name: "Groq",
    receives: "Your voice question (up to 30 seconds)",
    why: "Speech to text",
    policyUrl: "https://groq.com/privacy-policy/",
  },
  {
    name: "Sentry",
    receives: "Error reports, without your name, email or IP address",
    why: "Finding and fixing bugs (stored in the EU)",
    policyUrl: "https://sentry.io/privacy/",
  },
  {
    name: "Unpaywall (OurResearch)",
    receives: "Public paper DOIs only (no account or IP data)",
    why: "Open-access PDF lookup when a publisher PDF is paywalled",
    policyUrl: "https://unpaywall.org/legal/privacy",
  },
  {
    name: "Google / GitHub",
    receives: "That you signed in to PaperPal",
    why: "Sign-in",
    policyUrl: "https://policies.google.com/privacy",
  },
];

/** GitHub's policy, linked next to Google's in the last row. */
export const GITHUB_PRIVACY_URL =
  "https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement";

export interface ShortVersionItem {
  icon: LucideIcon;
  lead: string;
  text: string;
}

export const SHORT_VERSION: ShortVersionItem[] = [
  {
    icon: LogIn,
    lead: "Sign-in only through Google or GitHub.",
    text: "PaperPal gets your name, email and profile picture link. It never sees a password.",
  },
  {
    icon: Lock,
    lead: "Your library is private",
    text: "unless you share something, and then only with people whose exact email you enter.",
  },
  {
    icon: Sparkles,
    lead: "AI features send text to AI services.",
    text: "To summarise papers and answer questions, the relevant passages go to OpenRouter and a model host that doesn’t store or train on them; voice questions go to Groq.",
  },
  {
    icon: EyeOff,
    lead: "No tracking.",
    text: "Only the cookies that keep you signed in and protect your account.",
  },
  {
    icon: Trash2,
    lead: "Delete everything, any time:",
    text: "Settings → Delete account.",
  },
];

/** Fill the `{{…}}` placeholders in `privacy.md`. */
export function fillPrivacyTemplate(markdown: string): string {
  return markdown
    .replaceAll("{{contact}}", CONTACT_EMAIL)
    .replaceAll(
      "{{turnstile}}",
      TURNSTILE_ENABLED ? "The demo button may show a Cloudflare check to stop bots." : "",
    );
}
