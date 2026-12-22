import nextEnv from "@next/env";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { Pool } from "pg";

nextEnv.loadEnvConfig(process.cwd());

const restaurantSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number().int(),
});

const dishSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int(),
  allergens: z.array(z.string()),
  price: z.number().int(),
  prep_minutes: z.number().int(),
  rating: z.number(),
});

const restaurants = z.array(restaurantSchema).parse(
  JSON.parse(await readFile(join(process.cwd(), "restaurants.json"), "utf8")),
);
const dishes = z.array(dishSchema).parse(
  JSON.parse(await readFile(join(process.cwd(), "dishes.json"), "utf8")),
);

if (restaurants.length !== 120 || dishes.length !== 3000) {
  throw new Error(`Dataset size mismatch: received ${restaurants.length} restaurants and ${dishes.length} dishes.`);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is required. Copy .env.example to .env.local and configure it.");
}
const pool = new Pool({ connectionString });

try {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO restaurants
         (id, name, city, cuisine, description, latitude, longitude, rating, open_hours, is_open, price_band)
       SELECT id, name, city, cuisine, description, latitude, longitude, rating, open_hours, is_open, price_band
       FROM jsonb_to_recordset($1::jsonb) AS input(
         id text, name text, city text, cuisine text, description text, latitude float8,
         longitude float8, rating numeric, open_hours text, is_open boolean, price_band smallint
       )
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name, city = EXCLUDED.city, cuisine = EXCLUDED.cuisine,
         description = EXCLUDED.description, latitude = EXCLUDED.latitude,
         longitude = EXCLUDED.longitude, rating = EXCLUDED.rating,
         open_hours = EXCLUDED.open_hours, is_open = EXCLUDED.is_open,
         price_band = EXCLUDED.price_band`,
      [
        JSON.stringify(restaurants.map((row) => ({
          id: row.id,
          name: row.name,
          city: row.city,
          cuisine: row.cuisine,
          description: row.description,
          latitude: row.lat,
          longitude: row.lng,
          rating: row.rating,
          open_hours: row.open_hours,
          is_open: row.is_open,
          price_band: row.price_band,
        }))),
      ],
    );
    await client.query(
      `INSERT INTO dishes
         (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
       SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
       FROM jsonb_to_recordset($1::jsonb) AS input(
         id text, restaurant_id text, name text, veg_type text, jain_friendly boolean,
         spice_level smallint, allergens text[], price integer, prep_minutes integer, rating numeric
       )
       ON CONFLICT (id) DO UPDATE SET
         restaurant_id = EXCLUDED.restaurant_id, name = EXCLUDED.name,
         veg_type = EXCLUDED.veg_type, jain_friendly = EXCLUDED.jain_friendly,
         spice_level = EXCLUDED.spice_level, allergens = EXCLUDED.allergens,
         price = EXCLUDED.price, prep_minutes = EXCLUDED.prep_minutes, rating = EXCLUDED.rating`,
      [JSON.stringify(dishes)],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  console.log(`Seeded ${restaurants.length} restaurants and ${dishes.length} dishes.`);
} finally {
  await pool.end();
}
