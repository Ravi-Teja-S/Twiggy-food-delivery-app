import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { inTransaction, query } from "@/lib/db";
import { estimateTravelMinutes } from "@/lib/delivery";
import { assertDishAllowed, cartFingerprint, isDishAllowed } from "@/lib/guardrails";
import { HttpError } from "@/lib/http";
import type {
  AuthenticatedUser,
  Cart,
  CartItem,
  Dish,
  Restaurant,
  UserProfile,
} from "@/lib/types";

type RestaurantRow = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  latitude: number;
  longitude: number;
  rating: string | number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
};

type DishRow = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: Dish["vegType"];
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: string | number;
};

type CartRow = {
  cart_id: string;
  restaurant_id: string;
  restaurant_name: string;
  dish_id: string;
  dish_name: string;
  veg_type: Dish["vegType"];
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: string | number;
  quantity: number;
};

type OrderRow = {
  id: string;
  user_id: string;
  restaurant_id: string;
  status: string;
  total_amount: number;
  eta_minutes: number;
  delivery_address: string | null;
  created_at: Date;
  updated_at: Date;
  cancelled_at: Date | null;
};

function mapRestaurant(row: RestaurantRow): Restaurant {
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    description: row.description,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    rating: Number(row.rating),
    openHours: row.open_hours,
    isOpen: row.is_open,
    priceBand: row.price_band,
  };
}

function mapDish(row: DishRow): Dish {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    name: row.name,
    vegType: row.veg_type,
    jainFriendly: row.jain_friendly,
    spiceLevel: row.spice_level,
    allergens: row.allergens,
    price: row.price,
    prepMinutes: row.prep_minutes,
    rating: Number(row.rating),
  };
}

function restaurantIsOpen(restaurant: Restaurant): boolean {
  if (!restaurant.isOpen) {
    return false;
  }
  const [opensAt, closesAt] = restaurant.openHours.split("-");
  if (!opensAt || !closesAt) {
    return false;
  }
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date());
  const toMinutes = (value: string): number | null => {
    const match = /^(\d{2}):(\d{2})$/.exec(value);
    if (!match) {
      return null;
    }
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours > 23 || minutes > 59) {
      return null;
    }
    return hours * 60 + minutes;
  };
  const currentMinutes = toMinutes(time);
  const openingMinutes = toMinutes(opensAt);
  const closingMinutes = toMinutes(closesAt);
  if (currentMinutes === null || openingMinutes === null || closingMinutes === null) {
    return false;
  }
  return openingMinutes <= closingMinutes
    ? currentMinutes >= openingMinutes && currentMinutes < closingMinutes
    : currentMinutes >= openingMinutes || currentMinutes < closingMinutes;
}

async function findRestaurantById(id: string): Promise<Restaurant | null> {
  const result = await query<RestaurantRow>(
    `SELECT id, name, city, cuisine, description, latitude, longitude, rating,
            open_hours, is_open, price_band
     FROM restaurants WHERE id = $1`,
    [id],
  );
  const row = result.rows[0];
  return row ? mapRestaurant(row) : null;
}

async function findDishById(id: string): Promise<Dish | null> {
  const result = await query<DishRow>(
    `SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level,
            allergens, price, prep_minutes, rating
     FROM dishes WHERE id = $1`,
    [id],
  );
  const row = result.rows[0];
  return row ? mapDish(row) : null;
}

async function readCartRows(client: PoolClient, userId: string): Promise<Cart> {
  const cartResult = await client.query<{
    id: string;
    restaurant_id: string | null;
    restaurant_name: string | null;
  }>(
    `SELECT c.id, c.restaurant_id, r.name AS restaurant_name
     FROM carts c LEFT JOIN restaurants r ON r.id = c.restaurant_id
     WHERE c.user_id = $1 AND c.status = 'ACTIVE'
     FOR UPDATE OF c`,
    [userId],
  );
  const cart = cartResult.rows[0];
  if (!cart) {
    return { id: null, restaurantId: null, restaurantName: null, items: [], totalAmount: 0 };
  }
  const itemResult = await client.query<CartRow>(
    `SELECT c.id AS cart_id, r.id AS restaurant_id, r.name AS restaurant_name,
            d.id AS dish_id, d.name AS dish_name, d.veg_type, d.jain_friendly,
            d.spice_level, d.allergens, d.price, d.prep_minutes, d.rating, ci.quantity
     FROM cart_items ci
     JOIN carts c ON c.id = ci.cart_id
     JOIN dishes d ON d.id = ci.dish_id
     JOIN restaurants r ON r.id = d.restaurant_id
     WHERE c.id = $1
     ORDER BY d.id`,
    [cart.id],
  );
  const items = itemResult.rows.map((row): CartItem => ({
    id: row.dish_id,
    restaurantId: row.restaurant_id,
    name: row.dish_name,
    vegType: row.veg_type,
    jainFriendly: row.jain_friendly,
    spiceLevel: row.spice_level,
    allergens: row.allergens,
    price: row.price,
    prepMinutes: row.prep_minutes,
    rating: Number(row.rating),
    quantity: row.quantity,
  }));
  return {
    id: cart.id,
    restaurantId: cart.restaurant_id,
    restaurantName: cart.restaurant_name,
    items,
    totalAmount: items.reduce((total, item) => total + item.price * item.quantity, 0),
  };
}

export async function viewCart(userId: string): Promise<Cart> {
  return inTransaction((client) => readCartRows(client, userId));
}

export async function searchRestaurants(
  profile: AuthenticatedUser,
  input: {
    city?: string | undefined;
    cuisine?: string | undefined;
    query?: string | undefined;
    vegetarian?: boolean | undefined;
    maxPrice?: number | undefined;
    minRating?: number | undefined;
    maxEtaMinutes?: number | undefined;
    spicy?: boolean | undefined;
  },
) {
  const city = input.city ?? profile.city;
  const restaurantResult = await query<RestaurantRow>(
    `SELECT r.id, r.name, r.city, r.cuisine, r.description, r.latitude, r.longitude,
            r.rating, r.open_hours, r.is_open, r.price_band
     FROM restaurants r
     WHERE lower(r.city) = lower($1)
       AND ($2::text IS NULL OR lower(r.cuisine) LIKE '%' || lower($2) || '%')
       AND ($3::numeric IS NULL OR r.rating >= $3)
       AND ($4::integer IS NULL OR EXISTS (
         SELECT 1 FROM dishes d
         WHERE d.restaurant_id = r.id AND d.price <= $4
       ))
       AND ($5::text IS NULL OR position($5 in lower(r.name)) > 0
         OR position($5 in lower(r.cuisine)) > 0
         OR EXISTS (
           SELECT 1 FROM dishes d
           WHERE d.restaurant_id = r.id AND position($5 in lower(d.name)) > 0
         ))
     ORDER BY r.rating DESC, r.id`,
    [
      city,
      input.cuisine ?? null,
      input.minRating ?? null,
      input.maxPrice ?? null,
      input.query?.trim().toLowerCase() || null,
    ],
  );
  const restaurants = restaurantResult.rows
    .map(mapRestaurant)
    .filter(restaurantIsOpen);
  if (restaurants.length === 0) {
    return [];
  }

  const dishesResult = await query<DishRow>(
    `SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level,
            d.allergens, d.price, d.prep_minutes, d.rating
     FROM dishes d
     JOIN restaurants r ON r.id = d.restaurant_id
     WHERE d.restaurant_id = ANY($1::text[])
       AND ($2::integer IS NULL OR d.price <= $2)
       AND ($3::boolean IS NULL OR ($3 = true AND d.veg_type = 'veg') OR $3 = false)
       AND ($4::boolean IS NULL OR ($4 = true AND d.spice_level >= 3) OR $4 = false)
       AND ($5::text IS NULL OR position($5 in lower(r.name)) > 0
         OR position($5 in lower(r.cuisine)) > 0
         OR position($5 in lower(d.name)) > 0)`,
    [
      restaurants.map((restaurant) => restaurant.id),
      input.maxPrice ?? profile.budget,
      input.vegetarian ?? (profile.diet === "veg" || profile.diet === "jain"),
      input.spicy ?? null,
      input.query?.trim().toLowerCase() || null,
    ],
  );
  const dishesByRestaurant = new Map<string, Dish[]>();
  for (const row of dishesResult.rows) {
    const dish = mapDish(row);
    if (!isDishAllowed(dish, profile)) {
      continue;
    }
    const dishes = dishesByRestaurant.get(dish.restaurantId) ?? [];
    dishes.push(dish);
    dishesByRestaurant.set(dish.restaurantId, dishes);
  }

  const matches: Array<{
    restaurant: Restaurant;
    fastestPrepMinutes: number;
  }> = [];
  for (const restaurant of restaurants) {
    const allowedDishes = dishesByRestaurant.get(restaurant.id) ?? [];
    if (allowedDishes.length === 0) {
      continue;
    }
    matches.push({
      restaurant,
      fastestPrepMinutes: Math.min(...allowedDishes.map((dish) => dish.prepMinutes)),
    });
  }

  const results: Array<{
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    isOpen: boolean;
    priceBand: number;
    fastestPrepMinutes: number;
    travelMinutes: number;
    etaMinutes: number;
    etaSource: "openrouteservice" | "haversine";
  }> = [];
  for (let index = 0; index < matches.length; index += 4) {
    const batch = matches.slice(index, index + 4);
    const estimates = await Promise.all(
      batch.map(({ restaurant }) => estimateTravelMinutes(restaurant, profile)),
    );
    batch.forEach(({ restaurant, fastestPrepMinutes }, batchIndex) => {
      const estimate = estimates[batchIndex];
      if (!estimate) {
        return;
      }
      const etaMinutes = fastestPrepMinutes + estimate.minutes;
      if (input.maxEtaMinutes !== undefined && etaMinutes > input.maxEtaMinutes) {
        return;
      }
      results.push({
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
        rating: restaurant.rating,
        isOpen: restaurant.isOpen,
        priceBand: restaurant.priceBand,
        fastestPrepMinutes,
        travelMinutes: estimate.minutes,
        etaMinutes,
        etaSource: estimate.source,
      });
    });
  }

  return results.sort((left, right) => left.etaMinutes - right.etaMinutes || right.rating - left.rating);
}

export async function getMenu(restaurantId: string, profile: AuthenticatedUser) {
  const restaurant = await findRestaurantById(restaurantId);
  if (!restaurant) {
    throw new HttpError(404, "Restaurant not found.");
  }
  const result = await query<DishRow>(
    `SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level,
            allergens, price, prep_minutes, rating
     FROM dishes WHERE restaurant_id = $1 ORDER BY id`,
    [restaurantId],
  );
  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      isOpen: restaurantIsOpen(restaurant),
    },
    dishes: result.rows.map(mapDish).filter((dish) => isDishAllowed(dish, profile)),
  };
}

export async function addToCart(
  user: AuthenticatedUser,
  dishId: string,
  quantity: number,
  budgetLimit?: number,
): Promise<Cart> {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new HttpError(400, "Quantity must be between 1 and 50.");
  }
  const dish = await findDishById(dishId);
  if (!dish) {
    throw new HttpError(404, "Dish not found.");
  }
  assertDishAllowed(dish, user);
  const restaurant = await findRestaurantById(dish.restaurantId);
  if (!restaurant || !restaurantIsOpen(restaurant)) {
    throw new HttpError(409, "This restaurant is closed and cannot take orders.");
  }
  if (restaurant.city.toLowerCase() !== user.city.toLowerCase()) {
    throw new HttpError(409, "Orders can only be placed from restaurants in your profile city.");
  }

  return inTransaction(async (client) => {
    const cartResult = await client.query<{ id: string; restaurant_id: string | null }>(
      `SELECT id, restaurant_id FROM carts
       WHERE user_id = $1 AND status = 'ACTIVE' FOR UPDATE`,
      [user.id],
    );
    let cart = cartResult.rows[0];
    if (!cart) {
      const id = randomUUID();
      await client.query(
        `INSERT INTO carts (id, user_id, restaurant_id) VALUES ($1, $2, $3)`,
        [id, user.id, dish.restaurantId],
      );
      cart = { id, restaurant_id: dish.restaurantId };
    } else if (cart.restaurant_id && cart.restaurant_id !== dish.restaurantId) {
      throw new HttpError(409, "A cart can contain dishes from only one restaurant.");
    } else if (!cart.restaurant_id) {
      await client.query("UPDATE carts SET restaurant_id = $1 WHERE id = $2", [dish.restaurantId, cart.id]);
    }

    const addResult = await client.query(
      `INSERT INTO cart_items (id, cart_id, dish_id, quantity)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (cart_id, dish_id) DO UPDATE
       SET quantity = cart_items.quantity + EXCLUDED.quantity
       WHERE cart_items.quantity + EXCLUDED.quantity <= 50`,
      [randomUUID(), cart.id, dishId, quantity],
    );
    if (addResult.rowCount !== 1) {
      throw new HttpError(409, "Dish quantity limit would be exceeded.");
    }
    const cartAfterInsert = await readCartRows(client, user.id);
    if (budgetLimit !== undefined && cartAfterInsert.totalAmount > budgetLimit) {
      throw new HttpError(
        409,
        `Adding this dish would exceed the requested budget of ₹${budgetLimit}.`,
      );
    }
    await client.query("UPDATE carts SET updated_at = now() WHERE id = $1", [cart.id]);
    return cartAfterInsert;
  });
}

export async function previewOrder(
  user: AuthenticatedUser,
  requestedBudget?: number,
) {
  const cart = await viewCart(user.id);
  if (!cart.id || !cart.restaurantId || cart.items.length === 0) {
    throw new HttpError(409, "Your cart is empty.");
  }
  const restaurant = await findRestaurantById(cart.restaurantId);
  if (!restaurant || !restaurantIsOpen(restaurant)) {
    throw new HttpError(409, "This restaurant is closed and cannot take orders.");
  }
  if (restaurant.city.toLowerCase() !== user.city.toLowerCase()) {
    throw new HttpError(409, "The restaurant is outside your profile city.");
  }
  for (const item of cart.items) {
    assertDishAllowed(item, user);
  }
  if (requestedBudget !== undefined && cart.totalAmount > requestedBudget) {
    throw new HttpError(409, `The cart exceeds your requested budget of ₹${requestedBudget}.`);
  }
  const prepMinutes = Math.max(...cart.items.map((item) => item.prepMinutes));
  const travel = await estimateTravelMinutes(restaurant, user);
  const etaMinutes = prepMinutes + travel.minutes;
  const confirmationId = randomUUID();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  await query(
    `INSERT INTO order_confirmations
       (id, user_id, cart_id, cart_fingerprint, total_amount, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      confirmationId,
      user.id,
      cart.id,
      cartFingerprint(cart.items.map((item) => ({
        dishId: item.id,
        quantity: item.quantity,
        unitPrice: item.price,
      }))),
      cart.totalAmount,
      expiresAt,
    ],
  );
  return {
    confirmationId,
    expiresAt: expiresAt.toISOString(),
    restaurantName: restaurant.name,
    items: cart.items,
    totalAmount: cart.totalAmount,
    etaMinutes,
    travelTimeSource: travel.source,
    requiresAdditionalConfirmation: cart.totalAmount > 2_000,
  };
}

export async function placeOrder(
  user: AuthenticatedUser,
  confirmationId: string,
  highValueConfirmed = false,
) {
  return inTransaction(async (client) => {
    const confirmationResult = await client.query<{
      id: string;
      cart_id: string;
      cart_fingerprint: string;
      total_amount: number;
      expires_at: Date;
      used_at: Date | null;
    }>(
      `SELECT id, cart_id, cart_fingerprint, total_amount, expires_at, used_at
       FROM order_confirmations
       WHERE id = $1 AND user_id = $2 FOR UPDATE`,
      [confirmationId, user.id],
    );
    const confirmation = confirmationResult.rows[0];
    if (!confirmation || confirmation.used_at || confirmation.expires_at <= new Date()) {
      throw new HttpError(409, "Confirmation id is invalid, expired, or already used.");
    }

    const cartResult = await client.query<{
      id: string;
      restaurant_id: string | null;
    }>(
      `SELECT id, restaurant_id FROM carts
       WHERE id = $1 AND user_id = $2 AND status = 'ACTIVE' FOR UPDATE`,
      [confirmation.cart_id, user.id],
    );
    const cartRecord = cartResult.rows[0];
    if (!cartRecord?.restaurant_id) {
      throw new HttpError(409, "The confirmed cart is no longer active.");
    }
    const cart = await readCartRows(client, user.id);
    const fingerprint = cartFingerprint(cart.items.map((item) => ({
      dishId: item.id,
      quantity: item.quantity,
      unitPrice: item.price,
    })));
    if (
      cart.id !== confirmation.cart_id ||
      fingerprint !== confirmation.cart_fingerprint ||
      cart.totalAmount !== confirmation.total_amount
    ) {
      throw new HttpError(409, "The cart changed after preview. Preview it again before ordering.");
    }
    if (cart.totalAmount > 2_000 && !highValueConfirmed) {
      throw new HttpError(428, "Orders above ₹2,000 require explicit additional confirmation.");
    }

    const restaurant = await findRestaurantById(cartRecord.restaurant_id);
    if (!restaurant || !restaurantIsOpen(restaurant)) {
      throw new HttpError(409, "This restaurant is closed and cannot take orders.");
    }
    if (restaurant.city.toLowerCase() !== user.city.toLowerCase()) {
      throw new HttpError(409, "The restaurant is outside your profile city.");
    }
    for (const item of cart.items) {
      assertDishAllowed(item, user);
    }
    const travel = await estimateTravelMinutes(restaurant, user);
    const etaMinutes = Math.max(...cart.items.map((item) => item.prepMinutes)) + travel.minutes;
    const orderId = randomUUID();
    await client.query(
      `INSERT INTO orders
         (id, user_id, restaurant_id, status, total_amount, eta_minutes, delivery_address)
       VALUES ($1, $2, $3, 'PLACED', $4, $5, $6)`,
      [orderId, user.id, restaurant.id, cart.totalAmount, etaMinutes, user.address ?? null],
    );
    for (const item of cart.items) {
      await client.query(
        `INSERT INTO order_items (id, order_id, dish_id, dish_name, unit_price, quantity)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [randomUUID(), orderId, item.id, item.name, item.price, item.quantity],
      );
    }
    await client.query("UPDATE carts SET status = 'CHECKED_OUT', updated_at = now() WHERE id = $1", [cart.id]);
    await client.query("UPDATE order_confirmations SET used_at = now() WHERE id = $1", [confirmation.id]);

    return {
      id: orderId,
      status: "PLACED",
      totalAmount: cart.totalAmount,
      etaMinutes,
      travelTimeSource: travel.source,
      restaurantName: restaurant.name,
      createdAt: new Date().toISOString(),
    };
  });
}

function statusAtCurrentTime(row: OrderRow): string {
  if (row.status === "CANCELLED" || row.status === "DELIVERED") {
    return row.status;
  }
  const elapsedSeconds = Math.max(0, (Date.now() - row.created_at.getTime()) / 1000);
  return (
    elapsedSeconds >= 60 ? "DELIVERED" :
    elapsedSeconds >= 35 ? "OUT_FOR_DELIVERY" :
    elapsedSeconds >= 15 ? "PREPARING" :
    elapsedSeconds >= 5 ? "ACCEPTED" :
    "PLACED"
  );
}

async function advanceOrder(row: OrderRow): Promise<OrderRow> {
  const nextStatus = statusAtCurrentTime(row);
  if (nextStatus === row.status) {
    return row;
  }
  const updated = await query<OrderRow>(
    `UPDATE orders SET status = $1, updated_at = now()
     WHERE id = $2 AND user_id = $3 RETURNING *`,
    [nextStatus, row.id, row.user_id],
  );
  const result = updated.rows[0];
  if (!result) {
    throw new Error("Order lifecycle update returned no order.");
  }
  return result;
}

export async function trackOrder(userId: string, orderId: string) {
  const result = await query<OrderRow>(
    `SELECT * FROM orders WHERE id = $1 AND user_id = $2`,
    [orderId, userId],
  );
  const row = result.rows[0];
  if (!row) {
    throw new HttpError(404, "Order not found.");
  }
  const order = await advanceOrder(row);
  return {
    id: order.id,
    status: order.status,
    totalAmount: order.total_amount,
    etaMinutes: order.eta_minutes,
    createdAt: order.created_at.toISOString(),
    updatedAt: order.updated_at.toISOString(),
  };
}

export async function cancelOrder(userId: string, orderId: string) {
  return inTransaction(async (client) => {
    const result = await client.query<OrderRow>(
      `SELECT * FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE`,
      [orderId, userId],
    );
    const order = result.rows[0];
    if (!order) {
      throw new HttpError(404, "Order not found.");
    }
    const currentStatus = statusAtCurrentTime(order);
    if (currentStatus === "CANCELLED") {
      return { id: orderId, status: "CANCELLED" };
    }
    if (currentStatus === "OUT_FOR_DELIVERY" || currentStatus === "DELIVERED") {
      throw new HttpError(409, "An order can no longer be cancelled after it is out for delivery.");
    }
    await client.query(
      `UPDATE orders SET status = 'CANCELLED', cancelled_at = now(), updated_at = now()
       WHERE id = $1 AND user_id = $2`,
      [orderId, userId],
    );
    return { id: orderId, status: "CANCELLED" };
  });
}

export async function listOrders(userId: string) {
  const result = await query<OrderRow>(
    `SELECT * FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [userId],
  );
  const orders = [];
  for (const row of result.rows) {
    const order = await advanceOrder(row);
    orders.push({
      id: order.id,
      status: order.status,
      totalAmount: order.total_amount,
      etaMinutes: order.eta_minutes,
      createdAt: order.created_at.toISOString(),
      updatedAt: order.updated_at.toISOString(),
    });
  }
  return orders;
}

export function isRestaurantAvailable(restaurant: Restaurant): boolean {
  return restaurantIsOpen(restaurant);
}

export function isDishForUser(dish: Dish, user: AuthenticatedUser): boolean {
  return isDishAllowed(dish, user);
}

export type ProfileForDelivery = Pick<UserProfile, "city" | "latitude" | "longitude">;
