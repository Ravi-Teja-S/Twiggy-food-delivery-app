import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { proposeCartEdit } from "../src/lib/cart-edits.js";
import { credentialDigest } from "../src/lib/auth.js";
import { requestEvalToken } from "./eval-http.js";
import { chromium } from "playwright-core";
import { withCompetitionService } from "./competition-service.js";

// A stale deployment setting must never make an old, correctly signed token valid.
const oldSecret = randomUUID();
process.env.JWT_SECRET = oldSecret;
await withCompetitionService(async (baseURL, db) => {
  const profileDir = await mkdtemp(join(tmpdir(), "twiggy-chrome-"));
  const launch = () => chromium.launchPersistentContext(profileDir, { channel: "chrome", baseURL });
  try {
    const initial = await launch();
    try {
      const page = await initial.newPage();
      await page.goto("/");
      await page.getByRole("button", { name: "Create account", exact: true }).click();
      await page.locator("input[type=email]").fill("restart@example.com");
      await page.locator("input[type=password]").fill("session-test");
      await page.getByLabel("Diet").selectOption("veg");
      await page.getByLabel("City").selectOption("Pune");
      await page.getByLabel("Delivery address").fill("Test street");
      const submitted = page.waitForResponse(r => r.url().endsWith("/api/auth/signup"));
      await page.getByRole("button", { name: "Create my account" }).click();
      const signup = await submitted;
      assert.equal(signup.status(), 201);
      assert.deepEqual(await signup.json(), { ok: true });
      await page.getByRole("button", { name: /Open profile for/ }).waitFor();
      await page.evaluate(() => localStorage.setItem("twiggy-token", "obsolete"));
    } finally {
      await initial.close();
    }
    const restarted = await launch();
    try {
      const page = await restarted.newPage();
      await page.goto("/");
      await page.getByRole("button", { name: /Open profile for/ }).waitFor();
      const cookie = (await restarted.cookies()).find(c => c.name === "twiggy-web");
      assert.ok(cookie?.httpOnly && cookie.sameSite === "Lax");
      const storage = await page.evaluate(() => JSON.stringify([document.cookie, localStorage, sessionStorage]));
      assert.ok(!storage.includes(cookie.value) && !storage.includes("twiggy-token"));
      console.log("Passed persistent Chrome restart and script storage checks");
    } finally {
      await restarted.close();
    }
  } finally {
    await rm(profileDir, { recursive: true, force: true, maxRetries: 3 });
  }
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const signingOutBrowser = await browser.newContext({ baseURL });
    const survivingBrowser = await browser.newContext({ baseURL });
    const credentials = { email: "diner@example.com", password: "session-test" };
    const headers = { origin: baseURL };
    const signup = await signingOutBrowser.request.post("/api/auth/signup", {
      headers, data: { ...credentials, diet: "veg", city: "Pune", address: "Test street", latitude: 18.52, longitude: 73.85 },
    });
    assert.equal(signup.status(), 201);
    const login = () => survivingBrowser.request.post("/api/auth/login", { headers, data: credentials });
    assert.equal((await login()).status(), 200);
    const original = await signingOutBrowser.storageState();
    const web = original.cookies.find(c => c.name === "twiggy-web");
    assert.ok(web);
    assert.equal((await signingOutBrowser.request.post("/mcp")).status(), 401);
    for (const token of ["unknown", web.value]) {
      const headers = { authorization: "Bearer " + token };
      assert.equal((await signingOutBrowser.request.get("/api/profile", { headers })).status(), 401);
      assert.equal((await signingOutBrowser.request.post("/mcp", { headers })).status(), 401);
    }
    assert.equal((await signingOutBrowser.request.patch("/api/profile", {
      headers: { origin: "https://other.example", "sec-fetch-site": "cross-site" }, data: { budget: 12345 },
    })).status(), 401);
    const profileResponse = await signingOutBrowser.request.get("/api/profile");
    const { user } = await profileResponse.json();
    const sessionId = profileResponse.headers()["x-twiggy-session"];
    assert.ok(sessionId && sessionId !== web.value);
    const mixed = await signingOutBrowser.request.post("/api/auth/logout", {
      headers: { ...headers, authorization: "Bearer invalid", "X-Twiggy-Session": sessionId },
    });
    assert.equal(mixed.status(), 401);
    assert.equal(mixed.headers()["set-cookie"], undefined);
    assert.equal((await signingOutBrowser.request.get("/api/profile")).status(), 200);
    assert.notEqual(user.budget, 12345);
    const owner = user.id;
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const claims = { sub: owner, email: credentials.email, exp: Math.floor(Date.now() / 1000) + 3600 };
    const signed = encode({ alg: "HS256" }) + "." + encode(claims);
    const legacy = signed + "." + createHmac("sha256", oldSecret).update(signed).digest("base64url");
    const legacyHeaders = { authorization: "Bearer " + legacy };
    assert.equal((await signingOutBrowser.request.get("/api/profile", { headers: legacyHeaders })).status(), 401);
    assert.equal((await signingOutBrowser.request.post("/mcp", { headers: legacyHeaders })).status(), 401);
    console.log("Passed signed JWT rejection with a valid browser cookie");
    const conversation = randomUUID();
    const cart = randomUUID();
    await db.query("INSERT INTO chat_sessions (id,user_id) VALUES ($1,$2)", [conversation, owner]);
    await db.query("INSERT INTO chat_messages (session_id,message) VALUES ($1,$2)",
      [conversation, { role: "user", content: "Private dinner" }]);
    await db.query("INSERT INTO carts (id,user_id) VALUES ($1,$2)", [cart, owner]);

    const issue = (password: string) => fetch(baseURL + "/api/auth/mcp/token", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...credentials, password }),
    });
    assert.equal((await issue("incorrect")).status, 401);
    async function assistant() {
      const response = await issue(credentials.password);
      assert.equal(response.status, 201);
      assert.equal(response.headers.has("set-cookie"), false);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const { token } = await response.json();
      assert.ok(typeof token === "string" && token);
      const headers = { authorization: "Bearer " + token };
      const profile = await fetch(baseURL + "/api/profile", { headers });
      assert.equal(profile.headers.has("x-twiggy-session"), false);
      assert.equal((await profile.json()).user.id, owner);
      const { sessions } = await (await fetch(baseURL + "/api/auth/sessions", { headers })).json();
      const current = sessions.find((s: { current: boolean }) => s.current);
      assert.equal(current.type, "MCP");
      const list = () => fetch(baseURL + "/mcp", {
        method: "POST",
        headers: { authorization: "Bearer " + token, "content-type": "application/json",
          accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      return { id: current.id, list };
    }
    const first = await assistant();
    const second = await assistant();
    assert.ok((await (await first.list()).json()).result.tools.length);
    const page = await signingOutBrowser.newPage();
    page.setDefaultTimeout(10000);
    const profileButton = page.getByRole("button", { name: /Open profile for/ });
    const retry = page.getByRole("button", { name: "Retry", exact: true });
    for (const resource of ["profile", "cart", "orders"]) {
      for (const failure of ["network", "503"]) {
        const path = "**/api/" + resource;
        await page.route(path, route => failure === "network" ? route.abort() : route.fulfill({ status: 503 }));
        await page.goto("/", { timeout: 60000 });
        await retry.waitFor();
        await page.unroute(path);
        await retry.click();
        await profileButton.waitFor();
        assert.equal((await signingOutBrowser.cookies()).find(c => c.name === "twiggy-web")?.value,
          original.cookies.find(c => c.name === "twiggy-web")?.value);
      }
    }
    console.log("Passed startup retries with the original browser session");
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
    const wrongSession = await survivingBrowser.request.post("/api/auth/logout", {
      headers: { ...headers, "X-Twiggy-Session": webId },
    });
    assert.equal(wrongSession.status(), 409);
    assert.equal(wrongSession.headers()["set-cookie"], undefined);
    assert.equal((await revoke(webId, other)).status(), 404);
    assert.equal((await signingOutBrowser.request.get("/api/profile")).status(), 200);
    assert.equal((await revoke(webId)).status(), 204);
    assert.equal((await signingOutBrowser.request.get("/api/profile")).status(), 401);
    assert.equal((await survivingBrowser.request.get("/api/profile")).status(), 200);

    await db.query(`
      INSERT INTO restaurants (id, name, city, cuisine, description, latitude, longitude, rating, open_hours, is_open, price_band)
      VALUES ('test', 'Kitchen', 'Pune', 'Indian', 'Local fixture', 18.52, 73.85, 4,
        CASE WHEN extract(hour FROM now() AT TIME ZONE 'Asia/Kolkata') < 12
          THEN '00:00-18:00' ELSE '12:00-06:00' END, true, 1);
      INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
      VALUES ('rice', 'test', 'Rice', 'veg', true, 1, '{}', 100, 10, 4);
    `);
    const addRice = () => survivingBrowser.request.post("/api/cart", { headers, data: { dishId: "rice" } });
    const browse = await survivingBrowser.newPage();
    await browse.clock.install();
    const { rows: [schedule] } = await db.query("SELECT open_hours FROM restaurants WHERE id = 'test'");
    await db.query(`UPDATE restaurants SET open_hours =
      to_char((now() AT TIME ZONE 'Asia/Kolkata') + interval '2 hours', 'HH24:MI') || '-' ||
      to_char((now() AT TIME ZONE 'Asia/Kolkata') + interval '4 hours', 'HH24:MI') WHERE id = 'test'`);
    assert.equal((await addRice()).status(), 409);
    const openOnly = await survivingBrowser.request.get("/api/restaurants");
    assert.deepEqual((await openOnly.json()).restaurants, []);
    await browse.goto("/", { timeout: 60000 });
    const kitchen = browse.locator(".restaurant-tile").filter({ hasText: "Kitchen" });
    await kitchen.getByText(/Opens at/).waitFor();
    const rice = browse.locator(".food-tile").filter({ hasText: "Rice" }).first();
    await rice.getByText(/Opens at/).waitFor();
    assert.ok(await rice.getByRole("button").isDisabled());
    await kitchen.click();
    await browse.locator(".restaurant-detail-rating").filter({ hasText: "Opens at" }).waitFor();
    const addButton = browse.locator(".restaurant-menu-action button").first();
    assert.ok(await addButton.isDisabled());
    await db.query("UPDATE restaurants SET open_hours = $1 WHERE id = 'test'", [schedule.open_hours]);
    await browse.clock.fastForward("02:01:00");
    await browse.locator(".restaurant-detail-rating").filter({ hasText: "Open now" }).waitFor();
    assert.ok(await addButton.isEnabled());
    await browse.close();
    console.log("Passed closed storefront, server refusal and automatic opening");
    assert.equal((await addRice()).status(), 200);
    await db.query("UPDATE restaurants SET is_open = false WHERE id = 'test'");
    // Preserve the original contract. Editing a saved cart doesn't authorize checkout.
    const edited = await survivingBrowser.request.patch("/api/cart/rice", { headers, data: { quantity: 2 } });
    assert.equal(edited.status(), 200);
    assert.equal((await edited.json()).cart.items[0].quantity, 2);
    assert.equal((await survivingBrowser.request.post("/api/orders/preview", { headers, data: {} })).status(), 409);
    assert.equal((await survivingBrowser.request.delete("/api/cart/rice", { headers })).status(), 200);
    await db.query("UPDATE restaurants SET is_open = true WHERE id = 'test'");
    assert.equal((await addRice()).status(), 200);
    const signIn = async (email = credentials.email) => {
      await page.locator("input[type=email]").fill(email);
      await page.locator("input[type=password]").fill(credentials.password);
      await page.locator("input[type=password]").press("Enter");
    };
    async function openOrderPreview() {
      await page.getByRole("button", { name: "Cart 1" }).click();
      await page.getByRole("button", { name: "Review order" }).click();
    }
    async function assertPreviousDinerHidden() {
      assert.equal(await page.getByText(/Test street|Private dinner/).count(), 0);
    }
    await page.reload();
    await signIn();
    await page.getByRole("button", { name: "Open Genie chat" }).click();
    await page.getByText("Private dinner", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Close Genie", exact: true }).click();
    await openOrderPreview();
    const approval = page.getByRole("checkbox", { name: /Deliver to this address/ });
    await approval.check();
    await page.getByRole("button", { name: /Confirm order & continue/ }).click();
    const mutations: string[] = [];
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (request.method() !== "GET" && path.startsWith("/api/")) mutations.push(path);
    });
    await signingOutBrowser.clearCookies();
    await page.getByRole("button", { name: "Complete demo payment" }).click();
    await page.locator("input[type=email]").waitFor();
    await assertPreviousDinerHidden();
    assert.equal((await addRice()).status(), 200);
    await page.route("**/api/orders", route => route.fulfill({ status: 502 }), { times: 1 });
    await signIn();
    await retry.click();
    await profileButton.waitFor();
    assert.deepEqual(mutations, ["/api/orders/place", "/api/auth/login"]);
    await openOrderPreview();
    await page.getByText("2 × Rice").waitFor();
    assert.equal(await approval.isChecked(), false);
    assert.equal(await page.getByRole("button", { name: /Confirm order & continue/ }).isDisabled(), true);
    assert.equal(mutations.at(-1), "/api/orders/preview");
    console.log("Passed saved Conversation, Shopping Cycle and fresh approval after recovery");

    const otherEmail = "other@example.com";
    assert.equal((await replay.request.post("/api/auth/signup", {
      headers, data: { ...credentials, email: otherEmail, diet: "veg", city: "Pune", address: "Other street" },
    })).status(), 201);
    await page.unroute("**/api/chat");
    await page.getByRole("button", { name: "Open Genie chat" }).click();
    const history = page.getByRole("button", { name: "Open conversation history" });
    await history.click();
    await page.getByRole("button", { name: /Private dinner/ }).click();
    await page.getByText("Private dinner", { exact: true }).waitFor();
    await page.route("**/api/chat?sessionId=*", route => route.fulfill({ status: 503 }), { times: 1 });
    await page.reload();
    await retry.click();
    await page.getByRole("button", { name: "Open Genie chat" }).click();
    await page.getByText("Private dinner", { exact: true }).waitFor();
    const cookie = (await signingOutBrowser.cookies()).find(c => c.name === "twiggy-web");
    assert.ok(cookie);
    await db.query(`UPDATE auth_sessions SET created_at = now() - interval '2 days',
      expires_at = now() - interval '1 day' WHERE credential_digest = $1`, [credentialDigest(cookie.value)]);
    await history.click();
    await page.getByRole("heading", { name: "Log in to Twiggy" }).waitFor();
    await assertPreviousDinerHidden();
    await signIn(otherEmail);
    await page.getByRole("button", { name: "Cart 0" }).waitFor();
    await page.getByRole("button", { name: "Open Genie chat" }).click();
    await history.click();
    await page.getByText("Your conversations will appear here.").waitFor();
    await assertPreviousDinerHidden();
    assert.equal(await page.evaluate(() => localStorage.getItem("twiggy-session")), null);
    // Another tab changes the cookie while the second diner's page is still open.
    await page.getByRole("button", { name: "Close conversation history" }).click();
    const stale = await signingOutBrowser.newPage();
    await stale.goto("/");
    await stale.getByRole("button", { name: /Open profile for/ }).click();
    await stale.route("**/api/auth/logout", route => route.fulfill({ status: 503 }), { times: 1 });
    await stale.getByRole("button", { name: "Sign out" }).click();
    await stale.getByRole("button", { name: "Retry sign out" }).waitFor();
    assert.equal((await signingOutBrowser.request.post("/api/auth/login", { headers, data: credentials })).status(), 200);
    const replacement = await signingOutBrowser.request.get("/api/profile");
    assert.equal((await replacement.json()).user.id, owner);
    await stale.getByRole("button", { name: "Retry sign out" }).click();
    await stale.getByText(/browser session changed/).waitFor();
    await history.click();
    await page.getByRole("heading", { name: "Log in to Twiggy" }).waitFor();
    await assertPreviousDinerHidden();
    const afterLogout = await signingOutBrowser.request.get("/api/profile");
    assert.equal(afterLogout.status(), 200);
    assert.equal(afterLogout.headers()["x-twiggy-session"], replacement.headers()["x-twiggy-session"]);
    console.log("Passed expiry, different-diner isolation and stale logout");

    // Complete the recovered Shopping Cycle with the surviving WEB session.
    const preview = async () => {
      const response = await survivingBrowser.request.post("/api/orders/preview", { headers, data: {} });
      assert.equal(response.status(), 200);
      return (await response.json()).confirmationId;
    };
    const place = (confirmationId?: string) => survivingBrowser.request.post("/api/orders/place", {
      headers, data: { confirmationId, deliveryConfirmed: true },
    });
    assert.equal((await place()).status(), 400);
    const expired = await preview();
    await db.query("UPDATE order_confirmations SET expires_at = now() - interval '1 minute' WHERE id = $1", [expired]);
    assert.equal((await place(expired)).status(), 409);
    const changed = await preview();
    assert.equal((await addRice()).status(), 200);
    assert.equal((await place(changed)).status(), 409);
    const fresh = await preview();
    const stream = await survivingBrowser.request.post("/api/chat", { headers, data: { text: "Hello" } });
    assert.equal(stream.status(), 200);
    assert.match(stream.headers()["content-type"] ?? "", /text\/event-stream/);
    assert.match(await stream.text(), /event: cart[\s\S]*event: done/);
    // An Order Preview from the cart is not pending in this Conversation.
    assert.equal((await survivingBrowser.request.post("/api/chat/confirm", {
      headers, data: { sessionId: conversation, confirmationId: fresh, deliveryConfirmed: true },
    })).status(), 409);
    const placed = await place(fresh);
    assert.equal(placed.status(), 201);
    const order = await placed.json();
    assert.equal((await survivingBrowser.request.get("/api/orders/" + order.id)).status(), 200);
    assert.equal((await place(fresh)).status(), 409);
    assert.equal((await (await survivingBrowser.request.get("/api/orders")).json()).orders.length, 1);
    console.log("Passed cookie checkout and single-use Order Approval");

    const edits = await browser.newContext({ baseURL });
    assert.equal((await edits.request.post("/api/auth/signup", {
      headers, data: { ...credentials, email: "edits@example.com", diet: "veg", city: "Pune", address: "Test street" },
    })).status(), 201);
    const { user: editor } = await (await edits.request.get("/api/profile")).json();
    const added = await edits.request.post("/api/cart", { headers, data: { dishId: "rice" } });
    assert.equal(added.status(), 200);
    const { cart: savedCart } = await added.json();
    const editThread = randomUUID();
    await db.query("INSERT INTO chat_sessions (id, user_id) VALUES ($1, $2)", [editThread, editor.id]);
    const proposal = proposeCartEdit({ name: "update_cart_quantity", args: {
      dishId: "rice", expectedQuantity: 1, quantity: 2, operation: "SET",
    } }, savedCart);
    const editPage = await edits.newPage();
    for (const choice of ["Keep my cart", "Apply change"]) {
      await db.query("INSERT INTO chat_messages (session_id, message) VALUES ($1, $2)", [
        editThread, JSON.stringify({ role: "assistant", content: proposal.text, cartEdit: proposal.edit }),
      ]);
      await editPage.goto("/");
      await editPage.getByRole("button", { name: "Open Genie chat" }).click();
      await editPage.getByRole("button", { name: choice, exact: true }).click();
      await editPage.getByText(choice === "Apply change" ? /Your cart now has 2/ : /Your cart is unchanged/).waitFor();
      const actual = (await (await edits.request.get("/api/cart")).json()).cart;
      assert.equal(actual.items[0].quantity, choice === "Apply change" ? 2 : 1);
    }
    await edits.close();
    console.log("Passed Genie cart edit buttons and restored proposal state");
  } finally {
    await browser.close();
  }
}).then(() => process.exit(0), error => {
  console.error(error);
  process.exit(1);
});
