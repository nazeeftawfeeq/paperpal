/** Public links shared by the landing page, the library, the guide and the privacy page. */

export const GITHUB_REPO_URL = (
  import.meta.env.VITE_GITHUB_REPO_URL || "https://github.com/nazeeftawfeeq/paperpal"
).trim();

/** The Chrome extension ships as a zip on GitHub Releases (not the Chrome Web Store). */
export const EXTENSION_RELEASES_URL = `${GITHUB_REPO_URL}/releases/latest`;
