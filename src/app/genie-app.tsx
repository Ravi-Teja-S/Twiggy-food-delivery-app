"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import Image from "next/image";
import {
  discoveryCategories,
  getDishCategories,
  rankDishRecommendations,
} from "@/lib/discovery";
import { getDishImage } from "@/lib/dish-images";

type UserProfile = {
  id: string;
  email: string;
  diet: string;
  allergens: string[];
  city: string;
  address?: string;
  budget: number;
};

type CartItem = {
  id: string;
  name: string;
  quantity: number;
  price: number;
  allergens: string[];
  vegType: string;
  prepMinutes: number;
};

type Cart = {
  id: string | null;
  restaurantId: string | null;
  restaurantName: string | null;
  items: CartItem[];
  totalAmount: number;
};

type Preview = {
  confirmationId: string;
  expiresAt: string;
  restaurantName: string;
  items: CartItem[];
  totalAmount: number;
  etaMinutes: number;
  travelTimeSource: string;
  requiresAdditionalConfirmation: boolean;
};

type Order = {
  id: string;
  status: string;
  totalAmount: number;
  etaMinutes: number;
  createdAt: string;
};

type RestaurantResult = {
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
};

type MenuDish = {
  id: string;
  restaurantId: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
};

type MenuResponse = {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    isOpen: boolean;
  };
  dishes: MenuDish[];
};

type FeedDish = MenuDish & {
  restaurantName: string;
  cuisine: string;
  etaMinutes: number;
};

type ChatMessage = { role: "user" | "assistant"; content: string };
type TraceItem = { name: string; arguments?: unknown; result?: unknown; isError?: boolean };
type ActivityItem = {
  id: number;
  name: string;
  status: "working" | "done" | "error";
  detail?: string;
  toolName?: string;
};
type AppView = "home" | "profile" | "orders" | "review" | "payment";
type PaymentMethod = "upi" | "card" | "cod";
type PaymentSummary = {
  orderId: string;
  method: PaymentMethod;
  status: "DEMO_PAID" | "DUE_ON_DELIVERY";
};
type ProfileForm = {
  diet: string;
  allergens: string;
  city: string;
  address: string;
  budget: string;
};

const cities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];

function approvalMessage(text: string): boolean {
  return /^(?:yes|y|yeah|yep|confirm|confirm order|place it|go ahead|proceed|do it|haan|ha)[.!]*$/i.test(
    text.trim(),
  );
}

function activityTitle(name: string): string {
  const titles: Record<string, string> = {
    search_restaurants: "Finding restaurants",
    get_menu: "Checking a restaurant menu",
    add_to_cart: "Adding dishes to your cart",
    view_cart: "Syncing your live cart",
    preview_order: "Preparing your order review",
    place_order: "Placing your confirmed order",
    track_order: "Checking order progress",
    cancel_order: "Cancelling the order",
  };
  return titles[name] ?? name.replaceAll("_", " ");
}

async function responseJson<T>(response: Response): Promise<T> {
  const body: unknown = await response.json();
  if (!response.ok) {
    const message =
      typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
        ? body.error
        : "Request failed.";
    throw new Error(message);
  }
  return body as T;
}

function BrandLockup() {
  return (
    <div className="brand-lockup">
      <span className="brand-mark">t</span>
      <span>twiggy</span>
    </div>
  );
}

function DishTile({
  dish,
  budget,
  busy,
  onAdd,
}: {
  dish: FeedDish;
  budget: number;
  busy: boolean;
  onAdd: () => void;
}) {
  const image = getDishImage(dish.name);
  const [imageFailed, setImageFailed] = useState(false);
  return (
    <article className="food-tile">
      {image && !imageFailed && (
        <div className="food-art">
          <Image
            src={image.imageUrl}
            alt={image.alt}
            fill
            sizes="(max-width: 740px) 188px, 208px"
            unoptimized
            loading="lazy"
            referrerPolicy="no-referrer"
            className="food-art-image"
            onError={() => setImageFailed(true)}
          />
        </div>
      )}
      <div className="food-tile-copy">
        <p className="food-cuisine">{dish.cuisine}</p>
        <h3>{dish.name}</h3>
        <p className="food-restaurant">{dish.restaurantName}</p>
        <div className="food-meta"><span>★ {dish.rating.toFixed(1)}</span><span>~{dish.etaMinutes} min</span></div>
        <div className="food-tile-bottom">
          <strong>₹{dish.price}</strong>
          {dish.price > budget && <span className="budget-hint">Above your budget</span>}
        </div>
        <button className="add-dish-button" onClick={onAdd} disabled={busy}>
          {busy ? "Adding…" : "Add to cart"}
        </button>
      </div>
    </article>
  );
}

function RestaurantTile({
  restaurant,
  onOpen,
}: {
  restaurant: RestaurantResult;
  onOpen: () => void;
}) {
  const initials = restaurant.name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
  return (
    <button className="restaurant-tile" onClick={onOpen}>
      <span className="restaurant-art" aria-hidden="true">{initials}</span>
      <span className="restaurant-tile-copy">
        <span className="restaurant-cuisine">{restaurant.cuisine}</span>
        <strong>{restaurant.name}</strong>
        <span className="restaurant-meta">★ {restaurant.rating.toFixed(1)} <i /> ~{restaurant.etaMinutes} min</span>
      </span>
      <span className="restaurant-arrow" aria-hidden="true">→</span>
    </button>
  );
}

export default function GenieApp() {
  const [token, setToken] = useState(
    () => (typeof window === "undefined" ? "" : window.localStorage.getItem("twiggy-token") ?? ""),
  );
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "signup">("signup");
  const [authError, setAuthError] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [diet, setDiet] = useState("veg");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("");
  const [allergens, setAllergens] = useState("");

  const [sessionId, setSessionId] = useState(
    () => (typeof window === "undefined" ? "" : window.localStorage.getItem("twiggy-session") ?? ""),
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [trace, setTrace] = useState<TraceItem[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [cart, setCart] = useState<Cart | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewSource, setPreviewSource] = useState<"chat" | "cart">("cart");
  const [orders, setOrders] = useState<Order[]>([]);
  const [draft, setDraft] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [highValueConfirmed, setHighValueConfirmed] = useState(false);
  const [chatError, setChatError] = useState("");
  const [view, setView] = useState<AppView>("home");
  const [restaurants, setRestaurants] = useState<RestaurantResult[]>([]);
  const [feedDishes, setFeedDishes] = useState<FeedDish[]>([]);
  const [discoveryBusy, setDiscoveryBusy] = useState(false);
  const [discoveryError, setDiscoveryError] = useState("");
  const [searchText, setSearchText] = useState("");
  const [activeSearch, setActiveSearch] = useState("");
  const [selectedMenu, setSelectedMenu] = useState<MenuResponse | null>(null);
  const [menuBusy, setMenuBusy] = useState(false);
  const [shoppingBusy, setShoppingBusy] = useState("");
  const [shoppingError, setShoppingError] = useState("");
  const [cartOpen, setCartOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMinimized, setChatMinimized] = useState(false);
  const [chatMaximized, setChatMaximized] = useState(false);
  const [widgetPosition, setWidgetPosition] = useState<{ x: number; y: number } | null>(null);
  const [profileForm, setProfileForm] = useState<ProfileForm | null>(null);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("upi");
  const [paymentSummary, setPaymentSummary] = useState<PaymentSummary | null>(null);
  const [paymentError, setPaymentError] = useState("");
  const chatEndRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<HTMLDivElement>(null);
  const dragOffsetRef = useRef<{ x: number; y: number } | null>(null);
  const activitySequenceRef = useRef(0);
  const discoveryRequestRef = useRef(0);

  const api = useCallback(
    async <T,>(url: string, init: RequestInit = {}): Promise<T> => {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${token}`);
      if (init.body) {
        headers.set("Content-Type", "application/json");
      }
      const response = await fetch(url, { ...init, headers });
      return responseJson<T>(response);
    },
    [token],
  );

  const refreshCart = useCallback(async () => {
    const result = await api<{ cart: Cart }>("/api/cart");
    setCart(result.cart);
  }, [api]);

  const refreshOrders = useCallback(async () => {
    const result = await api<{ orders: Order[] }>("/api/orders");
    setOrders(result.orders);
  }, [api]);

  const loadDiscovery = useCallback(
    async (activeProfile: UserProfile, queryText = "") => {
      const requestId = ++discoveryRequestRef.current;
      setDiscoveryBusy(true);
      setDiscoveryError("");
      try {
        const searchParams = new URLSearchParams({ maxPrice: "100000" });
        if (queryText.trim()) {
          searchParams.set("q", queryText.trim());
        }
        const result = await api<{ restaurants: RestaurantResult[] }>(
          `/api/restaurants?${searchParams.toString()}`,
        );
        if (requestId !== discoveryRequestRef.current) return;
        const rankedRestaurants = [...result.restaurants].sort(
          (left, right) => right.rating - left.rating || left.etaMinutes - right.etaMinutes,
        );
        setRestaurants(rankedRestaurants);

        const featuredRestaurants = rankedRestaurants.slice(0, 24);
        const menus = await Promise.all(
          featuredRestaurants.map((restaurant) =>
            api<MenuResponse>(`/api/restaurants/${encodeURIComponent(restaurant.id)}/menu`),
          ),
        );
        if (requestId !== discoveryRequestRef.current) return;
        const restaurantById = new Map(featuredRestaurants.map((restaurant) => [restaurant.id, restaurant]));
        const dishes = menus.flatMap((menu) => {
          const restaurant = restaurantById.get(menu.restaurant.id);
          if (!restaurant) {
            return [];
          }
          return menu.dishes.map((dish) => ({
            ...dish,
            restaurantName: menu.restaurant.name,
            cuisine: menu.restaurant.cuisine,
            etaMinutes: restaurant.etaMinutes,
          }));
        });
        setFeedDishes(rankDishRecommendations(dishes, activeProfile.budget));
        setActiveSearch(queryText.trim());
      } catch (error) {
        if (requestId === discoveryRequestRef.current) {
          setDiscoveryError(error instanceof Error ? error.message : "Could not load Twiggy's recommendations.");
        }
      } finally {
        if (requestId === discoveryRequestRef.current) {
          setDiscoveryBusy(false);
        }
      }
    },
    [api],
  );

  useEffect(() => {
    if (!token) {
      return;
    }
    let active = true;
    void (async () => {
      try {
        const result = await api<{ user: UserProfile }>("/api/profile");
        if (!active) return;
        setProfile(result.user);
        setProfileForm({
          diet: result.user.diet,
          allergens: result.user.allergens.join(", "),
          city: result.user.city,
          address: result.user.address ?? "",
          budget: String(result.user.budget),
        });
        await Promise.all([refreshCart(), refreshOrders(), loadDiscovery(result.user)]);
        if (sessionId) {
          const history = await api<{ messages: ChatMessage[] }>(
            `/api/chat?sessionId=${encodeURIComponent(sessionId)}`,
          );
          if (active) setMessages(history.messages);
        }
      } catch (error) {
        if (active) {
          window.localStorage.removeItem("twiggy-token");
          setToken("");
          setProfile(null);
          setAuthError(error instanceof Error ? error.message : "Could not load your profile.");
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [api, loadDiscovery, refreshCart, refreshOrders, sessionId, token]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, trace]);

  useEffect(() => {
    const resetPositionForMobile = () => {
      if (window.innerWidth <= 740) {
        setWidgetPosition(null);
      }
    };
    window.addEventListener("resize", resetPositionForMobile);
    return () => window.removeEventListener("resize", resetPositionForMobile);
  }, []);

  useEffect(() => {
    if (!token || !profile) {
      return;
    }
    const timer = window.setInterval(() => {
      void refreshOrders().catch((error: unknown) => {
        setChatError(error instanceof Error ? error.message : "Could not refresh order status.");
      });
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [profile, refreshOrders, token]);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthError("");
    setAuthBusy(true);
    try {
      const url = authMode === "signup" ? "/api/auth/signup" : "/api/auth/login";
      const body =
        authMode === "signup"
          ? {
              email,
              password,
              diet,
              city,
              address,
              allergens: allergens
                .split(",")
                .map((item) => item.trim())
                .filter(Boolean),
              budget: 500,
            }
          : { email, password };
      const result = await responseJson<{ token: string }>(
        await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
      window.localStorage.setItem("twiggy-token", result.token);
      setToken(result.token);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Sign-in failed.");
    } finally {
      setAuthBusy(false);
    }
  }

  function signOut() {
    discoveryRequestRef.current += 1;
    window.localStorage.removeItem("twiggy-token");
    window.localStorage.removeItem("twiggy-session");
    setToken("");
    setProfile(null);
    setSessionId("");
    setMessages([]);
    setTrace([]);
    setActivity([]);
    setPreview(null);
    setCart(null);
    setOrders([]);
    setPaymentSummary(null);
    setProfileForm(null);
    setSelectedMenu(null);
    setCartOpen(false);
    setShoppingError("");
    setProfileError("");
    setView("home");
    setRestaurants([]);
    setFeedDishes([]);
    setChatOpen(false);
    setChatMinimized(false);
    setChatMaximized(false);
  }

  function addActivity(
    name: string,
    status: ActivityItem["status"],
    detail?: string,
    toolName?: string,
  ): number {
    const id = ++activitySequenceRef.current;
    const item: ActivityItem = {
      id,
      name,
      status,
      ...(detail === undefined ? {} : { detail }),
      ...(toolName === undefined ? {} : { toolName }),
    };
    setActivity((current) => [...current.slice(-11), item]);
    return id;
  }

  function updateActivity(id: number, status: ActivityItem["status"], detail?: string) {
    setActivity((current) =>
      current.map((item) =>
        item.id === id
          ? { ...item, status, ...(detail === undefined ? {} : { detail }) }
          : item,
      ),
    );
  }

  async function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (profile) {
      await loadDiscovery(profile, searchText);
    }
  }

  async function openRestaurant(restaurant: RestaurantResult) {
    setMenuBusy(true);
    setShoppingError("");
    setSelectedMenu({
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
        rating: restaurant.rating,
        isOpen: restaurant.isOpen,
      },
      dishes: [],
    });
    try {
      const menu = await api<MenuResponse>(
        `/api/restaurants/${encodeURIComponent(restaurant.id)}/menu`,
      );
      setSelectedMenu(menu);
    } catch (error) {
      setShoppingError(error instanceof Error ? error.message : "Could not load this restaurant's menu.");
    } finally {
      setMenuBusy(false);
    }
  }

  async function addDishToCart(dishId: string, dishName: string) {
    setShoppingBusy(dishId);
    setShoppingError("");
    const activityId = addActivity(`Adding ${dishName} to your cart`, "working");
    try {
      const result = await api<{ cart: Cart }>("/api/cart", {
        method: "POST",
        body: JSON.stringify({ dishId, quantity: 1 }),
      });
      setCart(result.cart);
      setPreview(null);
      addActivity(`${dishName} added to your live cart`, "done");
      updateActivity(activityId, "done");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not add this dish to your cart.";
      setShoppingError(message);
      updateActivity(activityId, "error", message);
    } finally {
      setShoppingBusy("");
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profileForm) return;
    setProfileSaving(true);
    setProfileError("");
    try {
      const result = await api<{ user: UserProfile }>("/api/profile", {
        method: "PATCH",
        body: JSON.stringify({
          diet: profileForm.diet,
          allergens: profileForm.allergens.split(",").map((item) => item.trim()).filter(Boolean),
          city: profileForm.city,
          address: profileForm.address,
          budget: Number(profileForm.budget),
        }),
      });
      setProfile(result.user);
      setSearchText("");
      setActiveSearch("");
      setProfileForm({
        diet: result.user.diet,
        allergens: result.user.allergens.join(", "),
        city: result.user.city,
        address: result.user.address ?? "",
        budget: String(result.user.budget),
      });
      await loadDiscovery(result.user);
      setView("home");
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : "Could not save your profile.");
    } finally {
      setProfileSaving(false);
    }
  }

  async function openOrderReview() {
    setShoppingError("");
    setPaymentError("");
    if (!preview && !cart?.items.length) {
      setShoppingError("Add a dish to your cart before reviewing an order.");
      return;
    }
    if (!preview) {
      setCheckoutBusy(true);
      try {
        const orderPreview = await api<Preview>("/api/orders/preview", {
          method: "POST",
          body: JSON.stringify({}),
        });
        setPreview(orderPreview);
        setPreviewSource("cart");
        setHighValueConfirmed(false);
      } catch (error) {
        setShoppingError(error instanceof Error ? error.message : "Could not prepare your order review.");
        return;
      } finally {
        setCheckoutBusy(false);
      }
    }
    setCartOpen(false);
    setChatMinimized(true);
    setView("review");
    addActivity("Order Review is ready", "done");
  }

  function continueToPayment() {
    if (!preview) return;
    if (preview.requiresAdditionalConfirmation && !highValueConfirmed) {
      setPaymentError("Please explicitly approve this order above ₹2,000 before continuing.");
      return;
    }
    setPaymentError("");
    setView("payment");
    setPaymentMethod("upi");
    addActivity("Order confirmed for checkout", "done");
  }

  async function completeDemoPayment() {
    if (!preview || !profile) return;
    setCheckoutBusy(true);
    setPaymentError("");
    const activityId = addActivity(
      paymentMethod === "cod" ? "Preparing Cash on Delivery order" : "Completing demo payment",
      "working",
    );
    try {
      let order: Order;
      if (previewSource === "chat" && sessionId) {
        order = await api<Order>("/api/chat/confirm", {
          method: "POST",
          body: JSON.stringify({ sessionId, highValueConfirmed }),
        });
      } else {
        order = await api<Order>("/api/orders/place", {
          method: "POST",
          body: JSON.stringify({
            confirmationId: preview.confirmationId,
            highValueConfirmed,
          }),
        });
      }
      const summary: PaymentSummary = {
        orderId: order.id,
        method: paymentMethod,
        status: paymentMethod === "cod" ? "DUE_ON_DELIVERY" : "DEMO_PAID",
      };
      setPaymentSummary(summary);
      setOrders((current) => [order, ...current.filter((item) => item.id !== order.id)]);
      setPreview(null);
      setHighValueConfirmed(false);
      addActivity("Order placed", "done");
      updateActivity(
        activityId,
        "done",
        paymentMethod === "cod" ? "Payment due on delivery." : "Demo payment completed; no real charge was made.",
      );
      await Promise.all([refreshCart(), refreshOrders()]);
      setView("orders");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Checkout could not be completed.";
      setPaymentError(message);
      updateActivity(activityId, "error", message);
    } finally {
      setCheckoutBusy(false);
    }
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || chatBusy) return;
    if (preview && approvalMessage(text)) {
      setDraft("");
      setChatError("");
      setView("review");
      setChatMinimized(true);
      addActivity("Opening Order Review", "done");
      return;
    }
    const approvalRequest = approvalMessage(text);
    const requestActivityId = addActivity("Genie is working on your request", "working");
    setDraft("");
    setChatError("");
    setTrace([]);
    setChatBusy(true);
    setMessages((current) => [...current, { role: "user", content: text }]);
    let assistantStarted = false;
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ sessionId: sessionId || undefined, text }),
      });
      if (!response.ok) {
        const body: unknown = await response.json();
        const message =
          typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
            ? body.error
            : "Chat request failed.";
        throw new Error(message);
      }
      if (!response.body) {
        throw new Error("Chat stream is unavailable.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const handleBlock = (block: string) => {
        const eventName = block.split(/\r?\n/).find((line) => line.startsWith("event:"))?.slice(6).trim();
        const dataLine = block.split(/\r?\n/).find((line) => line.startsWith("data:"));
        if (!eventName || !dataLine) return;
        const data = JSON.parse(dataLine.slice(5).trim()) as Record<string, unknown>;
        if (eventName === "session" && typeof data.sessionId === "string") {
          setSessionId(data.sessionId);
          window.localStorage.setItem("twiggy-session", data.sessionId);
        } else if (eventName === "text" && typeof data.text === "string") {
          if (!assistantStarted) {
            assistantStarted = true;
            setMessages((current) => [...current, { role: "assistant", content: data.text as string }]);
          } else {
            setMessages((current) => {
              const next = [...current];
              const last = next[next.length - 1];
              if (last?.role === "assistant") {
                next[next.length - 1] = { ...last, content: last.content + (data.text as string) };
              }
              return next;
            });
          }
        } else if (eventName === "tool_start") {
          const toolName = String(data.name);
          const details = data.arguments === undefined ? undefined : JSON.stringify(data.arguments, null, 2);
          addActivity(activityTitle(toolName), "working", details, toolName);
          setTrace((current) => [...current, { name: toolName, arguments: data.arguments }]);
        } else if (eventName === "tool_result") {
          const toolName = String(data.name);
          const resultText = data.result === undefined ? "" : JSON.stringify(data.result, null, 2);
          setActivity((current) => {
            let index = -1;
            for (let candidate = current.length - 1; candidate >= 0; candidate -= 1) {
              const item = current[candidate];
              if (item?.toolName === toolName && item.status === "working") {
                index = candidate;
                break;
              }
            }
            if (index < 0) return current;
            const next = [...current];
            const previous = next[index];
            if (previous) {
              next[index] = {
                ...previous,
                status: data.isError === true ? "error" : "done",
                detail: [previous.detail, resultText].filter(Boolean).join("\n"),
              };
            }
            return next;
          });
          setTrace((current) => {
            const next = [...current];
            const lastIndex = next.map((item) => item.name).lastIndexOf(toolName);
            const previous = next[lastIndex];
            if (lastIndex >= 0 && previous) {
              next[lastIndex] = {
                ...previous,
                result: data.result,
                isError: data.isError === true,
              };
            } else {
              next.push({
                name: String(data.name),
                result: data.result,
                isError: data.isError === true,
              });
            }
            return next;
          });
        } else if (eventName === "cart") {
          setCart(data.cart as Cart);
        } else if (eventName === "preview") {
          setPreview(data.preview as Preview);
          setPreviewSource("chat");
          setHighValueConfirmed(false);
          addActivity("Order preview ready for your review", "done");
          if (approvalRequest) {
            setView("review");
            setChatMinimized(true);
          }
        } else if (eventName === "order") {
          setPreview(null);
          setHighValueConfirmed(false);
          addActivity("Order placed", "done");
          void Promise.all([refreshCart(), refreshOrders()]).catch((error: unknown) => {
            setChatError(error instanceof Error ? error.message : "Could not refresh your order.");
          });
        } else if (eventName === "error") {
          setChatError(String(data.message));
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() ?? "";
        for (const block of blocks) handleBlock(block);
      }
      if (buffer.trim()) handleBlock(buffer);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Chat request failed.";
      setChatError(message);
      updateActivity(requestActivityId, "error", message);
    } finally {
      setChatBusy(false);
      setActivity((current) =>
        current.map((item) =>
          item.id === requestActivityId && item.status === "working"
            ? { ...item, status: "done" }
            : item,
        ),
      );
      void Promise.all([refreshCart(), refreshOrders()]).catch((error: unknown) => {
        setChatError(error instanceof Error ? error.message : "Could not refresh the cart or orders.");
      });
    }
  }

  async function refreshOrder(orderId: string) {
    try {
      const order = await api<Order>(`/api/orders/${orderId}`);
      setOrders((current) => current.map((item) => (item.id === order.id ? order : item)));
    } catch (error) {
      setChatError(error instanceof Error ? error.message : "Could not track order.");
    }
  }

  async function cancelOrder(orderId: string) {
    try {
      await api(`/api/orders/${orderId}`, { method: "DELETE" });
      await refreshOrders();
    } catch (error) {
      setChatError(error instanceof Error ? error.message : "Could not cancel order.");
    }
  }

  if (!token || !profile) {
    return (
      <main className="auth-page">
        <div className="auth-layout">
          <section className="auth-story">
            <BrandLockup />
            <div className="auth-story-copy">
              <p className="eyebrow">GOOD FOOD, YOUR WAY</p>
              <h1>Find your next <span>favourite.</span></h1>
              <p>Discover local restaurants, find dishes that fit your preferences, and let Genie help with the details.</p>
              <div className="auth-benefits">
                <span><i>✓</i> Recommendations that respect your diet</span>
                <span><i>✓</i> Your allergens checked before adding</span>
                <span><i>✓</i> You approve every order</span>
              </div>
              <div className="auth-food-art" aria-hidden="true"><span>🍛</span><span>🥞</span><span>🫓</span></div>
            </div>
            <p className="auth-story-foot">Meet Genie, your food-ordering assistant.</p>
          </section>
          <section className="auth-card">
            <p className="eyebrow">{authMode === "signup" ? "GET STARTED" : "WELCOME BACK"}</p>
            <h2>{authMode === "signup" ? "Create your account" : "Log in to Twiggy"}</h2>
            <p className="muted">Your food preferences stay yours. Genie never places an order without your approval.</p>
            <div className="auth-tabs">
              <button className={authMode === "signup" ? "selected" : ""} onClick={() => setAuthMode("signup")}>Create account</button>
              <button className={authMode === "login" ? "selected" : ""} onClick={() => setAuthMode("login")}>Log in</button>
            </div>
            <form onSubmit={submitAuth} className="auth-form">
              <label>Email<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
              <label>Password<input type="password" autoComplete={authMode === "signup" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} minLength={authMode === "signup" ? 10 : 1} required /></label>
              {authMode === "signup" && (
                <>
                  <div className="field-row">
                    <label>Diet
                      <select value={diet} onChange={(event) => setDiet(event.target.value)}>
                        <option value="veg">Vegetarian</option>
                        <option value="jain">Jain</option>
                        <option value="eggetarian">Eggetarian</option>
                        <option value="nonveg">Non-vegetarian</option>
                      </select>
                    </label>
                    <label>City
                      <select value={city} onChange={(event) => setCity(event.target.value)}>
                        {cities.map((item) => <option key={item}>{item}</option>)}
                      </select>
                    </label>
                  </div>
                  <label>Delivery address
                    <input value={address} onChange={(event) => setAddress(event.target.value)} placeholder="Street address, area" required />
                  </label>
                  <label>Allergens <span className="label-note">comma separated</span>
                    <input value={allergens} onChange={(event) => setAllergens(event.target.value)} placeholder="peanut, dairy" />
                  </label>
                </>
              )}
              {authError && <p className="error-text" role="alert">{authError}</p>}
              <button className="primary-button full-width" disabled={authBusy}>
                {authBusy ? "One moment…" : authMode === "signup" ? "Create my account" : "Log in"}
              </button>
            </form>
            <p className="footnote">Private by design · Your cart and orders belong to your account.</p>
          </section>
        </div>
      </main>
    );
  }

  const recommendedRestaurants = restaurants.slice(0, 8);
  const recommendedDishes = feedDishes.slice(0, 8);
  const searchDishes = feedDishes.filter((dish) => {
    const query = activeSearch.toLowerCase();
    return dish.name.toLowerCase().includes(query) || dish.cuisine.toLowerCase().includes(query);
  });
  const widgetStyle = !chatMaximized && widgetPosition
    ? { left: `${widgetPosition.x}px`, top: `${widgetPosition.y}px` }
    : undefined;

  return (
    <main className="app-shell">
      <header className="topbar">
        <button className="brand-button" onClick={() => setView("home")} aria-label="Twiggy home">
          <BrandLockup />
        </button>
        <nav className="main-nav" aria-label="Main navigation">
          <button className={view === "home" ? "selected" : ""} onClick={() => setView("home")}>Home</button>
          <button onClick={() => { setView("home"); setChatOpen(true); setChatMinimized(false); }}>Ask Genie <span>✦</span></button>
          <button className={view === "orders" ? "selected" : ""} onClick={() => { setView("orders"); void refreshOrders(); }}>Orders</button>
          <button className="cart-nav-button" onClick={() => setCartOpen(true)}>Cart <b>{cart?.items.length ?? 0}</b></button>
        </nav>
        <button className="profile-trigger" onClick={() => setView("profile")} aria-label="Open profile">
          <span className="avatar">{profile.email.slice(0, 1).toUpperCase()}</span>
          <span className="profile-trigger-copy"><strong>{profile.email.split("@")[0]}</strong><small>{profile.city}</small></span>
        </button>
      </header>

      <div className="page-content">
        {view === "home" && (
          <section className="discovery-page">
            <div className="discovery-hero">
              <div>
                <p className="eyebrow">GOOD FOOD IN {profile.city.toUpperCase()}</p>
                <h1>What sounds <span>delicious?</span></h1>
                <p className="muted">A little inspiration, picked for you.</p>
              </div>
              <div className="hero-genie-card">
                <span className="genie-orb">✦</span>
                <div><strong>Need a hand?</strong><small>Tell Genie what you’re craving.</small></div>
                <button onClick={() => { setChatOpen(true); setChatMinimized(false); }}>Ask Genie <span>→</span></button>
              </div>
            </div>

            <form className="discovery-search" onSubmit={(event) => void submitSearch(event)}>
              <span aria-hidden="true">⌕</span>
              <input
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                placeholder="Search restaurants, dishes, or cuisines"
                aria-label="Search restaurants, dishes, or cuisines"
              />
              {activeSearch && <button type="button" className="clear-search" onClick={() => { setSearchText(""); void loadDiscovery(profile); }}>Clear</button>}
              <button className="primary-button" disabled={discoveryBusy}>{discoveryBusy ? "Searching…" : "Search"}</button>
            </form>

            {!activeSearch && (
              <div className="category-shortcuts" aria-label="Food categories">
                {discoveryCategories.map((category) => (
                  <button
                    key={category.id}
                    onClick={() => document.getElementById(category.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                  >
                    {category.title}<span>↓</span>
                  </button>
                ))}
              </div>
            )}

            {discoveryError && <p className="page-error" role="alert">{discoveryError}</p>}
            {shoppingError && <p className="page-error" role="alert">{shoppingError}</p>}

            {activeSearch ? (
              <section className="feed-section search-results">
                <div className="section-heading">
                  <div><p className="eyebrow">SEARCH RESULTS</p><h2>Matches for “{activeSearch}”</h2></div>
                  <span>{restaurants.length} restaurants</span>
                </div>
                {discoveryBusy ? <p className="feed-message">Searching Twiggy’s menu…</p> : (
                  <>
                    <div className="restaurant-grid">
                      {restaurants.slice(0, 12).map((restaurant) => (
                        <RestaurantTile key={restaurant.id} restaurant={restaurant} onOpen={() => void openRestaurant(restaurant)} />
                      ))}
                    </div>
                    <div className="dish-shelf">
                      {searchDishes.slice(0, 12).map((dish) => (
                        <DishTile
                          key={dish.id}
                          dish={dish}
                          budget={profile.budget}
                          busy={shoppingBusy === dish.id}
                          onAdd={() => void addDishToCart(dish.id, dish.name)}
                        />
                      ))}
                    </div>
                    {!restaurants.length && <p className="feed-message">No matching restaurants or dishes in {profile.city} yet.</p>}
                  </>
                )}
              </section>
            ) : (
              <>
                <section className="feed-section">
                  <div className="section-heading">
                    <div><p className="eyebrow">HANDPICKED FOR YOU</p><h2>Recommended restaurants</h2></div>
                    <span>Top rated · fastest delivery</span>
                  </div>
                  {discoveryBusy ? <p className="feed-message">Finding great spots around you…</p> : (
                    <div className="restaurant-grid">
                      {recommendedRestaurants.map((restaurant) => (
                        <RestaurantTile key={restaurant.id} restaurant={restaurant} onOpen={() => void openRestaurant(restaurant)} />
                      ))}
                      {!recommendedRestaurants.length && <p className="feed-message">No open restaurants with dishes matching your profile were found in {profile.city}.</p>}
                    </div>
                  )}
                </section>

                <section className="feed-section">
                  <div className="section-heading">
                    <div><p className="eyebrow">A LITTLE SOMETHING FOR TODAY</p><h2>Today’s picks</h2></div>
                    <span>Based on your profile · not discounts</span>
                  </div>
                  {discoveryBusy ? <p className="feed-message">Finding dishes you might love…</p> : (
                    <div className="dish-shelf">
                      {recommendedDishes.map((dish) => (
                        <DishTile
                          key={dish.id}
                          dish={dish}
                          budget={profile.budget}
                          busy={shoppingBusy === dish.id}
                          onAdd={() => void addDishToCart(dish.id, dish.name)}
                        />
                      ))}
                      {!recommendedDishes.length && <p className="feed-message">No dishes are available for your current profile in {profile.city}.</p>}
                    </div>
                  )}
                </section>

                {discoveryCategories.map((category) => {
                  const categoryDishes = feedDishes.filter((dish) => getDishCategories(dish.name).includes(category.id));
                  return (
                    <section className="feed-section category-shelf" id={category.id} key={category.id}>
                      <div className="section-heading">
                        <div><p className="eyebrow">MADE FOR YOUR CRAVINGS</p><h2>{category.title}</h2></div>
                      </div>
                      {discoveryBusy ? <p className="feed-message">Finding {category.title.toLowerCase()}…</p> : categoryDishes.length ? (
                        <div className="dish-shelf">
                          {categoryDishes.slice(0, 8).map((dish) => (
                            <DishTile
                              key={dish.id}
                              dish={dish}
                              budget={profile.budget}
                              busy={shoppingBusy === dish.id}
                              onAdd={() => void addDishToCart(dish.id, dish.name)}
                            />
                          ))}
                        </div>
                      ) : <p className="feed-message">No clear {category.title.toLowerCase()} matches are currently available in {profile.city}.</p>}
                    </section>
                  );
                })}
              </>
            )}
          </section>
        )}
        {view === "profile" && (
          <section className="account-page">
            <button className="back-link" onClick={() => setView("home")}>← Back to Home</button>
            <div className="account-heading"><p className="eyebrow">YOUR ACCOUNT</p><h1>Profile & preferences</h1><p className="muted">These details shape your recommendations and keep every order personal.</p></div>
            {profileForm ? (
              <form className="settings-card" onSubmit={(event) => void saveProfile(event)}>
                <label>Email address<input value={profile.email} readOnly /></label>
                <div className="field-row">
                  <label>Diet
                    <select value={profileForm.diet} onChange={(event) => setProfileForm({ ...profileForm, diet: event.target.value })}>
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-vegetarian</option>
                    </select>
                  </label>
                  <label>City
                    <select value={profileForm.city} onChange={(event) => setProfileForm({ ...profileForm, city: event.target.value })}>
                      {cities.map((item) => <option key={item}>{item}</option>)}
                    </select>
                  </label>
                </div>
                <label>Allergens <span className="label-note">comma separated</span>
                  <input value={profileForm.allergens} onChange={(event) => setProfileForm({ ...profileForm, allergens: event.target.value })} placeholder="peanut, dairy" />
                </label>
                <label>Delivery address
                  <input value={profileForm.address} onChange={(event) => setProfileForm({ ...profileForm, address: event.target.value })} required />
                </label>
                <label>Default budget (₹)
                  <input type="number" min="0" max="100000" step="1" value={profileForm.budget} onChange={(event) => setProfileForm({ ...profileForm, budget: event.target.value })} required />
                </label>
                {profileError && <p className="page-error" role="alert">{profileError}</p>}
                <div className="settings-actions">
                  <button className="primary-button" disabled={profileSaving}>{profileSaving ? "Saving…" : "Save preferences"}</button>
                  <button className="secondary-button" type="button" onClick={signOut}>Log out</button>
                </div>
              </form>
            ) : <p className="feed-message">Loading your profile…</p>}
          </section>
        )}

        {view === "orders" && (
          <section className="account-page orders-page">
            <div className="account-heading"><p className="eyebrow">YOUR TWIGGY ORDERS</p><h1>Order history</h1><p className="muted">Track your delivery or manage an order that is still being prepared.</p></div>
            {paymentSummary && (
              <div className="order-success-banner">
                <span>✓</span>
                <div><strong>Order placed</strong><small>{paymentSummary.status === "DEMO_PAID" ? "Demo payment completed — no real charge was made." : "Cash on delivery — payment is due when your order arrives."}</small></div>
              </div>
            )}
            {orders.length ? (
              <ul className="orders-list-page">
                {orders.map((order) => (
                  <li key={order.id}>
                    <div className="order-page-top">
                      <div><p className="eyebrow">ORDER #{order.id.slice(0, 8)}</p><h2>₹{order.totalAmount}</h2></div>
                      <span className={`status status-${order.status.toLowerCase()}`}>{order.status.replaceAll("_", " ")}</span>
                    </div>
                    <p className="order-page-meta">~{order.etaMinutes} min · {new Date(order.createdAt).toLocaleString()}</p>
                    {paymentSummary?.orderId === order.id && <p className="payment-status-note">{paymentSummary.status === "DEMO_PAID" ? "Demo payment · no real charge" : "Cash on delivery · due on delivery"}</p>}
                    <div className="order-actions">
                      <button onClick={() => void refreshOrder(order.id)}>Track order</button>
                      {["PLACED", "ACCEPTED", "PREPARING"].includes(order.status) && <button onClick={() => void cancelOrder(order.id)}>Cancel order</button>}
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="feed-message">Your placed orders will appear here.</p>}
          </section>
        )}

        {view === "review" && (
          <section className="checkout-page">
            <button className="back-link" onClick={() => setCartOpen(true)}>← Back to cart</button>
            <div className="account-heading"><p className="eyebrow">CHECKOUT · STEP 1 OF 2</p><h1>Review your order</h1><p className="muted">Check every item before continuing. Nothing is placed until you confirm.</p></div>
            {preview ? (
              <div className="checkout-card">
                <div className="checkout-card-heading"><div><p className="eyebrow">FROM {preview.restaurantName.toUpperCase()}</p><h2>Your order</h2></div><strong>₹{preview.totalAmount}</strong></div>
                <p className="checkout-eta">Estimated delivery · about {preview.etaMinutes} min</p>
                <ul className="checkout-items">
                  {preview.items.map((item) => (
                    <li key={item.id}><span>{item.quantity} × {item.name}</span><strong>₹{item.price * item.quantity}</strong></li>
                  ))}
                </ul>
                <div className="checkout-total"><span>Total</span><strong>₹{preview.totalAmount}</strong></div>
                <div className="checkout-budget-note">
                  {preview.totalAmount > profile.budget
                    ? <span className="budget-hint">Above your default budget of ₹{profile.budget}</span>
                    : <span>Within your default budget</span>}
                </div>
                <p className="preview-note">Preview expires at {new Date(preview.expiresAt).toLocaleTimeString()}. ETA uses {preview.travelTimeSource === "openrouteservice" ? "road routing" : "a straight-line estimate"}.</p>
                {preview.requiresAdditionalConfirmation && (
                  <label className="confirm-check">
                    <input type="checkbox" checked={highValueConfirmed} onChange={(event) => setHighValueConfirmed(event.target.checked)} />
                    I explicitly approve this order above ₹2,000.
                  </label>
                )}
                {paymentError && <p className="page-error" role="alert">{paymentError}</p>}
                <button className="primary-button full-width" disabled={checkoutBusy || (preview.requiresAdditionalConfirmation && !highValueConfirmed)} onClick={continueToPayment}>Confirm order & continue to payment</button>
              </div>
            ) : (
              <div className="checkout-card"><p>Your preview is no longer available. Review your active cart again.</p><button className="primary-button" onClick={() => void openOrderReview()}>Refresh order review</button></div>
            )}
          </section>
        )}

        {view === "payment" && (
          <section className="checkout-page">
            <button className="back-link" onClick={() => setView("review")}>← Back to order review</button>
            <div className="account-heading"><p className="eyebrow">CHECKOUT · STEP 2 OF 2</p><h1>Choose how to pay</h1><p className="muted">This is a demo checkout. No payment details are collected and no real charge will be made.</p></div>
            {preview ? (
              <div className="checkout-card payment-card">
                <div className="checkout-card-heading"><div><p className="eyebrow">ORDER TOTAL</p><h2>{preview.restaurantName}</h2></div><strong>₹{preview.totalAmount}</strong></div>
                <div className="payment-options">
                  <label className={paymentMethod === "upi" ? "selected" : ""}><input type="radio" name="payment" value="upi" checked={paymentMethod === "upi"} onChange={() => setPaymentMethod("upi")} /><span><b>UPI</b><small>Simulated demo payment</small></span></label>
                  <label className={paymentMethod === "card" ? "selected" : ""}><input type="radio" name="payment" value="card" checked={paymentMethod === "card"} onChange={() => setPaymentMethod("card")} /><span><b>Card</b><small>Simulated demo payment</small></span></label>
                  <label className={paymentMethod === "cod" ? "selected" : ""}><input type="radio" name="payment" value="cod" checked={paymentMethod === "cod"} onChange={() => setPaymentMethod("cod")} /><span><b>Cash on delivery</b><small>Payment due when the order arrives</small></span></label>
                </div>
                <div className="demo-payment-note"><strong>Demo only</strong><span>No card number, UPI ID, or banking details will be requested.</span></div>
                {paymentError && <p className="page-error" role="alert">{paymentError}</p>}
                <button className="primary-button full-width" disabled={checkoutBusy} onClick={() => void completeDemoPayment()}>
                  {checkoutBusy ? "Finishing checkout…" : paymentMethod === "cod" ? "Place order with Cash on Delivery" : "Complete demo payment"}
                </button>
              </div>
            ) : <div className="checkout-card"><p>Your checkout preview has expired.</p><button className="primary-button" onClick={() => setView("home")}>Return to Home</button></div>}
          </section>
        )}
      </div>

      {cartOpen && (
        <div className="drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setCartOpen(false); }}>
          <aside className="cart-drawer" aria-label="Live cart">
            <div className="drawer-heading"><div><p className="eyebrow">YOUR ORDER</p><h2>Live cart <span className="count-badge">{cart?.items.length ?? 0}</span></h2></div><button className="icon-button" onClick={() => setCartOpen(false)} aria-label="Close cart">×</button></div>
            {cart?.items.length ? (
              <>
                <p className="cart-restaurant">{cart.restaurantName}</p>
                <ul className="cart-list">
                  {cart.items.map((item) => (
                    <li key={item.id}><span className="item-quantity">{item.quantity}×</span><span className="item-name">{item.name}<small>{item.vegType} · {item.prepMinutes} min prep</small></span><b>₹{item.price * item.quantity}</b></li>
                  ))}
                </ul>
                <div className="cart-total"><span>Subtotal</span><strong>₹{cart.totalAmount}</strong></div>
                {cart.totalAmount > profile.budget && <p className="budget-hint">Above your default budget of ₹{profile.budget}</p>}
                {shoppingError && <p className="page-error" role="alert">{shoppingError}</p>}
                <button className="primary-button full-width drawer-checkout-button" disabled={checkoutBusy} onClick={() => void openOrderReview()}>{checkoutBusy ? "Preparing review…" : "Review order"}</button>
              </>
            ) : <div className="empty-cart"><span>＋</span><p>Your cart is waiting for something delicious.</p><button className="secondary-button" onClick={() => { setCartOpen(false); setView("home"); }}>Explore the menu</button></div>}
          </aside>
        </div>
      )}

      {selectedMenu && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedMenu(null); }}>
          <section className="menu-dialog" role="dialog" aria-modal="true" aria-labelledby="menu-title">
            <div className="drawer-heading"><div><p className="eyebrow">{selectedMenu.restaurant.cuisine} · {selectedMenu.restaurant.city}</p><h2 id="menu-title">{selectedMenu.restaurant.name}</h2><p className="restaurant-meta">★ {selectedMenu.restaurant.rating.toFixed(1)} · {selectedMenu.restaurant.isOpen ? "Open now" : "Closed"}</p></div><button className="icon-button" onClick={() => setSelectedMenu(null)} aria-label="Close menu">×</button></div>
            {menuBusy ? <p className="feed-message">Loading menu…</p> : selectedMenu.dishes.length ? (
              <ul className="menu-items">
                {selectedMenu.dishes.map((dish) => (
                  <li key={dish.id}>
                    <div><strong>{dish.name}</strong><small>{dish.vegType} · {dish.prepMinutes} min prep · ★ {dish.rating.toFixed(1)}</small>{dish.allergens.length > 0 && <small>Contains: {dish.allergens.join(", ")}</small>}</div>
                    <div className="menu-item-action"><b>₹{dish.price}</b>{dish.price > profile.budget && <span className="budget-hint">Above budget</span>}<button className="add-dish-button" disabled={shoppingBusy === dish.id || !selectedMenu.restaurant.isOpen} onClick={() => void addDishToCart(dish.id, dish.name)}>{shoppingBusy === dish.id ? "Adding…" : "Add"}</button></div>
                  </li>
                ))}
              </ul>
            ) : <p className="feed-message">No dishes are currently available for your profile.</p>}
            {shoppingError && <p className="page-error" role="alert">{shoppingError}</p>}
          </section>
        </div>
      )}

      {chatOpen && !chatMinimized && (
        <section
          ref={widgetRef}
          className={`genie-window${chatMaximized ? " maximized" : ""}`}
          style={widgetStyle}
          aria-label="Genie chat"
        >
          <header
            className="genie-window-header"
            onPointerDown={(event) => {
              if (chatMaximized || window.innerWidth <= 740 || (event.target instanceof Element && event.target.closest("button"))) return;
              const rectangle = widgetRef.current?.getBoundingClientRect();
              if (!rectangle) return;
              dragOffsetRef.current = { x: event.clientX - rectangle.left, y: event.clientY - rectangle.top };
              setWidgetPosition({ x: rectangle.left, y: rectangle.top });
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              const offset = dragOffsetRef.current;
              const rectangle = widgetRef.current?.getBoundingClientRect();
              if (!offset || !rectangle) return;
              setWidgetPosition({
                x: Math.max(8, Math.min(event.clientX - offset.x, window.innerWidth - rectangle.width - 8)),
                y: Math.max(8, Math.min(event.clientY - offset.y, window.innerHeight - rectangle.height - 8)),
              });
            }}
            onPointerUp={() => { dragOffsetRef.current = null; }}
            onPointerCancel={() => { dragOffsetRef.current = null; }}
          >
            <div className="widget-brand"><span className="genie-orb">✦</span><div><strong>Genie</strong><small>Your Twiggy food assistant</small></div><span className="widget-live-dot" /></div>
            <div className="widget-controls">
              <button className="icon-button" onClick={() => setChatMinimized(true)} aria-label="Minimize Genie">−</button>
              <button className="icon-button" onClick={() => setChatMaximized((current) => !current)} aria-label={chatMaximized ? "Restore Genie window" : "Maximize Genie"}>{chatMaximized ? "↙" : "□"}</button>
              <button className="icon-button" onClick={() => { setChatOpen(false); setChatMinimized(false); setChatMaximized(false); }} aria-label="Close Genie">×</button>
            </div>
          </header>
          <div className="genie-window-content">
            <div className="chat-messages widget-messages">
              {messages.length === 0 && (
                <div className="welcome-message">
                  <div className="genie-orb">✦</div>
                  <h2>What are we craving?</h2>
                  <p>Try “something spicy under ₹300, no peanuts” or “a light Jain lunch”.</p>
                  <div className="suggestion-row">
                    {["Spicy under ₹300", "Jain lunch", "Dessert under ₹150"].map((suggestion) => (
                      <button key={suggestion} onClick={() => setDraft(suggestion)}>{suggestion}</button>
                    ))}
                  </div>
                </div>
              )}
              {messages.map((message, index) => (
                <div className={`message-row ${message.role}`} key={`${index}-${message.role}`}>
                  {message.role === "assistant" && <span className="message-avatar">✦</span>}
                  <div className="message-bubble">{message.content}</div>
                </div>
              ))}
              {chatBusy && <div className="thinking"><span /><span /><span /> Genie is thinking</div>}
              <div ref={chatEndRef} />
            </div>

            <section className="activity-panel">
              <div className="activity-heading"><strong>Live activity</strong><span>{chatBusy ? "WORKING" : "RECENT"}</span></div>
              {activity.length ? activity.slice(-7).map((item) => (
                <div className={`activity-row activity-${item.status}`} key={item.id}>
                  <span className="activity-indicator" />
                  <div><strong>{item.name}</strong>{item.detail && <details><summary>Details</summary><pre>{item.detail}</pre></details>}</div>
                </div>
              )) : <p className="activity-empty">Genie’s actions and cart updates will appear here.</p>}
              {trace.length > 0 && (
                <details className="tool-trace">
                  <summary>Technical tool details <span>{trace.length}</span></summary>
                  {trace.map((item, index) => (
                    <div className="trace-item" key={`${item.name}-${index}`}>
                      <div className="trace-name"><span className={item.isError ? "trace-dot error" : "trace-dot"} />{item.name.replaceAll("_", " ")}</div>
                      {item.arguments !== undefined && <pre>{JSON.stringify(item.arguments, null, 2)}</pre>}
                      {item.result !== undefined && <pre className={item.isError ? "error-text" : ""}>{JSON.stringify(item.result, null, 2)}</pre>}
                    </div>
                  ))}
                </details>
              )}
            </section>

            {chatError && <div className="inline-error" role="alert">{chatError}</div>}
            {preview && (
              <div className="widget-preview">
                <div><span>ORDER PREVIEW</span><strong>₹{preview.totalAmount}</strong></div>
                <p>{preview.restaurantName} · about {preview.etaMinutes} min</p>
                <button className="primary-button full-width" onClick={() => void openOrderReview()}>Review order</button>
              </div>
            )}
          </div>
          <form className="composer widget-composer" onSubmit={(event) => void sendMessage(event)}>
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Tell Genie what you’re craving…"
              rows={1}
              disabled={chatBusy}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
            />
            <button className="send-button" disabled={chatBusy || !draft.trim()} aria-label="Send message">↑</button>
          </form>
          <p className="composer-note widget-note">Genie always waits for your confirmation before ordering.</p>
        </section>
      )}

      {(!chatOpen || chatMinimized) && (
        <button className="genie-launcher" onClick={() => { setChatOpen(true); setChatMinimized(false); }} aria-label="Open Genie chat">
          <span>✦</span><b>Ask Genie</b>{activity.some((item) => item.status === "working") && <i />}
        </button>
      )}
    </main>
  );
}
