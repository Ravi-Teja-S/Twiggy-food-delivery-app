import { z } from "zod";
import type { Cart } from "./types";
import { HttpError } from "./http";

export const quantityInput = z.strictObject({
  dishId: z.string().trim().min(1).max(32).describe("Exact cart.items[].id from view_cart."),
  expectedQuantity: z.number().int().min(1).max(50).describe("Quantity observed in the current cart before this edit."),
  operation: z.enum(["SET", "INCREASE", "DECREASE", "MULTIPLY"]).describe("SET an absolute count, add, subtract, or multiply the current count."),
  quantity: z.number().int().min(1).max(50).describe("New count for SET, units for INCREASE or DECREASE, factor for MULTIPLY."),
  budgetLimit: z.number().int().min(0).optional().describe("Explicit whole-cart budget in rupees, if given."),
});

export function resultingQuantity(input: z.infer<typeof quantityInput>) {
  const { operation, expectedQuantity: current, quantity } = input;
  const next = { SET: quantity, INCREASE: current + quantity, DECREASE: current - quantity, MULTIPLY: current * quantity }[operation];
  if (next < 1 || next > 50) {
    throw new HttpError(400, "Choose a quantity from 1 to 50. To remove the whole dish, request removal separately.");
  }
  return next;
}

// Excludes personal details. Compare again under the cart lock before applying a proposal.
export function cartSnapshot(cart: Cart) {
  return JSON.stringify([cart.id, cart.items.map(i => [i.id, i.quantity, i.price])]);
}

export const pendingCartEdit = z.object({
  snapshot: z.string(),
  expiresAt: z.number(),
  action: z.discriminatedUnion("name", [
    z.object({ name: z.literal("remove_cart_item"), args: z.object({ dishId: z.string() }) }),
    z.object({ name: z.literal("update_cart_quantity"), args: quantityInput }),
  ]),
});

export type PendingCartEdit = z.infer<typeof pendingCartEdit>;

export function proposeCartEdit(action: PendingCartEdit["action"], cart: Cart) {
  const item = cart.items.find(i => i.id === action.args.dishId);
  if (!item) throw new HttpError(409, "Which item in your current cart should I change?");
  if (action.name === "update_cart_quantity" && action.args.expectedQuantity !== item.quantity) {
    throw new HttpError(409, "That quantity is out of date. Please check your cart.");
  }
  const next = action.name === "remove_cart_item" ? 0 : resultingQuantity(action.args);
  if (next === item.quantity) throw new HttpError(409, `You already have ${next} × ${item.name}.`);
  const total = cart.totalAmount + (next - item.quantity) * item.price;
  const summary = next === 0 ? `Remove all ${item.quantity} × ${item.name}` : `Change ${item.name} from ${item.quantity} to ${next}`;
  const edit: PendingCartEdit = { action, snapshot: cartSnapshot(cart), expiresAt: Date.now() + 120_000 };
  return { edit, text: `${summary}? The new total would be ₹${total}. Reply “apply change” within two minutes or “no” to keep your cart.` };
}

export function cartFacts(cart: Cart) {
  if (!cart.items.length) return "Your cart is empty.";
  const lines = cart.items.map(i =>
    `${i.name} (${i.vegType}): ${i.quantity} × ₹${i.price}, spice level ${i.spiceLevel} out of 5, listed allergens: ${i.allergens.join(", ") || "none"}, prep time ${i.prepMinutes} min.`);
  return [...lines, `Cart total ₹${cart.totalAmount}. The menu doesn't verify all ingredients or cross-contact.`].join("\n");
}
