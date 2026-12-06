## What PaperPal keeps {#what-paperpal-keeps}

**Your account.** Your name, email address and username, the picture link and basic profile your sign-in provider shares, and which provider you used. You can change your display name in Settings.

**What you create.** The PDFs you upload and what PaperPal derives from them (the text, a summary, key terms, citation details and a search index); your folders, highlights and other annotations, comments, tags and colour labels; your notebook pages; your place in each paper; your AI conversations, with the passages they cite; and articles you save with the Chrome extension (their address, title, citation details, formatted text, summary and search index).

**Usage counts.** For each AI request, upload and scan, a record of when it happened, what kind it was, which model ran it and how big it was, so daily limits and costs can be enforced. These records don’t contain your text.

**What it doesn’t keep.** Passwords, payment details, your location, your contacts, or your voice recordings (they’re transcribed and discarded).

## How it’s used {#how-its-used}

Only to run PaperPal for you: to show your library, process your papers, answer your questions, keep the service within its limits, and fix things that break. Your data isn’t sold, isn’t used for advertising, and PaperPal doesn’t train AI models on it.

## Who else handles it {#who-else-handles-it}

PaperPal relies on a few services. Each gets only what it needs. The app itself runs on a server operated by the developer; it holds no files or database of its own.

<!-- processors -->

> PaperPal only uses AI hosts that say they don’t store prompts or train on them. Among those, OpenRouter picks the cheapest one for each request. Still, avoid uploading papers you’re not allowed to share.

## Sharing with other people {#sharing}

When you share a paper or folder (including any articles inside it), the people you share it with can see it, and they see your display name. To share, you type their exact email; nobody can browse other users. The demo account is shared by everyone who clicks “Try the demo” and resets every night, so don’t put anything personal in it.

## Cookies and browser storage {#cookies}

PaperPal sets two cookies: one keeps you signed in, the other protects your requests from forgery. It also remembers a few preferences in your browser (theme, panel sizes, how you sort your library, its row density and which folders you keep open, your AI library cross-check toggle, your upload list, and whether you’ve seen the interactive guide). There are no analytics, advertising or third-party cookies. {{turnstile}}

## The Chrome extension {#chrome-extension}

The extension stores your sign-in token, cached profile name, and a few local preferences in `chrome.storage.local` (theme, last chosen folder, in-page button mode, sites where you hid the button, and your library cross-check toggle). It also keeps a short-lived, memory-only cache of your library index, quota counts and pending right-click actions in `chrome.storage.session` (cleared when Chrome closes).

Browsing the web or opening the side panel never saves a page or sends its content to PaperPal. Page details and text (or a PDF you capture) are only sent when you explicitly save a paper or article, or ask a question about the page—and questions on unsaved pages are answered without saving them to your library. If a publisher PDF you try to save is paywalled and the page has a DOI, PaperPal asks Unpaywall (using only the public DOI, never your account or IP address) whether a legal open-access PDF exists so your browser can capture it. Disconnect the extension from its Settings menu, or revoke its token anytime in PaperPal's Settings → Extension.

## How long things are kept {#retention}

Everything stays until you delete it. Export files are deleted within an hour. The demo library resets nightly. Weekly database backups are kept for four weeks, so deleted data disappears from backups within about a month. Usage counts are kept after you delete your account, with your identity removed. Your IP address is used only in short-lived rate-limit counters, and server logs are rotated within days.

## Your choices {#your-choices}

- **Change your name:** `Settings → Profile`.
- **Delete a paper, note or conversation:** at any time, from where it lives.
- **Take your work with you:** download annotated PDFs, and copy or download notebook pages as Markdown.
- **Delete your account:** `Settings → Delete account` removes your account and everything you created, straight away.
- **Anything else** (a copy of your data, a correction, a question): email [{{contact}}](mailto:{{contact}}).

## Security {#security}

Every connection is encrypted. Files are stored privately and opened through links that expire after an hour. The server accepts no incoming connections from the internet. Still, PaperPal is a one-person project, so please don’t upload documents that would cause harm if exposed.

## Children {#children}

PaperPal isn’t intended for children under 13.

## Changes {#changes}

If this page changes, the date at the top changes too. The full history is public on GitHub.

## Contact {#contact}

Questions or requests: [{{contact}}](mailto:{{contact}}).
