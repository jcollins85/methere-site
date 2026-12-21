// The share page (src/s/index.html): what someone sees when a friend's
// MetHere share link opens in a browser instead of the app.
//
// Run with:  node --test tests/*.test.mjs
// (Node's built-in test runner: the site has no dependencies and no build
// step for tests. Nothing here is deployed: build.js copies src/ and its
// STATIC list into dist/, never tests/.)
//
// WHAT IT CHECKS: the page's own inline script, read straight out of the HTML
// and run in a sandbox (node:vm) against a stand-in page, so the code tested
// is exactly the code shipped. Plus the static HTML itself.
//
// The page (decided 2026-12-21): each tap does ONE thing, no timers.
//   - The main button is a plain App Store link, in the HTML.
//   - A smaller "Already have MetHere?" link hands the share to the app.
//     It starts hidden with no href; on load the script works out the app
//     link (methereOpenHref, pure) and, only when the page holds a share,
//     sets the href and shows it:
//        /s/<id>#k=<key>  -> methere://share-link?id=<id>&k=<key>   (3.0 link)
//        /s/<id>          -> methere://share-link?id=<id>           (2.0.3 link, or no key)
//        /s/#<data>       -> methere://share?data=<data>            (old data links)
//        anything else    -> no share (methereOpenHref returns the App Store link)
//     with the same recovery as the app (utils/shareLink.ts parseShareLink):
//     a "#" that arrived as "%23" in the path, and "k%3D" for "k=".
// The key never leaves the browser: the page only builds a link to the app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, "..");
const html = readFileSync(join(site, "src", "s", "index.html"), "utf8");

/**
 * The page as build.js ships it: the shared header and footer partials
 * dropped in where the page has <!-- HEADER --> / <!-- FOOTER -->. Same
 * plain string replace as build.js, so the checks below also cover what the
 * partials bring onto this page.
 */
const builtHtml = html
  .replace("<!-- HEADER -->", readFileSync(join(site, "_partials", "header.html"), "utf8"))
  .replace("<!-- FOOTER -->", readFileSync(join(site, "_partials", "footer.html"), "utf8"));

const APP_STORE = "https://apps.apple.com/app/methere/id6757836312";
const ID = "AbCdEfGhIjKlMnOpQrSt";
const KEY = "q2Kz0x-_c3VwZXJzZWNyZXRrZXlub3RyZWFsMTIzNDU";

/** The page's script: the inline <script id="share-open-link">. */
function pageScript() {
  const named = html.match(/<script id="share-open-link">([\s\S]*?)<\/script>/);
  assert.ok(named, 'no <script id="share-open-link"> on the share page');
  return named[1];
}

/** The opening tag of the element with this id, as written in the HTML. */
function openingTag(id) {
  const tag = html.match(new RegExp(`<[a-z]+\\s[^>]*\\bid="${id}"[^>]*>`));
  assert.ok(tag, `no #${id} on the share page`);
  return tag[0];
}

/**
 * Runs the page script against a stand-in page: a location, and a document
 * whose only element is the "Already have MetHere?" link, starting as the
 * HTML writes it (hidden, no href). Returns the link, the ids the script
 * asked for, and the sandbox (its globals hold the script's functions).
 */
function runPage({ pathname = "/s/", hash = "" } = {}) {
  const startTag = openingTag("share-open-app");
  const attributes = new Map();
  const link = {
    hidden: /\shidden(\s|>|=)/.test(startTag),
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.has(name) ? attributes.get(name) : null; },
  };
  const asked = [];
  const sandbox = {
    window: { location: { pathname, hash } },
    document: {
      getElementById(id) {
        asked.push(id);
        return id === "share-open-app" ? link : null;
      },
    },
  };
  vm.runInNewContext(pageScript(), sandbox);
  return { link, asked, sandbox };
}

/** methereOpenHref, the pure part, straight from the page's script. */
function hrefFor(pathname, hash = "") {
  return runPage().sandbox.methereOpenHref(pathname, hash);
}

// ── 1. The app link (pure) ──────────────────────────────────────────────────

test("a 3.0 link: the id and the key go to the app", () => {
  assert.equal(hrefFor(`/s/${ID}`, `#k=${KEY}`), `methere://share-link?id=${ID}&k=${KEY}`);
});

test("a link without a key (2.0.3, or the key lost): the id alone goes to the app", () => {
  assert.equal(hrefFor(`/s/${ID}`), `methere://share-link?id=${ID}`);
  assert.equal(hrefFor(`/s/${ID}`, "#"), `methere://share-link?id=${ID}`);
});

test("a trailing slash after the id is fine", () => {
  assert.equal(hrefFor(`/s/${ID}/`, `#k=${KEY}`), `methere://share-link?id=${ID}&k=${KEY}`);
});

test("a percent-encoded key is decoded; a key with characters a key cannot have is left out", () => {
  const encoded = KEY.replace(/-/g, "%2D").replace(/_/g, "%5F");
  assert.equal(hrefFor(`/s/${ID}`, `#k=${encoded}`), `methere://share-link?id=${ID}&k=${KEY}`);
  assert.equal(hrefFor(`/s/${ID}`, "#k=<script>"), `methere://share-link?id=${ID}`);
  assert.equal(hrefFor(`/s/${ID}`, "#k=%E0%A4%A"), `methere://share-link?id=${ID}`);
});

test("the key is found among other fragment parameters", () => {
  assert.equal(hrefFor(`/s/${ID}`, `#x=1&k=${KEY}`), `methere://share-link?id=${ID}&k=${KEY}`);
});

test("same recovery as the app: a '#' that arrived as %23 in the path", () => {
  assert.equal(hrefFor(`/s/${ID}%23k=${KEY}`), `methere://share-link?id=${ID}&k=${KEY}`);
  assert.equal(hrefFor(`/s/${ID}%23K=nope`), `methere://share-link?id=${ID}`);
  assert.equal(hrefFor(`/s/${ID}%2fx%23k=${KEY}`), APP_STORE);
  // "k%3d": lowercase hex for "=", as some apps write it.
  assert.equal(hrefFor(`/s/${ID}%23k%3d${KEY}`), `methere://share-link?id=${ID}&k=${KEY}`);
});

test("same recovery as the app: 'k=' that arrived as 'k%3D', in the fragment or the path", () => {
  assert.equal(hrefFor(`/s/${ID}`, `#k%3D${KEY}`), `methere://share-link?id=${ID}&k=${KEY}`);
  assert.equal(hrefFor(`/s/${ID}%23k%3D${KEY}`), `methere://share-link?id=${ID}&k=${KEY}`);
  assert.equal(hrefFor(`/s/${ID}`, `#x%3D1%26k%3D${KEY}`), `methere://share-link?id=${ID}&k=${KEY}`);
});

test("old data-in-fragment links keep working as before", () => {
  const data = "eyJ2ZXJzaW9uIjoxLCJ0eXBlIjoic2hhcmUifQ";
  assert.equal(hrefFor("/s/", `#${data}`), `methere://share?data=${data}`);
  assert.equal(hrefFor("/s", `#${data}`), `methere://share?data=${data}`);
});

test("no id and no old data: the App Store, as before", () => {
  assert.equal(hrefFor("/s/"), APP_STORE);
  assert.equal(hrefFor("/s"), APP_STORE);
  assert.equal(hrefFor("/s/", `#k=${KEY}`), APP_STORE);
  // An encoded key with no id is not old data (old data is base64url only).
  assert.equal(hrefFor("/s/", `#k%3D${KEY}`), APP_STORE);
});

test("an id with characters a share id cannot have is not handed to the app", () => {
  assert.equal(hrefFor("/s/abc-def"), APP_STORE);
  assert.equal(hrefFor("/s/abc/def"), APP_STORE);
  assert.equal(hrefFor(`/s/${"a".repeat(65)}`), APP_STORE);
});

// ── 2. The "Already have MetHere?" link (the script on a stand-in page) ─────

test("in the HTML (so also without JavaScript) the link is hidden and points nowhere", () => {
  const tag = openingTag("share-open-app");
  assert.match(tag, /\shidden(\s|>|=)/, "the link must start hidden");
  assert.doesNotMatch(tag, /\shref=/, "the link must have no href until the script sets one");
});

test("no share on the page: the link stays hidden, with no href", () => {
  for (const [pathname, hash] of [
    ["/s/", ""],
    ["/s", ""],
    ["/s/", `#k=${KEY}`],
    ["/s/abc-def", ""],
    [`/s/${ID}%2fx%23k=${KEY}`, ""],
  ]) {
    const { link } = runPage({ pathname, hash });
    assert.equal(link.hidden, true, `${pathname}${hash}: the link should stay hidden`);
    assert.equal(link.getAttribute("href"), null, `${pathname}${hash}: the link should have no href`);
  }
});

test("a 3.0 share: the link shows, pointing at the app with the id and the key", () => {
  const { link } = runPage({ pathname: `/s/${ID}`, hash: `#k=${KEY}` });
  assert.equal(link.hidden, false);
  assert.equal(link.getAttribute("href"), `methere://share-link?id=${ID}&k=${KEY}`);
});

test("a 2.0.3 share (no key): the link shows, pointing at the app with the id", () => {
  const { link } = runPage({ pathname: `/s/${ID}` });
  assert.equal(link.hidden, false);
  assert.equal(link.getAttribute("href"), `methere://share-link?id=${ID}`);
});

test("an old data share: the link shows, pointing at the app's old share address", () => {
  const data = "eyJ2ZXJzaW9uIjoxLCJ0eXBlIjoic2hhcmUifQ";
  const { link } = runPage({ pathname: "/s/", hash: `#${data}` });
  assert.equal(link.hidden, false);
  assert.equal(link.getAttribute("href"), `methere://share?data=${data}`);
});

test("the script looks up that one link and nothing else", () => {
  const { asked } = runPage({ pathname: `/s/${ID}`, hash: `#k=${KEY}` });
  assert.deepEqual(asked, ["share-open-app"]);
});

// ── 3. The page itself ──────────────────────────────────────────────────────

test("the main button is a plain App Store link in the HTML", () => {
  const tag = openingTag("share-get-app");
  assert.match(tag, /^<a\s/, "the main button must be a link");
  assert.ok(tag.includes(`href="${APP_STORE}"`), `the main button must link to ${APP_STORE}`);
  // The script never touches it: what the HTML says is what a tap does.
  assert.ok(!pageScript().includes("share-get-app"), "the script must not touch the main button");
});

test("no timers, no page-visibility tricks: each tap does one thing", () => {
  for (const banned of ["setTimeout", "setInterval", "requestAnimationFrame", "visibilitychange", "visibilityState", "pagehide", "addEventListener", "onclick"]) {
    assert.ok(!builtHtml.includes(banned), `the share page must not contain ${banned}`);
  }
});

test("the page makes no requests from script, loads no outside script, and stores nothing", () => {
  // Every <script> on the shipped page (its own, plus the header partial's
  // nav highlighter) is inline: no site.js (it carries the site's analytics),
  // nothing from another host.
  const scriptTags = builtHtml.match(/<script\b[^>]*>/g) || [];
  for (const tag of scriptTags) {
    assert.ok(!/\ssrc=/.test(tag), `the share page must not load a script file: ${tag}`);
  }
  const inlineScripts = [...builtHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n");
  for (const banned of [
    "fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket", "EventSource", "import(",
    "navigator.", "localStorage", "sessionStorage", "indexedDB", "document.cookie",
    "createElement", "new Image", "iframe", ".src", "window.open",
    "location.href", "location.assign", "location.replace", "gtag", "dataLayer",
  ]) {
    assert.ok(!inlineScripts.includes(banned), `the share page's scripts must not use ${banned}`);
  }
});

test("every local URL on the shipped page resolves outside /s/ (where the rewrite would serve this page instead)", () => {
  // The page lives at /s/<anything>, and Firebase answers ANY /s/** request
  // with this HTML. So a relative "./brand/x.svg" from the header partial
  // would come back as HTML, not the image. <base href="/"> fixes that; this
  // checks it is there, comes before any other URL, and covers everything.
  // Comments are dropped first: the page's own comments quote the tag.
  const markup = builtHtml.replace(/<!--[\s\S]*?-->/g, "");
  const head = markup.slice(0, markup.indexOf("</head>"));
  const base = head.search(/<base\s+href="\/"\s*\/?>/);
  assert.ok(base !== -1, 'the share page needs <base href="/">');
  assert.equal((head.match(/<base\b/g) || []).length, 1, "the share page must have exactly one <base>");
  // The first URL in <head> must be the <base> tag's own href.
  const firstUrl = head.search(/\s(href|src)=/);
  assert.ok(firstUrl > base && firstUrl < head.indexOf(">", base),
    '<base href="/"> must come before any other URL in <head>');

  // Resolve every URL the way a browser would: against the page's real
  // <base> (read from the markup, not assumed).
  const pageUrl = `https://methere.app/s/${ID}`;
  const baseTag = head.match(/<base\s+href="([^"]*)"/);
  const baseUrl = baseTag ? new URL(baseTag[1], pageUrl) : new URL(pageUrl);
  const urls = [...markup.matchAll(/\s(?:href|src)="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(urls.length > 10, "expected the header and footer URLs to be found");
  for (const raw of urls) {
    const url = new URL(raw, baseUrl);
    if (url.origin !== "https://methere.app") continue; // App Store, Apple badge, X, mailto, methere://
    assert.ok(!url.pathname.startsWith("/s/"), `${raw} resolves to ${url.pathname}, inside /s/`);
  }
});
