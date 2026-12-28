import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { evaluationRest, postEvalProfile, requestEvalToken } from "./eval-http.js";
import { withCompetitionService } from "./competition-service.js";

const profile = { diet: "veg", city: "Pune", allergens: ["milk"], budget: 750 };
const tools = ["search_dishes", "search_restaurants", "get_menu", "add_to_cart", "replace_cart_item", "remove_cart_item",
  "view_cart", "preview_order", "place_order", "track_order", "cancel_order"];

await withCompetitionService(async (baseUrl, db) => {
  for (const invalid of [{ diet: "invalid" }, { allergens: "milk" }, { city: " " }, { budget: -1 }]) {
    const response = await postEvalProfile(baseUrl, { ...profile, ...invalid });
    assert.equal(response.status, 400);
    assert.equal(response.headers.has("set-cookie"), false);
    const body = await response.json();
    assert.equal(body.error, "Invalid request.");
    assert.ok(!("token" in body));
  }

  // Fail the second insert in a fresh disposable database. An orphan diner
  // has no public lookup, so check this transaction invariant here.
  await db.query("ALTER TABLE auth_sessions ADD CONSTRAINT simulate_failure CHECK (false)");
  try {
    const failed = await postEvalProfile(baseUrl, profile);
    assert.equal(failed.status, 500);
    assert.ok(!("token" in await failed.json()));
    assert.equal((await db.query("SELECT 1 FROM users")).rowCount, 0);
    console.log("Passed evaluation issuance rollback");
  } finally {
    await db.query("ALTER TABLE auth_sessions DROP CONSTRAINT simulate_failure");
  }

  const clients: Client[] = [];
  async function diner(diet: string) {
    const token = await requestEvalToken(baseUrl, { ...profile, diet });
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    const client = new Client({ name: "competition", version: "1" });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseUrl), {
      requestInit: { headers, credentials: "omit" },
    }));
    const listed = await client.listTools();
    for (const name of tools) assert.ok(listed.tools.some(tool => tool.name === name), name);

    const rest = evaluationRest(baseUrl, token);
    async function call(name: string, args: Record<string, unknown> = {}, error?: RegExp): Promise<Record<string, unknown>> {
      const result = await client.callTool({ name, arguments: args });
      if (error) {
        assert.equal(result.isError, true, name);
        assert.match(JSON.stringify(result.content), error);
        return {};
      }
      const data = result.structuredContent;
      assert.ok(!result.isError && data && typeof data === "object", `${name} failed`);
      return data as Record<string, unknown>;
    }
    const { user } = await rest("profile");
    assert.ok(user.id);
    assert.deepEqual({ diet: user.diet, city: user.city, allergens: user.allergens, budget: user.budget },
      { ...profile, diet });
    for (const key of ["address", "latitude", "longitude"]) assert.equal(user[key], undefined);
    async function rejectApproval(input: { confirmationId: unknown }, reason: RegExp) {
      await call("place_order", input, reason);
      await rest("orders/place", "POST", input, 409);
    }
    return { token, id: user.id, rest, call, rejectApproval };
  }

  try {
    const [a, b] = await Promise.all([diner("veg"), diner("veg")]);
    const diners = [a, b];
    for (const diet of ["veg", "jain", "eggetarian", "nonveg"]) diners.push(await diner(diet));
    assert.equal(new Set(diners.map(d => d.token)).size, diners.length);
    assert.equal(new Set(diners.map(d => d.id)).size, diners.length);
    const expiredDiner = diners[2];
    assert.ok(expiredDiner);
    await db.query(`UPDATE auth_sessions SET created_at = now() - interval '13 hours',
      expires_at = now() - interval '1 hour' WHERE user_id = $1`, [expiredDiner.id]);
    await expiredDiner.rest("profile", "GET", undefined, 401);
    const expiredAccess = await fetch(baseUrl + "/mcp", {
      method: "POST", headers: { Authorization: "Bearer " + expiredDiner.token },
    });
    assert.equal(expiredAccess.status, 401);
    console.log("Passed profiles, concurrent issuance and MCP discovery");

    // Use a window extending well beyond the run, even around midnight IST.
    await db.query(`
      INSERT INTO restaurants (id, name, city, cuisine, description, latitude, longitude, rating, open_hours, is_open, price_band)
      VALUES ('test', 'Kitchen', 'Pune', 'Indian', 'Local fixture', 18.52, 73.85, 4,
        CASE WHEN extract(hour FROM now() AT TIME ZONE 'Asia/Kolkata') < 12
          THEN '00:00-18:00' ELSE '12:00-06:00' END, true, 1);
      INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
      VALUES ('rice', 'test', 'Rice', 'veg', true, 1, '{}', 100, 10, 4),
             ('paneer', 'test', 'Paneer', 'veg', false, 1, '{dairy}', 100, 10, 4),
             ('chicken', 'test', 'Chicken', 'nonveg', false, 1, '{}', 100, 10, 4);
    `);
    const approved = (confirmationId: unknown) => ({ confirmationId, deliveryConfirmed: true });
    const removal = await diner("nonveg");
    await removal.call("add_to_cart", { dishId: "rice", quantity: 2 });
    await removal.call("add_to_cart", { dishId: "chicken" });
    const prior = await removal.call("preview_order");
    await a.call("remove_cart_item", { dishId: "rice" }, /no active cart|not in the active cart/i);
    const remaining = await removal.call("remove_cart_item", { dishId: "rice" });
    assert.equal((await removal.rest("cart")).cart.totalAmount, 100);
    assert.deepEqual(remaining.cart, (await removal.rest("cart")).cart);
    await removal.call("remove_cart_item", { dishId: "rice" }, /not in the active cart/i);
    await removal.call("add_to_cart", { dishId: "rice", quantity: 2 });
    await removal.rejectApproval(approved(prior.confirmationId), /invalid/);
    await removal.call("remove_cart_item", { dishId: "chicken" });
    await removal.call("remove_cart_item", { dishId: "rice" });
    const empty = (await removal.rest("cart")).cart;
    assert.deepEqual(empty.items, []);
    assert.equal(empty.totalAmount, 0);
    assert.equal(empty.restaurantId, null);
    console.log("Passed cart removal, ownership and preview invalidation");

    await a.call("add_to_cart", { dishId: "chicken" }, /saved diet/);
    await a.call("add_to_cart", { dishId: "paneer" }, /allergen/);
    assert.deepEqual((await a.rest("cart")).cart.items, []);
    await a.call("add_to_cart", { dishId: "rice" });
    assert.deepEqual((await b.rest("cart")).cart.items, []);
    assert.deepEqual((await b.call("view_cart")).cart, (await b.rest("cart")).cart);
    assert.deepEqual((await a.call("view_cart")).cart, (await a.rest("cart")).cart);
    await b.rest("cart", "POST", { dishId: "rice", quantity: 2 });
    assert.equal((await a.rest("cart")).cart.totalAmount, 100);
    assert.equal((await b.rest("cart")).cart.totalAmount, 200);
    await b.rest("profile", "PATCH", { budget: 900, id: a.id });
    assert.equal((await a.rest("profile")).user.budget, 750);
    assert.equal((await b.rest("profile")).user.budget, 900);
    console.log("Passed diet, allergen, profile and cart isolation");

    await a.call("place_order", { deliveryConfirmed: true }, /confirmationId/i);
    await a.rest("orders/place", "POST", { deliveryConfirmed: true }, 400);
    const expired = await a.rest("orders/preview", "POST", {});
    // Age only this preview in the disposable database, avoiding a ten-minute sleep.
    await db.query("UPDATE order_confirmations SET expires_at = now() - interval '1 minute' WHERE id = $1",
      [expired.confirmationId]);
    await a.rejectApproval(approved(expired.confirmationId), /expired/);

    const changed = await a.call("preview_order");
    await a.call("add_to_cart", { dishId: "rice" });
    await a.rejectApproval(approved(changed.confirmationId), /changed/);
    const preview = await a.call("preview_order");
    assert.deepEqual(preview.deliveryLocation, { address: "", city: "Pune", hasPin: false });
    assert.equal(preview.totalAmount, 200);
    const approval = approved(preview.confirmationId);
    await a.call("place_order", { confirmationId: preview.confirmationId }, /deliveryConfirmed/i);
    // B has the same items and total, but cannot use A's approval.
    await b.rejectApproval(approval, /invalid/);
    assert.deepEqual((await a.rest("orders")).orders, []);
    assert.deepEqual((await b.rest("orders")).orders, []);

    const order = await a.call("place_order", approval);
    assert.equal(order.status, "PLACED");
    assert.equal(order.totalAmount, 200);
    const orderId = order.id;
    assert.ok(typeof orderId === "string" && orderId);
    await a.rejectApproval(approval, /already used/);
    await b.call("track_order", { orderId }, /Order not found/);
    await b.call("cancel_order", { orderId }, /Order not found/);
    for (const method of ["GET", "DELETE"]) await b.rest(`orders/${orderId}`, method, undefined, 404);
    assert.deepEqual((await b.rest("orders")).orders, []);
    assert.equal((await b.rest("cart")).cart.totalAmount, 200);
    assert.deepEqual((await a.rest("cart")).cart.items, []);
    const orders = (await a.rest("orders")).orders;
    assert.equal(orders.length, 1);
    assert.equal(orders[0].id, orderId);
    const tracked = await a.call("track_order", { orderId });
    assert.equal(tracked.id, orderId);
    assert.notEqual(tracked.status, "CANCELLED");
    console.log("Passed confirmation checks, single placement and order ownership");
  } finally {
    await Promise.all(clients.map(client => client.close()));
  }
}).then(() => process.exit(0), error => {
  console.error(error);
  process.exit(1);
});
