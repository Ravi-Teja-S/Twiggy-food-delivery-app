import type { OrderStatus } from "@/lib/types";
import type { CityArtwork } from "./types";

export type InProgressOrderStatus = Exclude<OrderStatus, "DELIVERED" | "CANCELLED">;
export type TrackableOrderStatus = Exclude<OrderStatus, "CANCELLED">;

type OrderProgressStage = "received" | "preparing" | "onTheWay" | "delivered";
type ProgressArtworkKey = keyof Pick<CityArtwork, "culture" | "kitchenSpeciality" | "delivery">;

export const orderProgressPhrases = {
  received: [
    "Your order is in good hands.",
    "Your favourites are on their way to the kitchen.",
    "Our team is getting your meal started.",
    "We're setting up a little something delicious.",
    "Your craving is officially in motion.",
    "We've got your order; the kitchen is getting ready.",
    "Good things start with a fresh order.",
    "Your local kitchen has your order.",
    "A delicious moment is taking shape.",
    "The first step to a great meal is done.",
    "We're getting everything ready for you.",
    "Your favourites are getting a warm welcome.",
  ],
  preparing: [
    "Your favourite dish is being made with care.",
    "Cooking with love, just for you.",
    "Fresh ingredients, a little magic, and lots of care.",
    "Our kitchen is putting the finishing touches on your meal.",
    "A comforting meal is coming together.",
    "Your order is getting the chef's full attention.",
    "Stirred, seasoned, and made just the way you like.",
    "The kitchen is turning fresh ingredients into joy.",
    "Good food takes a little care—we're on it.",
    "Your delicious break is being prepared now.",
    "A little sizzle, a lot of heart.",
    "Your meal is coming together one fresh step at a time.",
  ],
  onTheWay: [
    "Your meal is packed and on its way to you.",
    "A little deliciousness is heading your way.",
    "Your delivery partner is bringing the good stuff.",
    "The final stretch to your table has begun.",
    "Your cravings are now en route.",
    "Your freshly made meal is travelling to you.",
    "Carefully packed and coming right up.",
    "Your neighbourhood delivery is on the move.",
    "The wait is nearly over—dinner is on its way.",
    "Good food is taking the scenic route to you.",
    "Your meal is making its way to your doorstep.",
    "A warm meal and a happy moment are getting closer.",
    "Your order is out for delivery; get ready to dig in.",
  ],
  delivered: [
    "Your order has arrived—enjoy every bite.",
    "Delivered with care; made for your happy moment.",
    "Your meal is home. We hope you love it.",
    "A little joy has made it to your doorstep.",
    "Your table is ready for something delicious.",
    "Freshly delivered and ready to enjoy.",
    "Your meal journey ends with a lovely first bite.",
    "We hope your order makes today taste better.",
    "Good food has arrived. Time to dig in!",
    "Your favourite flavours are ready to enjoy.",
    "A warm welcome from our kitchen to your table.",
    "Thanks for letting us bring you something delicious.",
    "Your order is delivered—enjoy it your way.",
  ],
} as const satisfies Record<OrderProgressStage, readonly string[]>;

const progressStageByStatus = {
  PLACED: "received",
  ACCEPTED: "received",
  PREPARING: "preparing",
  OUT_FOR_DELIVERY: "onTheWay",
  DELIVERED: "delivered",
} as const satisfies Record<TrackableOrderStatus, OrderProgressStage>;

const artworkByStage = {
  received: "culture",
  preparing: "kitchenSpeciality",
  onTheWay: "delivery",
  delivered: "delivery",
} as const satisfies Record<OrderProgressStage, ProgressArtworkKey>;

export function isInProgressOrderStatus(status: OrderStatus): status is InProgressOrderStatus {
  return status !== "DELIVERED" && status !== "CANCELLED";
}

export function getOrderProgressPresentation(
  status: TrackableOrderStatus,
  orderId: string,
): { artworkKey: ProgressArtworkKey; message: string } {
  const stage = progressStageByStatus[status];
  const phrases = orderProgressPhrases[stage];
  let hash = 0;

  for (const character of `${orderId}:${stage}`) {
    hash = (Math.imul(hash, 31) + character.charCodeAt(0)) >>> 0;
  }

  const message = phrases[hash % phrases.length];
  if (!message) {
    throw new Error(`No progress message is configured for ${stage}.`);
  }

  return { artworkKey: artworkByStage[stage], message };
}

type OrderForDisplay = {
  id: string;
  status: OrderStatus;
  createdAt: string;
};

export function splitOrdersForDisplay<T extends OrderForDisplay>(
  orders: readonly T[],
): { currentOrders: T[]; pastOrders: T[] } {
  const newestOrder = orders.reduce<T | null>((newest, order) => {
    if (!newest || Date.parse(order.createdAt) > Date.parse(newest.createdAt)) {
      return order;
    }
    return newest;
  }, null);
  const latestDeliveredId = newestOrder?.status === "DELIVERED" ? newestOrder.id : null;
  const currentOrders = orders.filter(
    (order) => isInProgressOrderStatus(order.status) || order.id === latestDeliveredId,
  );
  const currentIds = new Set(currentOrders.map((order) => order.id));

  return {
    currentOrders,
    pastOrders: orders.filter((order) => !currentIds.has(order.id)),
  };
}
