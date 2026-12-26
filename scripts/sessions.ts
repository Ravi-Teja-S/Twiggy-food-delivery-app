import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { credentialDigest } from "../src/lib/auth.js";
import { requestEvalToken } from "./eval-http.js";
import { chromium } from "playwright-core";
import { withCompetitionService } from "./competition-service.js";

await withCompetitionService(async (baseURL, db) => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const signingOutBrowser = await browser.newContext({ baseURL });
    const survivingBrowser = await browser.newContext({ baseURL });
    const credentials = { email: "diner@example.com", password: "session-test" };
    const headers = { origin: baseURL };
    const signup = await signingOutBrowser.request.post("/api/auth/signup", {
      headers, data: { ...credentials, diet: "veg", city: "Pune", address: "Test street" },
    });
    assert.equal(signup.status(), 201);
    const login = () => survivingBrowser.request.post("/api/auth/login", { headers, data: credentials });
    assert.equal((await login()).status(), 200);
    const original = await signingOutBrowser.storageState();
    const owner = (await (await signingOutBrowser.request.get("/api/profile")).json()).user.id;
    const conversation = randomUUID();
    const cart = randomUUID();
    await db.query("INSERT INTO chat_sessions (id,user_id) VALUES ($1,$2)", [conversation, owner]);
    await db.query("INSERT INTO chat_messages (session_id,message) VALUES ($1,$2)",
      [conversation, { role: "user", content: "Private dinner" }]);
    await db.query("INSERT INTO carts (id,user_id) VALUES ($1,$2)", [cart, owner]);

    async function assistant() {
      const token = randomUUID();
      const id = randomUUID();
      await db.query(`INSERT INTO auth_sessions (id,user_id,session_type,credential_digest,expires_at)
        VALUES ($1,$2,'MCP',$3,now()+interval '1 hour')`, [id, owner, credentialDigest(token)]);
      const list = () => fetch(baseURL + "/mcp", {
        method: "POST",
        headers: { authorization: "Bearer " + token, "content-type": "application/json",
          accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      return { id, list };
    }
    const first = await assistant();
    const second = await assistant();
    assert.ok((await (await first.list()).json()).result.tools.length);
    const page = await signingOutBrowser.newPage();
    await page.goto("/");
    const delayed = Promise.withResolvers<void>();
    await page.route("**/api/chat", async route => {
      if (route.request().method() !== "POST") return route.continue();
      await delayed.promise;
      await route.fulfill({ contentType: "text/event-stream",
        body: `event: session\ndata: {"sessionId":"${conversation}"}\n\n` });
    });
    await page.getByRole("button", { name: "Open Genie chat" }).click();
    await page.getByPlaceholder(/Tell Genie/).fill("Private dinner");
    const sent = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/api/chat"));
    await page.getByPlaceholder(/Tell Genie/).press("Enter");
    const chat = await sent;
    await page.getByRole("button", { name: "Close Genie", exact: true }).click();
    await page.route("**/api/auth/logout", route => route.fulfill({ status: 503 }), { times: 1 });
    await page.getByRole("button", { name: /Open profile for/ }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByRole("alert").filter({ hasText: "sign-out" }).waitFor();
    const restoreStorage = await page.evaluateHandle(() => {
      const original = Object.getOwnPropertyDescriptor(window, "localStorage")!;
      Object.defineProperty(window, "localStorage", {
        configurable: true, get() { throw new DOMException("Storage blocked", "SecurityError"); },
      });
      return () => { Object.defineProperty(window, "localStorage", original); };
    });
    await page.getByRole("button", { name: "Retry sign out" }).click({ timeout: 5000 });
    await page.locator("input[type=email]").waitFor();
    await restoreStorage.evaluate(restore => restore());
    delayed.resolve();
    assert.equal(await chat.response(), null);
    assert.equal(await page.evaluate(() => localStorage.getItem("twiggy-session")), null);
    assert.ok(!(await signingOutBrowser.cookies()).some(c => c.name === "twiggy-web"));
    const replay = await browser.newContext({ baseURL, storageState: original });
    assert.equal((await replay.request.get("/api/profile")).status(), 401);
    assert.equal((await survivingBrowser.request.get("/api/profile")).status(), 200);
    assert.ok((await (await first.list()).json()).result.tools.length);
    assert.equal((await signingOutBrowser.request.post("/api/auth/login", { headers, data: credentials })).status(), 200);
    assert.equal((await (await signingOutBrowser.request.get("/api/chat")).json()).sessions[0].id, conversation);
    assert.equal((await (await signingOutBrowser.request.get("/api/cart")).json()).cart.id, cart);
    console.log("Passed browser logout, replay, client isolation and saved work");

    const other = await requestEvalToken(baseURL, { diet: "veg", allergens: [], city: "Pune", budget: 500 });
    const revoke = (sessionId: string, token?: string) => survivingBrowser.request.delete("/api/auth/sessions", {
      headers: token ? { authorization: "Bearer " + token } : headers, data: { sessionId },
    });
    assert.equal((await revoke(first.id, other)).status(), 404);
    assert.equal((await first.list()).status, 200);
    assert.equal((await revoke(first.id)).status(), 204);
    assert.equal((await first.list()).status, 401);
    assert.ok((await (await second.list()).json()).result.tools.length);
    console.log("Passed owner checks and independent MCP revocation");
    const listed = await survivingBrowser.request.get("/api/auth/sessions");
    assert.equal(listed.status(), 200);
    const { sessions } = await listed.json() as { sessions: { id: string; type: string; current: boolean }[] };
    assert.equal(sessions.length, 3);
    for (const session of sessions) {
      assert.deepEqual(Object.keys(session).sort(), ["createdAt", "current", "id", "type"]);
    }
    assert.ok(sessions.some(s => s.type === "MCP" && s.id === second.id));
    const target = sessions.find(s => s.type === "WEB" && !s.current);
    assert.ok(target);
    const webId = target.id;
    assert.equal((await revoke(webId, other)).status(), 404);
    assert.equal((await signingOutBrowser.request.get("/api/profile")).status(), 200);
    assert.equal((await revoke(webId)).status(), 204);
    assert.equal((await signingOutBrowser.request.get("/api/profile")).status(), 401);
    assert.equal((await survivingBrowser.request.get("/api/profile")).status(), 200);
  } finally {
    await browser.close();
  }
}).then(() => process.exit(0), error => {
  console.error(error);
  process.exit(1);
});
