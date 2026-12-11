/* Run with Node and an installed Playwright. Test fixtures never fetch external images. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

const root = path.join(__dirname, "..");
const photo = (color) => "data:image/svg+xml," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200"><rect width="100%" height="100%" fill="${color}"/></svg>`
);
const fixture = '<link rel="stylesheet" href="/vibe-lightbox.css">' +
  ["#800", "#080", "#008"].map(color =>
    `<a data-lightbox="test" href="${photo(color)}"><img width="80" height="60" src="${photo(color)}" alt=""></a>`
  ).join("") + '<script src="/vibe-lightbox.js"></script>';
const server = http.createServer((req, res) => {
  if (req.url === "/vibe-lightbox.js" || req.url === "/vibe-lightbox.css") {
    res.setHeader("Content-Type", req.url.endsWith(".js") ? "application/javascript" : "text/css");
    fs.createReadStream(path.join(root, req.url.slice(1))).pipe(res);
  } else { res.setHeader("Content-Type", "text/html"); res.end(fixture); }
});

(async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    for (const [engine, executablePath] of [[chromium, process.env.PLAYWRIGHT_CHROMIUM], [webkit, process.env.PLAYWRIGHT_WEBKIT]]) {
      const browser = await engine.launch(executablePath ? { executablePath } : {});
      try {
        for (const paging of ["curtain", "slide"]) {
          const page = await browser.newPage({ viewport: { width: 900, height: 680 }, reducedMotion: "reduce" });
          try {
            await page.goto(`http://127.0.0.1:${server.address().port}`);
            await page.evaluate(mode => window.VibeLightbox.init({ paging: mode, hash: false }), paging);
            await page.locator("a[data-lightbox]").first().click();
            const stage = page.locator(".vibe-lightbox__stage");
            const counter = page.locator(".vibe-lightbox__counter");
            await counter.waitFor({ state: "visible" });
            assert.equal(await counter.textContent(), "1 / 3");
            async function gesture(target, { dx, dy = 6, end = "lostpointercapture", buttons = 0, move = false, pointerId = 51 }) {
              const event = { pointerId, pointerType: "mouse", isPrimary: true, button: 0, clientX: 550, clientY: 320 };
              await target.dispatchEvent("pointerdown", { ...event, buttons: 1 });
              if (move) await stage.dispatchEvent("pointermove", { ...event, buttons: 1, clientX: 550 + dx, clientY: 320 + dy });
              await stage.dispatchEvent(end, { ...event, buttons, clientX: 550 + dx, clientY: 320 + dy });
            }
            // macOS may report only button-down and released lost capture, without pointerup or move.
            await gesture(stage, { dx: -291 });
            assert.equal(await counter.textContent(), "2 / 3");
            // Duplicate lost capture after a normal release must not navigate twice.
            await gesture(stage, { dx: -291, end: "pointerup", move: true });
            assert.equal(await counter.textContent(), "3 / 3");
            await stage.dispatchEvent("lostpointercapture", { pointerType: "mouse", pointerId: 51, buttons: 0, clientX: 259, clientY: 326 });
            assert.equal(await counter.textContent(), "3 / 3");
            // True capture loss while held rolls back. The next valid drag works normally.
            await gesture(stage, { dx: 290, buttons: 1, move: true });
            assert.equal(await counter.textContent(), "3 / 3");
            await gesture(stage, { dx: 290, move: true });
            assert.equal(await counter.textContent(), "2 / 3");
            // A plain lost-capture click on the backdrop is not interpreted as close/zoom.
            await gesture(stage, { dx: 1, dy: 1 });
            assert.equal(await counter.textContent(), "2 / 3");
            assert.equal(await page.locator(".vibe-lightbox.is-open").count(), 1);
            await page.keyboard.press("Escape");
            await page.locator(".vibe-lightbox.is-open").waitFor({ state: "detached" });
            console.log("OK", engine.name(), paging);
          } finally { await page.close(); }
        }
      } finally { await browser.close(); }
    }
  } finally { server.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
