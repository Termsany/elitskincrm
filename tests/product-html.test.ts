import { describe, expect, it } from "vitest";
import { HTML_MAX, checkHtmlUpload, htmlServeHeaders, withSandboxShim } from "@/lib/product-html";

const b = (s: string) => Buffer.from(s, "utf8");
const page = `<!doctype html><html><head><title> عرض  المنتج </title></head><body><h1>مرحبا</h1></body></html>`;

describe("checkHtmlUpload", () => {
  it("accepts .html and .htm with real HTML", () => {
    const r = checkHtmlUpload("offer.html", b(page));
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.title).toBe("عرض المنتج"); expect(r.warnings).toEqual([]); expect(r.sha256).toHaveLength(64); }
    expect(checkHtmlUpload("OLD.HTM", b("<p>hi</p>")).ok).toBe(true);
  });
  it("rejects wrong extensions, empty, oversize", () => {
    expect(checkHtmlUpload("x.php", b(page))).toMatchObject({ ok: false });
    expect(checkHtmlUpload("x.html.exe", b(page))).toMatchObject({ ok: false });
    expect(checkHtmlUpload("x.html", Buffer.alloc(0))).toMatchObject({ ok: false, error: "الملف فارغ" });
    expect(checkHtmlUpload("x.html", Buffer.alloc(HTML_MAX + 1, 0x61))).toMatchObject({ ok: false });
  });
  it("rejects renamed binaries and non-HTML text", () => {
    expect(checkHtmlUpload("x.html", Buffer.from("%PDF-1.7 ..."))).toMatchObject({ ok: false });
    expect(checkHtmlUpload("x.html", Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03]))).toMatchObject({ ok: false });
    expect(checkHtmlUpload("x.html", Buffer.from([0x3c, 0x70, 0x3e, 0xff, 0xfe]))).toMatchObject({ ok: false });
    expect(checkHtmlUpload("x.html", b("just some plain text"))).toMatchObject({ ok: false });
  });
  it("flags risky content without rejecting it", () => {
    const r = checkHtmlUpload("x.html", b(`<div onclick="x()"><script>alert(1)</script><iframe src="https://e.com"></iframe><form></form><img src="//cdn.x/a.png"></div>`));
    expect(r.ok && r.warnings.sort()).toEqual(["embeds", "external", "forms", "scripts"]);
  });
  it("sanitizes the stored file name", () => {
    const r = checkHtmlUpload("../../etc/a.html", b(page));
    expect(r.ok && r.fileName).toBe(".._.._etc_a.html");
  });
});

describe("htmlServeHeaders", () => {
  it("runs scripts only in an opaque-origin sandbox with no network to the CRM", () => {
    const csp = htmlServeHeaders("ملف.html")["content-security-policy"];
    expect(csp).toMatch(/^sandbox allow-scripts/);
    expect(csp).not.toContain("allow-same-origin");
    expect(csp).not.toContain("allow-top-navigation");
    expect(csp).not.toContain("allow-forms");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("frame-ancestors 'self'");
    const h = htmlServeHeaders("a.html");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["content-disposition"]).toMatch(/^inline/);
    expect(htmlServeHeaders("a.html", true)["content-disposition"]).toMatch(/^attachment/);
  });
  it("accepts a larger limit for brochures", () => {
    expect(checkHtmlUpload("big.html", Buffer.from("<p>" + "a".repeat(HTML_MAX) + "</p>"), 19 * 1048576).ok).toBe(true);
  });
});

describe("withSandboxShim", () => {
  it("injects the storage stand-in right after <head>", () => {
    const out = withSandboxShim(b("<html><head><title>x</title></head><body>hi</body></html>")).toString();
    // first the limits on what the brochure may load (they also apply to the copy shown from the device), then the stand-in
    expect(out.indexOf('<meta http-equiv="Content-Security-Policy"')).toBe("<html><head>".length);
    expect(out).toMatch(/<meta http-equiv="Content-Security-Policy" content="default-src 'none'; [^"]*connect-src 'none'[^"]*"><script>/);
    expect(out).not.toMatch(/content="[^"]*(sandbox|frame-ancestors)/); // header-only directives stay in the header
    expect(out).toContain("localStorage");
    expect(out.endsWith("<body>hi</body></html>")).toBe(true);
  });
  it("prepends when there is no head/html tag", () => {
    expect(withSandboxShim(b("<p>x</p>")).toString()).toMatch(/^<meta http-equiv="Content-Security-Policy"[^>]*><script>/);
  });
});
