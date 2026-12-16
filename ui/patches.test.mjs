// The patches of mogh_auth_client and mogh_ui (patches/, applied by
// patch-package after an install) for an app served under a base path:
// `/komodo`, the content of the `base-path` meta tag Core adds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MoghAuthClient, basePath, withoutBasePath } from "mogh_auth_client";
// Not exported by the package: the module is loaded by its path.
import { addAccountPath } from "./node_modules/mogh_ui/dist/auth/accounts.js";

const ORIGIN = "https://example.com";

/** Runs `run` on the page at `path`, returns where it navigated to. */
function onPage({ path, base }, run) {
  const url = new URL(path, ORIGIN);
  let navigated;
  globalThis.location = {
    href: url.href,
    origin: url.origin,
    pathname: url.pathname,
    search: url.search,
    hash: url.hash,
    replace: (to) => (navigated = to),
  };
  globalThis.document = {
    querySelector: (selector) =>
      base !== undefined && selector === 'meta[name="base-path"]'
        ? { getAttribute: (name) => (name === "content" ? base : null) }
        : null,
  };
  try {
    run();
  } finally {
    delete globalThis.location;
    delete globalThis.document;
  }
  return navigated;
}

test("the base path is the meta tag's, or none", () => {
  assert.equal(basePath(), "", "outside of a page");
  onPage({ path: "/" }, () => assert.equal(basePath(), ""));
  onPage({ path: "/komodo/", base: "/komodo" }, () =>
    assert.equal(basePath(), "/komodo"),
  );
});

test("the base path is only taken off a path under it", () => {
  onPage({ path: "/komodo/", base: "/komodo" }, () => {
    for (const [path, expected] of [
      ["/komodo", "/"],
      ["/komodo/", "/"],
      ["/komodo/stacks", "/stacks"],
      ["/komodo/komodo", "/komodo"],
      ["/komodo-old", "/komodo-old"],
      ["/komodo-old/stacks", "/komodo-old/stacks"],
      ["/stacks", "/stacks"],
    ]) {
      assert.equal(withoutBasePath(path), expected, path);
    }
  });
  onPage({ path: "/komodo/stacks" }, () =>
    assert.equal(withoutBasePath("/komodo/stacks"), "/komodo/stacks"),
  );
});

/** Where an external login started on the page returns to. */
function externalLoginReturn(page) {
  const to = onPage(page, () =>
    MoghAuthClient(`${ORIGIN}${page.base ?? ""}/auth`).externalLogin("dex"),
  );
  const url = new URL(to);
  assert.equal(url.pathname, `${page.base ?? ""}/auth/external/dex/login`);
  return url.searchParams.get("redirect");
}

test("an external login returns to the page it came from", () => {
  for (const base of [undefined, "/komodo"]) {
    const at = base ?? "";
    for (const [path, expected] of [
      // From the login page: its `backto`, which has no base path.
      ["/login?backto=%2Fstacks%3Fa%3D1", "/stacks?a=1"],
      ["/login/?backto=%2Fstacks", "/stacks"],
      ["/login", "/"],
      ["/login?backto=%2F%2Fevil.example", "/"],
      // From any other page: that page.
      ["/stacks?a=1#b", "/stacks?a=1#b"],
      ["/login-providers/x", "/login-providers/x"],
    ]) {
      assert.equal(
        externalLoginReturn({ path: at + path, base }),
        ORIGIN + at + expected,
        at + path,
      );
    }
  }
});

test("adding an account returns to the page, without the base path", () => {
  const backto = (page) => {
    let path;
    onPage(page, () => (path = addAccountPath()));
    const url = new URL(path, ORIGIN);
    // For the router, which adds the base path.
    assert.equal(url.pathname, "/login");
    assert.equal(url.searchParams.get("disableAutoLogin"), "true");
    return url.searchParams.get("backto");
  };
  assert.equal(backto({ path: "/servers?a=1#b" }), "/servers?a=1#b");
  assert.equal(
    backto({ path: "/komodo/servers?a=1#b", base: "/komodo" }),
    "/servers?a=1#b",
  );
  assert.equal(
    backto({ path: "/komodo-old/stacks", base: "/komodo" }),
    "/komodo-old/stacks",
  );
});
