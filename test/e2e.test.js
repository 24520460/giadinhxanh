const { describe, test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { spawn } = require("node:child_process");

const puppeteer = require("../tools/figma-exporter/node_modules/puppeteer-core");

const ROOT = path.resolve(__dirname, "..");

function findBrowser() {
  const candidates = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function pingServer(port) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/api/status`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("error", () => resolve(false));
    req.setTimeout(500, () => {
      req.destroy();
      resolve(false);
    });
  });
}

function resetLocalStore() {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: "127.0.0.1", port: 3000, path: "/api/supabase/reset-local", method: "POST" },
      (res) => {
        res.resume();
        res.on("end", resolve);
      }
    );
    req.on("error", reject);
    req.end();
  });
}

describe("E2E TESTS — Real Browser UI Flows (Customer, Partner, AI, Modals)", () => {
  let serverProcess = null;
  let browser = null;

  before(async () => {
    const exe = findBrowser();
    assert.ok(exe, "Edge/Chrome binary must exist to run E2E browser tests");
    if (!(await pingServer(3000))) {
      serverProcess = spawn(process.execPath, ["server.js"], { cwd: ROOT, stdio: "pipe" });
      for (let i = 0; i < 25; i++) {
        await new Promise((r) => setTimeout(r, 200));
        if (await pingServer(3000)) break;
      }
    }
    await resetLocalStore();
    browser = await puppeteer.launch({ executablePath: exe, headless: "new" });
  });

  after(async () => {
    await resetLocalStore();
    if (browser) await browser.close();
    if (serverProcess) serverProcess.kill();
  });

  test("E2E-1: Homepage and all 5 portals render with zero pageerror and zero HTTP >= 400", async () => {
    const page = await browser.newPage();
    const pageErrors = [];
    const failedResponses = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));
    page.on("response", (res) => {
      if (res.status() >= 400 && !res.url().includes("favicon")) {
        failedResponses.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto("http://127.0.0.1:3000/home?mode=dev", { waitUntil: "networkidle0", timeout: 20000 });
    await new Promise((r) => setTimeout(r, 400));

    const screens = [
      "0.1", "0.2", "0.3", "0.4", "0.5",
      "1.1", "1.2", "1.3", "1.4", "1.5", "1.6", "1.8",
      "2.1", "2.2", "2.3", "2.4",
      "3.1", "3.2", "3.3", "3.4",
      "4.1", "4.2", "4.3"
    ];
    for (const id of screens) {
      await page.evaluate((s) => window.GDXApp.go(s), id);
      await new Promise((r) => setTimeout(r, 60));
    }

    await page.close();
    assert.deepStrictEqual(pageErrors, [], `Uncaught pageerrors: ${pageErrors.join("; ")}`);
    assert.deepStrictEqual(failedResponses, [], `Failed HTTP responses: ${failedResponses.join("; ")}`);
  });

  test("E2E-2: Customer creates broadcast booking via Booking Wizard UI (1.2) -> Partner accepts & completes (2.1 -> 2.2)", async (t) => {
    const customerContext = await browser.createBrowserContext();
    t.after(() => customerContext.close());
    const page = await customerContext.newPage();
    await page.emulateTimezone("Asia/Ho_Chi_Minh");
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    await page.goto("http://127.0.0.1:3000/home?mode=dev", { waitUntil: "networkidle0", timeout: 20000 });
    const customerDemo = page.waitForResponse(r => r.url().includes("/api/auth/demo-session"), { timeout: 5000 });
    await page.evaluate(() => window.GDXApp.switchPortal(1, "1.2", { serviceId: 301, wardId: "27403" }));
    assert.strictEqual((await customerDemo).status(), 200);
    await page.waitForSelector("#wizAddress", { timeout: 5000 });

    const date = new Date(Date.now() + 7 * 86400000);
    date.setUTCDate(date.getUTCDate() + (8 - date.getUTCDay()) % 7);
    const futureLocal = date.toISOString().slice(0, 10) + "T10:00";
    await page.click('[data-worker-mode="broadcast"]');
    await page.evaluate((dt) => {
      const timeEl = document.getElementById("wizScheduledTime");
      if (timeEl) timeEl.value = dt;
      const addrEl = document.getElementById("wizAddress");
      if (addrEl) addrEl.value = "Số 14 Đường Phú Mỹ Hưng, Quận 7";
    }, futureLocal);

    const [createResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/bookings") && r.request().method() === "POST", { timeout: 8000 }),
      page.click(".v3-wiz-submit-btn")
    ]).catch(async error => {
      const feedback = await page.evaluate(() => ({
        route: window.location.pathname,
        ward: document.getElementById("wizWardSelect")?.value,
        status: document.querySelector("[data-booking-submit-status]")?.textContent,
        error: document.getElementById("wizScheduledTimeError")?.textContent
      }));
      throw new Error("Booking request not sent: " + JSON.stringify(feedback), { cause: error });
    });
    assert.strictEqual(createResp.status(), 201, "Booking Wizard submit must return HTTP 201");
    const createJson = await createResp.json();
    const createdId = createJson.booking.booking_id;
    assert.ok(createdId, "Created booking must have booking_id");
    assert.ok(createJson.eligible_worker_count > 0, "Expected an eligible worker for the seeded ward and service");
    const bookingPath = `/api/bookings/${encodeURIComponent(createdId)}`;
    const workerContext = await browser.createBrowserContext();
    t.after(() => workerContext.close());
    const workerPage = await workerContext.newPage();
    const workerRequests = [];
    const traceRequest = (request, result) => {
      const { pathname } = new URL(request.url());
      if (pathname === "/api/worker/jobs" || pathname.startsWith(`${bookingPath}/`)) {
        workerRequests.push(`${request.method()} ${pathname}: ${result}`);
      }
    };
    workerPage.on("request", request => traceRequest(request, "sent"));
    workerPage.on("response", response => traceRequest(response.request(), `HTTP ${response.status()}`));
    workerPage.on("requestfailed", request => traceRequest(request, request.failure()?.errorText));
    workerPage.on("pageerror", (err) => pageErrors.push(String(err)));
    await workerPage.goto("http://127.0.0.1:3000/auth/login?mode=dev", { waitUntil: "networkidle0" });
    await workerPage.type("#loginIdentifier", "0938772190");
    await workerPage.type("#loginPassword", "123456");
    const [loginResponse, jobsResponse] = await Promise.all([
      workerPage.waitForResponse(r => r.url().endsWith("/api/auth/login"), { timeout: 8000 }),
      workerPage.waitForResponse(r => new URL(r.url()).pathname === "/api/worker/jobs" && r.request().method() === "GET", { timeout: 8000 }),
      workerPage.$eval("#loginPassword", field => field.form.requestSubmit())
    ]);
    assert.strictEqual(loginResponse.status(), 200, "Worker login must return HTTP 200");
    const { user, worker_profile: worker } = await loginResponse.json();
    assert.strictEqual(user.role, "worker");
    assert.ok(worker?.worker_id, "Worker login must return the worker profile");
    assert.strictEqual(jobsResponse.status(), 200, "Worker jobs must return HTTP 200");
    const { jobs } = await jobsResponse.json();
    assert.ok(jobs.some(job => String(job.booking_id) === String(createdId) && job.status === "pending"),
      "Worker's job list must contain the newly created pending booking");

    async function clickBookingAction(action, selector, expectedStatus) {
      const endpoint = `${bookingPath}/${action}`;
      const clickTarget = workerPage.locator(selector).setTimeout(8000);
      const [response] = await Promise.all([
        workerPage.waitForResponse(r => new URL(r.url()).pathname === endpoint && r.request().method() === "POST", { timeout: 8000 }),
        clickTarget.click(),
      ]).catch(async cause => {
        const ui = await workerPage.evaluate(selector => {
          const button = document.querySelector(selector);
          const bounds = button?.getBoundingClientRect();
          const hit = bounds && document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
          const toast = document.querySelector("#toastBanner:not([hidden])");
          return {
            route: location.pathname,
            jobsBusy: document.querySelector(".v3-jobs-list")?.getAttribute("aria-busy"),
            buttonDisabled: button?.disabled ?? null,
            hitTarget: hit?.closest("button")?.outerHTML || hit?.tagName,
            feedback: toast?.textContent || document.querySelector("#mainViewport [role='alert']")?.textContent,
            aiDrawerOpen: document.querySelector("#aiChatDrawer")?.hidden === false,
          };
        }, selector);
        throw new Error(`Worker action ${action} failed. UI ${JSON.stringify(ui)}. Requests ${workerRequests.join("; ")}. Page errors ${pageErrors.join("; ")}`, { cause });
      });
      assert.strictEqual(response.status(), 200, `POST ${endpoint} must return HTTP 200`);
      const { booking } = await response.json();
      assert.strictEqual(String(booking.booking_id), String(createdId));
      assert.strictEqual(String(booking.worker_id), String(worker.worker_id));
      assert.strictEqual(booking.status, expectedStatus);
    }

    const acceptSelector = `.v3-jobs-list[aria-busy="false"] [data-job-action="accept"][data-booking-id="${createdId}"]`;
    await workerPage.waitForSelector(acceptSelector, { visible: true, timeout: 8000 });

    // Let a poll from a previous job-board render arrive after the new list is visible.
    await workerPage.evaluate(() => window.GDXApp.setJobBoardWard("00000"));
    await workerPage.waitForSelector('.v3-jobs-list[aria-busy="false"] .empty-state-card', { timeout: 8000 });
    let delayedPoll;
    const interceptPoll = request => {
      if (!delayedPoll && new URL(request.url()).pathname === "/api/worker/jobs") {
        delayedPoll = request;
        return;
      }
      return request.continue();
    };
    await workerPage.setRequestInterception(true);
    workerPage.on("request", interceptPoll);
    try {
      await workerPage.waitForRequest(r => new URL(r.url()).pathname === "/api/worker/jobs", { timeout: 20000 });
      await workerPage.evaluate(() => window.GDXApp.setJobBoardWard("all"));
      await workerPage.waitForSelector(acceptSelector, { visible: true, timeout: 8000 });
      await Promise.all([
        workerPage.waitForResponse(response => response.request() === delayedPoll, { timeout: 8000 }),
        delayedPoll.continue(),
      ]);
      await workerPage.waitForNetworkIdle({ timeout: 8000 });
    } finally {
      workerPage.off("request", interceptPoll);
      await workerPage.setRequestInterception(false);
    }

    await clickBookingAction("accept", acceptSelector, "confirmed");
    await clickBookingAction("start", '[data-shift-action="start"]', "in_progress");
    await workerPage.locator('[data-shift-action="2.8"]').setTimeout(8000).click();
    await clickBookingAction("complete", `#appModal[open] [data-shift-complete-id="${createdId}"]`, "completed");
    await workerPage.waitForSelector('#mainViewport[data-screen="2.3"] .v3-wallet-title', { visible: true, timeout: 8000 });
    assert.strictEqual(await workerPage.$eval("#appModal", dialog => dialog.open), false);
    assert.deepStrictEqual(pageErrors, [], `Uncaught pageerrors: ${pageErrors.join("; ")}`);
  });

  test("E2E-3 [CONTRACT CHECK]: Partner Incidental Cost Modal (2.7) network request must succeed (HTTP 200)", async () => {
    const page = await browser.newPage();
    await page.goto("http://127.0.0.1:3000/home?mode=dev", { waitUntil: "networkidle0", timeout: 20000 });
    await page.evaluate(() => window.GDXApp.switchPortal(2, "2.2"));
    await new Promise((r) => setTimeout(r, 400));

    const targetBookingId = await page.evaluate(() => {
      const db = window.GDX_DB;
      const prov =
        (db.worker_profiles || []).find(
          (p) => String(p.user_id) === "b1eebc99-9c0b-4ef8-bb6d-6bb9bd380b21"
        ) || (db.worker_profiles || [])[0];
      const owned = (db.bookings || []).find(
        (b) => prov && String(b.worker_id) === String(prov.worker_id)
      );
      const chosen = owned || (db.bookings || [])[0];
      window.GDXApp.openModal("2.7", { bookingId: chosen.booking_id });
      return String(chosen.booking_id);
    });
    await page.waitForSelector("#appModal form", { timeout: 5000 });

    const [incResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes(`/api/bookings/${encodeURIComponent(targetBookingId)}/incidental`), { timeout: 8000 }),
      page.evaluate(() => {
        const form = document.querySelector("#appModal form");
        const amt = form.querySelector('[name="total_incidental"]');
        if (amt) amt.value = "30000";
        const spec = form.querySelector('[name="incidental_Specify"]');
        if (spec) spec.value = "Túi rác & nước tẩy";
        form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
      })
    ]);

    assert.strictEqual(
      incResp.status(),
      200,
      `Modal 2.7 calls ${incResp.request().method()} /api/bookings/${targetBookingId}/incidental, got HTTP ${incResp.status()}`
    );
    await page.close();
  });

  test("E2E-4: Notifications Drawer & AI Assistant Chat Drawer work end-to-end", async () => {
    const page = await browser.newPage();
    await page.goto("http://127.0.0.1:3000/home", { waitUntil: "networkidle0", timeout: 20000 });

    await page.click("#notifBellBtn");
    await page.waitForFunction(() => {
      const el = document.getElementById("notificationsDrawer");
      return el && !el.hidden;
    });

    await page.click("#aiFabBtn");
    await page.waitForSelector("#aiChatInput", { visible: true });
    await page.type("#aiChatInput", "Giá dọn dẹp theo giờ bao nhiêu?");

    const [aiResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/ai/chat") && r.request().method() === "POST", { timeout: 8000 }),
      page.click("#aiSendBtn")
    ]);
    assert.strictEqual(aiResp.status(), 200);
    await page.waitForFunction(() => {
      const body = document.getElementById("aiChatBody");
      return body && body.children.length >= 2;
    });

    await page.close();
  });
});
