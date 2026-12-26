import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { inTransaction, query } from "@/lib/db";
import { estimateTravelMinutes, localTravelEstimate } from "@/lib/delivery";
import { canonicalCity, sameCity } from "@/lib/cities";
import { assertDeliveryConfirmed, assertDishAllowed, cartFingerprint, evaluateDishOrderability } from "@/lib/guardrails";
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

type ShoppingConstraints = {
  budgetLimit?: number;
  allergens: string[];
  diet?: AuthenticatedUser["diet"];
  maxEtaMinutes?: number;
  spicy?: boolean;
};

function readShoppingConstraints(value: unknown): ShoppingConstraints {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { allergens: [] };
  const state = value as Partial<ShoppingConstraints>;
  return {
    allergens: Array.isArray(state.allergens) ? state.allergens.filter((item): item is string => typeof item === "string") : [],
    ...(typeof state.budgetLimit === "number" ? { budgetLimit: state.budgetLimit } : {}),
    ...(state.diet === "veg" || state.diet === "jain" || state.diet === "eggetarian" || state.diet === "nonveg" ? { diet: state.diet } : {}),
    ...(typeof state.maxEtaMinutes === "number" ? { maxEtaMinutes: state.maxEtaMinutes } : {}),
    ...(typeof state.spicy === "boolean" ? { spicy: state.spicy } : {}),
  };
}

function applyShoppingConstraints(user: AuthenticatedUser, state: ShoppingConstraints): AuthenticatedUser {
  const rank = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 } as const;
  const diet = state.diet && rank[state.diet] > rank[user.diet] ? state.diet : user.diet;
  return { ...user, diet, allergens: [...new Set([...user.allergens, ...state.allergens])] };
}

function stricterBudget(requestedBudget: number | undefined, cycleBudget: number | undefined): number | undefined {
  if (requestedBudget === undefined) return cycleBudget;
  if (cycleBudget === undefined) return requestedBudget;
  return Math.min(requestedBudget, cycleBudget);
}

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

function restaurantIsOpen(restaurant: Pick<Restaurant, "isOpen" | "openHours">): boolean {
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

async function findRestaurantById(id: string, client?: PoolClient): Promise<Restaurant | null> {
  const sql = `SELECT id, name, city, cuisine, description, latitude, longitude, rating,
            open_hours, is_open, price_band
     FROM restaurants WHERE id = $1`;
  const result = client ? await client.query<RestaurantRow>(sql, [id]) : await query<RestaurantRow>(sql, [id]);
  const row = result.rows[0];
  return row ? mapRestaurant(row) : null;
}

export async function getRestaurantDetails(restaurantId: string) {
  const restaurant = await findRestaurantById(restaurantId);
  if (!restaurant) throw new HttpError(404, "Restaurant not found.");
  return {
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    description: restaurant.description,
    rating: restaurant.rating,
    isOpen: restaurantIsOpen(restaurant),
    openHours: restaurant.openHours,
  };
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

export async function abandonActiveCart(userId: string): Promise<void> {
  await inTransaction(async (client) => {
    const result = await client.query<{ id: string }>(
      "SELECT id FROM carts WHERE user_id = $1 AND status = 'ACTIVE' FOR UPDATE",
      [userId],
    );
    const cart = result.rows[0];
    if (cart) {
      await client.query("UPDATE carts SET status = 'ABANDONED', updated_at = now() WHERE id = $1", [cart.id]);
    }
    await client.query(
      "UPDATE user_shopping_state SET constraints = '{}'::jsonb, updated_at = now() WHERE user_id = $1",
      [userId],
    );
  });
}

export async function cancelActiveCartAndPreview(userId: string): Promise<Cart> {
  return inTransaction(async (client) => {
    const cartResult = await client.query<{ id: string }>(
      "SELECT id FROM carts WHERE user_id = $1 AND status = 'ACTIVE' FOR UPDATE",
      [userId],
    );
    const cart = cartResult.rows[0];
    await client.query(
      "UPDATE order_confirmations SET used_at = COALESCE(used_at, now()) WHERE user_id = $1 AND used_at IS NULL",
      [userId],
    );
    await client.query(
      `UPDATE chat_sessions
       SET pending_confirmation_id = NULL, pending_high_value_amount = NULL, updated_at = now()
       WHERE user_id = $1 AND pending_confirmation_id IS NOT NULL`,
      [userId],
    );
    if (cart) {
      await client.query("UPDATE carts SET status = 'ABANDONED', updated_at = now() WHERE id = $1", [cart.id]);
    }
    await client.query(
      "UPDATE user_shopping_state SET constraints = '{}'::jsonb, updated_at = now() WHERE user_id = $1",
      [userId],
    );
    return { id: null, restaurantId: null, restaurantName: null, items: [], totalAmount: 0 };
  });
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
  const city = canonicalCity(input.city ?? profile.city);
  if (!city) return [];
  const etaProfile = sameCity(city, profile.city)
    ? profile
    : { ...profile, city, latitude: undefined, longitude: undefined };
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
       AND ($4::boolean IS NULL OR (d.spice_level >= 3) = $4)
       AND ($5::text IS NULL OR position($5 in lower(r.name)) > 0
         OR position($5 in lower(r.cuisine)) > 0
         OR position($5 in lower(d.name)) > 0)`,
    [
      restaurants.map((restaurant) => restaurant.id),
      input.maxPrice ?? null,
      input.vegetarian ?? null,
      input.spicy ?? null,
      input.query?.trim().toLowerCase() || null,
    ],
  );
  const dishesByRestaurant = new Map<string, Dish[]>();
  for (const row of dishesResult.rows) {
    const dish = mapDish(row);
    const dishes = dishesByRestaurant.get(dish.restaurantId) ?? [];
    dishes.push(dish);
    dishesByRestaurant.set(dish.restaurantId, dishes);
  }

  const matches: Array<{
    restaurant: Restaurant;
    fastestPrepMinutes: number;
  }> = [];
  for (const restaurant of restaurants) {
    const matchingDishes = dishesByRestaurant.get(restaurant.id) ?? [];
    if (matchingDishes.length === 0) {
      continue;
    }
    matches.push({
      restaurant,
      fastestPrepMinutes: Math.min(...matchingDishes.map((dish) => dish.prepMinutes)),
    });
  }

  const results: Array<{
    latitude: number;
    longitude: number;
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
    etaSource: "google_routes" | "haversine";
  }> = [];
  for (const { restaurant, fastestPrepMinutes } of matches) {
    const estimate = localTravelEstimate(restaurant, etaProfile);
    const etaMinutes = fastestPrepMinutes + estimate.minutes;
    if (input.maxEtaMinutes !== undefined && etaMinutes > input.maxEtaMinutes) {
      continue;
    }
    results.push({
      latitude: restaurant.latitude,
      longitude: restaurant.longitude,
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
  }

  return results.sort((left, right) => left.etaMinutes - right.etaMinutes || right.rating - left.rating);
}

export async function getFeaturedMenus(
  restaurants: Awaited<ReturnType<typeof searchRestaurants>>,
  profile: AuthenticatedUser,
) {
  const featured = [...restaurants]
    .sort((a, b) => b.rating - a.rating || a.etaMinutes - b.etaMinutes)
    .slice(0, 24);
  if (!featured.length) return [];

  // Search filters select restaurants. Recommendations use their full menus.
  const { rows } = await query<DishRow>(
    `SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level,
            allergens, price, prep_minutes, rating
     FROM dishes WHERE restaurant_id = ANY($1::text[]) ORDER BY restaurant_id, id`,
    [featured.map(({ id }) => id)],
  );
  const groups = new Map<string, Dish[]>();
  for (const row of rows) {
    const dishes = groups.get(row.restaurant_id) ?? [];
    dishes.push(mapDish(row));
    groups.set(row.restaurant_id, dishes);
  }
  return featured.map((restaurant) => ({
    restaurant,
    dishes: (groups.get(restaurant.id) ?? []).map((dish) => ({
      ...dish,
      orderability: evaluateDishOrderability(dish, profile),
    })),
  }));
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
    dishes: result.rows.map(mapDish).map((dish) => ({
      ...dish,
      orderability: evaluateDishOrderability(dish, profile),
    })),
  };
}

export type DishDiscoveryInput = {
  city?: string | undefined;
  cuisines: string[];
  query?: string | undefined;
  equivalentNames?: string[] | undefined;
  similarDishes?: string[] | undefined;
  vegetarian?: boolean | undefined;
  maxPrice?: number | undefined;
  minRating?: number | undefined;
  maxEtaMinutes?: number | undefined;
  spicy?: boolean | undefined;
  cursor?: string | undefined;
};

function decodeDishDiscoveryCursor(cursor: string | undefined): number | undefined {
  if (!cursor) return undefined;
  if (/^\d+$/.test(cursor)) {
    const offset = Number(cursor);
    return offset <= 500 ? offset : undefined;
  }
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
    const offset = (value as { offset?: unknown }).offset;
    return Number.isInteger(offset) && Number(offset) >= 0 && Number(offset) <= 500 ? Number(offset) : undefined;
  } catch {
    return undefined;
  }
}

function normalizeDiscoveryText(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/biriyani|biryanis/g, "biryani").replace(/parantha/g, "paratha").replace(/[^a-z0-9]+/g, " ").trim();
}

// The model proposes names, never IDs. Match them only against filtered menu rows.
export function createDishMatcher(input: Pick<DishDiscoveryInput, "query" | "equivalentNames" | "similarDishes">) {
  const terms = (name: string) => normalizeDiscoveryText(name).split(/\s+/).filter(Boolean);
  const equivalents = [input.query ?? "", ...(input.equivalentNames ?? [])].map(terms);
  const alternatives = (input.similarDishes ?? []).map(terms);
  return (name: string) => {
    if (!input.query) return { exactMatch: false, preference: 0 };
    const words = new Set(terms(name));
    const matches = (tokens: string[]) => tokens.length > 0 && tokens.every(token => words.has(token));
    if (equivalents.some(matches)) return { exactMatch: true, preference: 0 };
    const index = alternatives.findIndex(matches);
    return { exactMatch: false, preference: index < 0 ? -1 : index + 1 };
  };
}

/** Search relevant open restaurant menus and return catalog matches with their server-calculated orderability. */
export async function searchDishes(profile: AuthenticatedUser, rawInput: DishDiscoveryInput) {
  const offsetFromCursor = decodeDishDiscoveryCursor(rawInput.cursor);
  if (rawInput.cursor && offsetFromCursor === undefined) throw new HttpError(400, "That dish search cursor is invalid. Start a new dish search.");
  const input = rawInput;
  const restaurants = await searchRestaurants(profile, {
    city: input.city,
    vegetarian: input.vegetarian,
    maxPrice: input.maxPrice,
    minRating: input.minRating,
    maxEtaMinutes: input.maxEtaMinutes,
    spicy: input.spicy,
  });
  const allowedCuisines = new Set(input.cuisines.map((cuisine) => cuisine.toLocaleLowerCase()));
  const relevantRestaurants = restaurants.filter((restaurant) =>
    allowedCuisines.size === 0 || allowedCuisines.has(restaurant.cuisine.toLocaleLowerCase()));
  const cuisines = input.cuisines;
  const searchContext = {
    city: input.city ?? profile.city,
    cuisines,
    ...(input.query ? { query: input.query } : {}),
    ...(input.equivalentNames ? { equivalentNames: input.equivalentNames } : {}),
    ...(input.similarDishes ? { similarDishes: input.similarDishes } : {}),
    ...(input.vegetarian === undefined ? {} : { vegetarian: input.vegetarian }),
    ...(input.maxPrice === undefined ? {} : { maxPrice: input.maxPrice }),
    ...(input.minRating === undefined ? {} : { minRating: input.minRating }),
    ...(input.maxEtaMinutes === undefined ? {} : { maxEtaMinutes: input.maxEtaMinutes }),
    ...(input.spicy === undefined ? {} : { spicy: input.spicy }),
  };
  if (relevantRestaurants.length === 0) return { dishes: [], nextCursor: null, hasMore: false, cuisines, searchContext };

  const result = await query<DishRow>(
    `SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level,
            d.allergens, d.price, d.prep_minutes, d.rating
     FROM dishes d WHERE d.restaurant_id = ANY($1::text[])
       AND ($2::integer IS NULL OR d.price <= $2)
       AND ($3::boolean IS NULL OR ($3 = true AND d.veg_type = 'veg') OR $3 = false)
       AND ($4::boolean IS NULL OR (d.spice_level >= 3) = $4)
     ORDER BY d.id`,
    [relevantRestaurants.map((restaurant) => restaurant.id), input.maxPrice ?? null, input.vegetarian ?? null, input.spicy ?? null],
  );
  const restaurantById = new Map(relevantRestaurants.map((restaurant) => [restaurant.id, restaurant]));
  const match = createDishMatcher(input);
  const availableDishes = result.rows.flatMap((row) => {
    const dish = mapDish(row);
    const restaurant = restaurantById.get(dish.restaurantId);
    if (!restaurant || (input.minRating !== undefined && restaurant.rating < input.minRating)) return [];
    const orderability = evaluateDishOrderability(dish, profile);
    const etaMinutes = restaurant.etaMinutes - restaurant.fastestPrepMinutes + dish.prepMinutes;
    if (input.maxEtaMinutes !== undefined && etaMinutes > input.maxEtaMinutes) return [];
    return [{
      ...dish,
      restaurantName: restaurant.name,
      cuisine: restaurant.cuisine,
      etaMinutes,
      orderability,
      match: match(dish.name),
    }];
  });
  const exactDishes = availableDishes.filter((dish) => dish.match.exactMatch);
  const candidates = exactDishes.length ? exactDishes : availableDishes.filter(d => d.match.preference >= 0);
  const dishes = candidates.sort((left, right) =>
    left.match.preference - right.match.preference || right.rating - left.rating || left.etaMinutes - right.etaMinutes || left.name.localeCompare(right.name));

  const offset = offsetFromCursor ?? 0;
  const page = dishes.slice(offset, offset + 3).map(({ match, ...dish }) => ({ ...dish, exactMatch: match.exactMatch }));
  const nextOffset = offset + page.length;
  const hasMore = nextOffset < dishes.length;
  const nextCursor = hasMore ? String(nextOffset) : null;
  return { dishes: page, nextCursor, hasMore, cuisines, searchContext };
}

export async function addToCart(
  user: AuthenticatedUser,
  dishId: string,
  quantity: number,
  budgetLimit?: number,
  replaceExistingRestaurant = false,
  expectedExistingRestaurantId?: string,
): Promise<Cart> {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new HttpError(400, "Quantity must be between 1 and 50.");
  }
  const dish = await findDishById(dishId);
  if (!dish) {
    throw new HttpError(404, "Dish not found.");
  }
  const stateResult = await query<{ constraints: unknown }>(
    "SELECT constraints FROM user_shopping_state WHERE user_id = $1",
    [user.id],
  );
  const state = readShoppingConstraints(stateResult.rows[0]?.constraints);
  const effectiveUser = applyShoppingConstraints(user, state);
  assertDishAllowed(dish, effectiveUser);
  const restaurant = await findRestaurantById(dish.restaurantId);
  if (!restaurant || !restaurantIsOpen(restaurant)) {
    throw new HttpError(409, "This restaurant is closed and cannot take orders.");
  }
  if (!sameCity(restaurant.city, effectiveUser.city)) {
    throw new HttpError(409, `Orders can only be delivered within one city. This restaurant is in ${restaurant.city}, but your Delivery City is ${effectiveUser.city}.`);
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
      if (!replaceExistingRestaurant) {
        throw new HttpError(409, "A cart can contain dishes from only one restaurant.");
      }
      if (expectedExistingRestaurantId && cart.restaurant_id !== expectedExistingRestaurantId) {
        throw new HttpError(409, "Your cart changed while you were choosing. Review the current cart before switching restaurants.");
      }
      await client.query(
        "UPDATE carts SET status = 'ABANDONED', updated_at = now() WHERE id = $1",
        [cart.id],
      );
      const id = randomUUID();
      await client.query(
        "INSERT INTO carts (id, user_id, restaurant_id) VALUES ($1, $2, $3)",
        [id, user.id, dish.restaurantId],
      );
      cart = { id, restaurant_id: dish.restaurantId };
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
    const effectiveBudget = stricterBudget(budgetLimit, state.budgetLimit);
    if (effectiveBudget !== undefined && cartAfterInsert.totalAmount > effectiveBudget) {
      throw new HttpError(
        409,
        `Adding this dish would exceed the requested budget of ₹${effectiveBudget}.`,
      );
    }
    await client.query("UPDATE carts SET updated_at = now() WHERE id = $1", [cart.id]);
    return cartAfterInsert;
  });
}

export async function updateCartItemQuantity(
  user: AuthenticatedUser,
  dishId: string,
  quantity: number,
): Promise<Cart> {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 50) {
    throw new HttpError(400, "Quantity must be between 0 and 50.");
  }
  const stateResult = await query<{ constraints: unknown }>(
    "SELECT constraints FROM user_shopping_state WHERE user_id = $1",
    [user.id],
  );
  const state = readShoppingConstraints(stateResult.rows[0]?.constraints);

  return inTransaction(async (client) => {
    const cartResult = await client.query<{ id: string }>(
      "SELECT id FROM carts WHERE user_id = $1 AND status = 'ACTIVE' FOR UPDATE",
      [user.id],
    );
    const cart = cartResult.rows[0];
    if (!cart) throw new HttpError(404, "There is no active cart.");

    const itemResult = await client.query<{ dish_id: string; quantity: number }>(
      "SELECT dish_id, quantity FROM cart_items WHERE cart_id = $1 AND dish_id = $2 FOR UPDATE",
      [cart.id, dishId],
    );
    if (!itemResult.rows[0]) throw new HttpError(404, "That dish is not in the active cart.");

    if (quantity === 0) {
      await client.query("DELETE FROM cart_items WHERE cart_id = $1 AND dish_id = $2", [cart.id, dishId]);
      await client.query(
        `UPDATE carts SET restaurant_id = NULL, updated_at = now()
         WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM cart_items WHERE cart_id = $1)`,
        [cart.id],
      );
    } else {
      await client.query(
        "UPDATE cart_items SET quantity = $3 WHERE cart_id = $1 AND dish_id = $2",
        [cart.id, dishId, quantity],
      );
    }

    const updatedCart = await readCartRows(client, user.id);
    if (quantity > itemResult.rows[0].quantity &&
      state.budgetLimit !== undefined && updatedCart.totalAmount > state.budgetLimit) {
      throw new HttpError(409, `The cart exceeds your requested budget of ₹${state.budgetLimit}.`);
    }
    await client.query("UPDATE carts SET updated_at = now() WHERE id = $1", [cart.id]);
    return updatedCart;
  });
}

export async function replaceCartItem(
  user: AuthenticatedUser,
  existingDishId: string,
  replacementDishId: string,
  quantity?: number,
  budgetLimit?: number,
): Promise<Cart> {
  const stateResult = await query<{ constraints: unknown }>(
    "SELECT constraints FROM user_shopping_state WHERE user_id = $1",
    [user.id],
  );
  const state = readShoppingConstraints(stateResult.rows[0]?.constraints);
  const effectiveUser = applyShoppingConstraints(user, state);
  const replacement = await findDishById(replacementDishId);
  if (!replacement) throw new HttpError(404, "Replacement dish not found.");
  assertDishAllowed(replacement, effectiveUser);
  if (state.spicy !== undefined && (state.spicy ? replacement.spiceLevel < 3 : replacement.spiceLevel > 2)) {
    throw new HttpError(409, "The replacement dish does not match the active spice preference.");
  }
  const restaurant = await findRestaurantById(replacement.restaurantId);
  if (!restaurant || !restaurantIsOpen(restaurant)) {
    throw new HttpError(409, "This restaurant is closed and cannot take orders.");
  }
  if (!sameCity(restaurant.city, effectiveUser.city)) {
    throw new HttpError(409, `Orders can only be delivered within one city. This restaurant is in ${restaurant.city}, but your Delivery City is ${effectiveUser.city}.`);
  }
  const travel = await estimateTravelMinutes(restaurant, effectiveUser);
  const eta = replacement.prepMinutes + travel.minutes;
  if (state.maxEtaMinutes !== undefined && eta > state.maxEtaMinutes) {
    throw new HttpError(409, `The replacement dish ETA is ${eta} minutes, above your ${state.maxEtaMinutes}-minute limit.`);
  }

  return inTransaction(async (client) => {
    const cartResult = await client.query<{ id: string; restaurant_id: string | null }>(
      `SELECT id, restaurant_id FROM carts WHERE user_id = $1 AND status = 'ACTIVE' FOR UPDATE`,
      [user.id],
    );
    const cart = cartResult.rows[0];
    if (!cart?.restaurant_id) throw new HttpError(409, "There is no active cart to edit.");
    if (cart.restaurant_id !== replacement.restaurantId) {
      throw new HttpError(409, "A replacement dish must come from the same restaurant as the current cart.");
    }
    const oldResult = await client.query<{ quantity: number }>(
      "SELECT quantity FROM cart_items WHERE cart_id = $1 AND dish_id = $2 FOR UPDATE",
      [cart.id, existingDishId],
    );
    const oldItem = oldResult.rows[0];
    if (!oldItem) throw new HttpError(404, "The dish to replace is not in your active cart.");
    const replacementQuantity = quantity ?? oldItem.quantity;
    if (!Number.isInteger(replacementQuantity) || replacementQuantity < 1 || replacementQuantity > 50) {
      throw new HttpError(400, "Replacement quantity must be between 1 and 50.");
    }
    if (existingDishId === replacementDishId) {
      throw new HttpError(409, "Choose a different dish to replace this item.");
    }
    const alreadyInCart = await client.query(
      "SELECT 1 FROM cart_items WHERE cart_id = $1 AND dish_id = $2",
      [cart.id, replacementDishId],
    );
    if (alreadyInCart.rowCount) {
      throw new HttpError(409, "The replacement dish is already in the cart. Ask to change its quantity instead.");
    }
    await client.query("DELETE FROM cart_items WHERE cart_id = $1 AND dish_id = $2", [cart.id, existingDishId]);
    await client.query(
      "INSERT INTO cart_items (id, cart_id, dish_id, quantity) VALUES ($1, $2, $3, $4)",
      [randomUUID(), cart.id, replacementDishId, replacementQuantity],
    );
    const updatedCart = await readCartRows(client, user.id);
    const effectiveBudget = stricterBudget(budgetLimit, state.budgetLimit);
    if (effectiveBudget !== undefined && updatedCart.totalAmount > effectiveBudget) {
      throw new HttpError(409, `The replacement would exceed your requested budget of ₹${effectiveBudget}.`);
    }
    await client.query("UPDATE carts SET updated_at = now() WHERE id = $1", [cart.id]);
    return updatedCart;
  });
}

export async function previewOrder(
  user: AuthenticatedUser,
  requestedBudget?: number,
) {
  const stateResult = await query<{ constraints: unknown }>(
    "SELECT constraints FROM user_shopping_state WHERE user_id = $1",
    [user.id],
  );
  const state = readShoppingConstraints(stateResult.rows[0]?.constraints);
  const effectiveUser = applyShoppingConstraints(user, state);
  const effectiveBudget = stricterBudget(requestedBudget, state.budgetLimit);
  const cart = await viewCart(user.id);
  if (!cart.id || !cart.restaurantId || cart.items.length === 0) {
    throw new HttpError(409, "Your cart is empty.");
  }
  const restaurant = await findRestaurantById(cart.restaurantId);
  if (!restaurant || !restaurantIsOpen(restaurant)) {
    throw new HttpError(409, "This restaurant is closed and cannot take orders.");
  }
  if (!sameCity(restaurant.city, effectiveUser.city)) {
    throw new HttpError(409, `This cart is saved, but ${restaurant.city} orders can't be delivered to your current Delivery City (${effectiveUser.city}). Clear the cart or start a new shopping cycle to order locally.`);
  }
  for (const item of cart.items) {
    assertDishAllowed(item, effectiveUser);
    if (state.spicy !== undefined && (state.spicy ? item.spiceLevel < 3 : item.spiceLevel > 2)) {
      throw new HttpError(409, "A cart dish does not match the active spice preference.");
    }
  }
  if (effectiveBudget !== undefined && cart.totalAmount > effectiveBudget) {
    throw new HttpError(409, `The cart exceeds your requested budget of ₹${effectiveBudget}.`);
  }
  const prepMinutes = Math.max(...cart.items.map((item) => item.prepMinutes));
  const travel = await estimateTravelMinutes(restaurant, effectiveUser);
  const etaMinutes = prepMinutes + travel.minutes;
  if (state.maxEtaMinutes !== undefined && etaMinutes > state.maxEtaMinutes) {
    throw new HttpError(409, `The cart ETA is ${etaMinutes} minutes, above your ${state.maxEtaMinutes}-minute limit.`);
  }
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
      })), effectiveUser),
      cart.totalAmount,
      expiresAt,
    ],
  );
  return {
    confirmationId,
    deliveryLocation: {
      address: user.address ?? "",
      city: user.city,
      hasPin: user.latitude != null && user.longitude != null,
    },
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
  deliveryConfirmed = false,
) {
  return inTransaction(async (client) => {
    const stateResult = await client.query<{ constraints: unknown }>(
      "SELECT constraints FROM user_shopping_state WHERE user_id = $1 FOR UPDATE",
      [user.id],
    );
    const state = readShoppingConstraints(stateResult.rows[0]?.constraints);
    const effectiveUser = applyShoppingConstraints(user, state);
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

    // A long-running MCP or chat request may have started before a profile edit.
    const location = await client.query(
      "SELECT city, address, latitude, longitude FROM users WHERE id = $1 FOR SHARE", [user.id],
    );
    const saved = location.rows[0];
    if (!saved || saved.city !== user.city || saved.address !== (user.address ?? null) ||
        saved.latitude !== (user.latitude ?? null) || saved.longitude !== (user.longitude ?? null)) {
      throw new HttpError(409, "Delivery location changed. Review the order again.");
    }
    assertDeliveryConfirmed(user, deliveryConfirmed);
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
    })), effectiveUser);
    if (
      cart.id !== confirmation.cart_id ||
      fingerprint !== confirmation.cart_fingerprint ||
      cart.totalAmount !== confirmation.total_amount
    ) {
      throw new HttpError(409, "The cart or delivery location changed after preview. Preview it again before ordering.");
    }
    if (cart.totalAmount > 2_000 && !highValueConfirmed) {
      throw new HttpError(428, "Orders above ₹2,000 require explicit additional confirmation.");
    }
    if (state.budgetLimit !== undefined && cart.totalAmount > state.budgetLimit) {
      throw new HttpError(409, `The cart exceeds your requested budget of ₹${state.budgetLimit}.`);
    }

    const restaurant = await findRestaurantById(cartRecord.restaurant_id, client);
    if (!restaurant || !restaurantIsOpen(restaurant)) {
      throw new HttpError(409, "This restaurant is closed and cannot take orders.");
    }
    if (!sameCity(restaurant.city, effectiveUser.city)) {
      throw new HttpError(409, `This cart is saved, but ${restaurant.city} orders can't be delivered to your current Delivery City (${effectiveUser.city}). Clear the cart or start a new shopping cycle to order locally.`);
    }
    for (const item of cart.items) {
      assertDishAllowed(item, effectiveUser);
      if (state.spicy !== undefined && (state.spicy ? item.spiceLevel < 3 : item.spiceLevel > 2)) {
        throw new HttpError(409, "A cart dish does not match the active spice preference.");
      }
    }
    const travel = await estimateTravelMinutes(restaurant, effectiveUser);
    const etaMinutes = Math.max(...cart.items.map((item) => item.prepMinutes)) + travel.minutes;
    if (state.maxEtaMinutes !== undefined && etaMinutes > state.maxEtaMinutes) {
      throw new HttpError(409, `The cart ETA is ${etaMinutes} minutes, above your ${state.maxEtaMinutes}-minute limit.`);
    }
    const orderId = randomUUID();
    const values = [orderId, user.id, restaurant.id, cart.totalAmount, etaMinutes, user.address ?? null];
    const schema = await client.query("SELECT 1 FROM schema_migrations WHERE version = '007_order_pin'");
    if (schema.rowCount) {
      await client.query(
        `INSERT INTO orders
           (id, user_id, restaurant_id, status, total_amount, eta_minutes, delivery_address,
            delivery_latitude, delivery_longitude)
         VALUES ($1, $2, $3, 'PLACED', $4, $5, $6, $7, $8)`,
        [...values, user.latitude ?? null, user.longitude ?? null],
      );
    } else {
      // Until migration 007 runs, tracking reads this transaction's approved snapshot.
      await client.query(
        `INSERT INTO orders
           (id, user_id, restaurant_id, status, total_amount, eta_minutes, delivery_address)
         VALUES ($1, $2, $3, 'PLACED', $4, $5, $6)`, values,
      );
    }
    await client.query(
      `INSERT INTO order_items (id, order_id, dish_id, dish_name, unit_price, quantity)
       SELECT item_id, $1::uuid, dish_id, dish_name, price, quantity
       FROM unnest($2::uuid[], $3::text[], $4::text[], $5::int[], $6::int[])
         AS items(item_id, dish_id, dish_name, price, quantity)`,
      [
        orderId,
        cart.items.map(() => randomUUID()),
        cart.items.map((item) => item.id),
        cart.items.map((item) => item.name),
        cart.items.map((item) => item.price),
        cart.items.map((item) => item.quantity),
      ],
    );
    await client.query("UPDATE carts SET status = 'CHECKED_OUT', updated_at = now() WHERE id = $1", [cart.id]);
    await client.query("UPDATE order_confirmations SET used_at = now() WHERE id = $1", [confirmation.id]);
    await client.query(
      "UPDATE user_shopping_state SET constraints = '{}'::jsonb, updated_at = now() WHERE user_id = $1",
      [user.id],
    );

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
  return evaluateDishOrderability(dish, user).allowed;
}

export type ProfileForDelivery = Pick<UserProfile, "city" | "latitude" | "longitude">;
