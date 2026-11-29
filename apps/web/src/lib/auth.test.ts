import { describe, expect, it } from "vitest";
import {
  canReadApiCsrfCookie,
  displayName,
  isCsrfFailure,
  isDemoUser,
  isUnsafeMethod,
  loginErrorMessage,
  loginRedirectUrl,
  parseCookie,
  resolveApiOrigin,
  safeNextPath,
  userInitials,
} from "./auth";

describe("parseCookie", () => {
  it("extracts an exact cookie by name and decodes URI components", () => {
    expect(parseCookie("foo=1; csrftoken=abc%2B123; bar=2", "csrftoken")).toBe("abc+123");
    expect(parseCookie("my_csrftoken=wrong; csrftoken=right", "csrftoken")).toBe("right");
    expect(parseCookie("sessionid=only", "csrftoken")).toBeNull();
    expect(parseCookie("", "csrftoken")).toBeNull();
  });
});

describe("isUnsafeMethod", () => {
  it("treats GET/HEAD/OPTIONS/TRACE as safe and mutating verbs as unsafe", () => {
    expect(isUnsafeMethod("get")).toBe(false);
    expect(isUnsafeMethod("HEAD")).toBe(false);
    expect(isUnsafeMethod("OPTIONS")).toBe(false);
    expect(isUnsafeMethod(undefined)).toBe(false);
    expect(isUnsafeMethod("post")).toBe(true);
    expect(isUnsafeMethod("PUT")).toBe(true);
    expect(isUnsafeMethod("PATCH")).toBe(true);
    expect(isUnsafeMethod("DELETE")).toBe(true);
  });
});

describe("resolveApiOrigin", () => {
  it("returns empty string for relative proxy paths and origin for absolute URLs", () => {
    expect(resolveApiOrigin("/api/v1")).toBe("");
    expect(resolveApiOrigin("https://paperpal-api.example.com/api/v1")).toBe(
      "https://paperpal-api.example.com",
    );
    expect(resolveApiOrigin("http://localhost:8000/api/v1")).toBe("http://localhost:8000");
  });
});

describe("canReadApiCsrfCookie", () => {
  it("reads the cookie only when the API shares the page's origin", () => {
    expect(canReadApiCsrfCookie("/api/v1", "http://localhost:5173")).toBe(true);
    expect(canReadApiCsrfCookie("https://paperpal.example.com/api/v1", "https://paperpal.example.com")).toBe(true);
    // Another host of the same site: its cookies are host-only, and a readable csrftoken is someone else's.
    expect(canReadApiCsrfCookie("https://paperpal-api.example.com/api/v1", "https://paperpal.example.com")).toBe(false);
    expect(canReadApiCsrfCookie("http://localhost:8000/api/v1", "http://localhost:5173")).toBe(false);
  });
});

describe("isCsrfFailure", () => {
  it("recognises DRF's CSRF 403s and nothing else", () => {
    expect(isCsrfFailure(403, { detail: "CSRF Failed: CSRF token missing." })).toBe(true);
    expect(isCsrfFailure(403, { detail: "CSRF Failed: CSRF token from the 'X-Csrftoken' HTTP header incorrect." })).toBe(true);
    expect(isCsrfFailure(403, { detail: "You do not have permission to perform this action." })).toBe(false);
    expect(isCsrfFailure(401, { detail: "CSRF Failed: CSRF token missing." })).toBe(false);
    expect(isCsrfFailure(403, "CSRF Failed")).toBe(false);
    expect(isCsrfFailure(undefined, null)).toBe(false);
  });
});

describe("safeNextPath & loginRedirectUrl", () => {
  it("accepts internal paths and rejects open redirects or /login loops", () => {
    expect(safeNextPath("/connect-extension")).toBe("/connect-extension");
    expect(safeNextPath("/doc/42?page=3#top")).toBe("/doc/42?page=3#top");
    expect(safeNextPath("https://evil.example/phish")).toBe("/library");
    expect(safeNextPath("//evil.example/phish")).toBe("/library");
    expect(safeNextPath("/\\evil.example")).toBe("/library");
    expect(safeNextPath("/login")).toBe("/library");
    expect(safeNextPath("/login?error=social")).toBe("/library");
    expect(safeNextPath("/doc/1\r\nSet-Cookie: a=b")).toBe("/library");
    expect(safeNextPath(null)).toBe("/library");
  });

  it("builds login redirect URLs preserving meaningful deep links", () => {
    expect(loginRedirectUrl("/library")).toBe("/login");
    expect(loginRedirectUrl("/")).toBe("/login");
    expect(loginRedirectUrl("/connect-extension")).toBe("/login?next=%2Fconnect-extension");
    expect(loginRedirectUrl("/doc/7", "?page=2")).toBe("/login?next=%2Fdoc%2F7%3Fpage%3D2");
  });
});

describe("loginErrorMessage", () => {
  it("maps known OAuth callback errors to helpful messages", () => {
    expect(loginErrorMessage(null)).toBeNull();
    expect(loginErrorMessage("unverified_email")).toContain("verified email");
    expect(loginErrorMessage("social")).toContain("provider");
    expect(loginErrorMessage("access_denied")).toContain("cancelled");
    expect(loginErrorMessage("unknown_code")).toContain("try again");
  });
});

describe("user helpers", () => {
  it("identifies the demo account and formats display names & initials", () => {
    expect(isDemoUser({ username: "demo" })).toBe(true);
    expect(isDemoUser({ username: "alice" })).toBe(false);
    expect(isDemoUser(null)).toBe(false);

    expect(displayName({ username: "ada", first_name: "Ada", last_name: "Lovelace" })).toBe(
      "Ada Lovelace",
    );
    expect(displayName({ username: "ada", first_name: "Ada" })).toBe("Ada");
    expect(displayName({ username: "ada" })).toBe("ada");
    expect(displayName(null)).toBe("User");

    expect(userInitials("Ada Lovelace")).toBe("AL");
    expect(userInitials("ada")).toBe("AD");
    expect(userInitials("")).toBe("U");
  });
});
