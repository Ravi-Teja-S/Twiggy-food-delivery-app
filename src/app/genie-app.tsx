"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties, FormEvent } from "react";
import { AccountIcon, AccountPanel, accountTabs, type AccountTab, type AccountUser as UserProfile } from "./account-panel";
import { TwiggyMap } from "./twiggy-map";
import Image from "next/image";
import type { StaticImageData } from "next/image";
import {
  discoveryCategories,
  getDishCategories,
  rankDishRecommendations,
} from "@/lib/discovery";
import { getDishImage } from "@/lib/dish-images";
import {
  CityDivider,
  CityEmptyState,
  CityIdentityRibbon,
  CityNotice,
  CityOrderTracker,
  CitySectionFrame,
} from "@/design-system/cities/components";
import { AnimatedCityArtwork } from "@/design-system/cities/animated-artwork";
import { getCityPack } from "@/design-system/cities/packs";
import { splitOrdersForDisplay } from "@/design-system/cities/order-progress";
import type { OrderStatus } from "@/lib/types";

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
  deliveryLocation: { address: string; city: string; hasPin: boolean };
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
  status: OrderStatus;
  totalAmount: number;
  etaMinutes: number;
  createdAt: string;
};

type RestaurantResult = {
  latitude: number;
  longitude: number;
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  isOpen: boolean;
  closedLabel: string | null;
  nextChangeAt: number | null;
  priceBand: number;
  fastestPrepMinutes: number;
  travelMinutes: number;
  etaMinutes: number;
  etaSource: "google_routes" | "haversine";
};

type RestaurantDetails = Pick<RestaurantResult, "id" | "name" | "city" | "cuisine" | "rating" | "isOpen" | "closedLabel" | "nextChangeAt"> & {
  description: string;
  openHours: string;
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
  orderability?: { allowed: boolean; reasons: Array<{ code: string; message: string }> };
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

type FeedDish = MenuDish & Pick<RestaurantResult, "isOpen" | "closedLabel"> & {
  restaurantName: string;
  cuisine: string;
  etaMinutes: number;
};

type ChatDishSuggestion = { id: string; restaurantId?: string; name: string; restaurantName: string; price: number; rating: number; spiceLevel: number; etaMinutes: number };
type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  suggestions?: ChatDishSuggestion[];
  cartEditPending?: boolean;
  quantityPrompt?: ChatDishSuggestion;
  quantitySelected?: number;
  cartSwitchPrompt?: { dish: ChatDishSuggestion; quantity: number; currentRestaurantId: string } | null;
};
type ChatSessionSummary = { id: string; title: string; updatedAt: string };
type TraceItem = { name: string; arguments?: unknown; result?: unknown; isError?: boolean };
type ActivityItem = {
  id: number;
  name: string;
  status: "working" | "done" | "error";
  detail?: string;
  toolName?: string;
};
type AppNotification = {
  id: string;
  kind: "cart" | "order";
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
  orderId?: string;
};
type AppView = "home" | "restaurant" | "profile" | "orders" | "review" | "payment";
type PaymentMethod = "upi" | "card" | "cod";
type PaymentSummary = {
  orderId: string;
  method: PaymentMethod;
  status: "DEMO_PAID" | "DUE_ON_DELIVERY";
};
const cities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];

function isPreviewExpired(preview: Preview): boolean {
  return Date.parse(preview.expiresAt) <= Date.now();
}

function approvalMessage(text: string): boolean {
  return /^(?:yes|y|yeah|yep|confirm|confirm order|place it|go ahead|proceed|do it|haan|ha|check ?out)[.!]*$/i.test(
    text.trim(),
  );
}

function previewDeclineMessage(text: string): boolean {
  const normalized = text.trim().toLowerCase().replace(/[.!?]+$/g, "").replace(/\s+/g, " ");
  return /^(?:no|no thanks|no, thanks|cancel(?: it| this| the order| the preview)?|remove (?:it|this)|i don't want (?:it|this)|i do not want (?:it|this)|never mind|nevermind)$/i.test(normalized);
}

function activityTitle(name: string): string {
  const titles: Record<string, string> = {
    search_restaurants: "Finding restaurants",
    get_menu: "Checking a restaurant menu",
    add_to_cart: "Adding dishes to your cart",
    view_cart: "Syncing your live cart",
    update_cart_quantity: "Updating dish quantity",
    remove_cart_item: "Removing a dish from your cart",
    preview_order: "Preparing your order review",
    place_order: "Placing your confirmed order",
    track_order: "Checking order progress",
    cancel_order: "Cancelling the order",
  };
  return titles[name] ?? name.replaceAll("_", " ");
}

function visibleChatContent(message: ChatMessage): string {
  if (!message.suggestions?.length) return message.content;
  return message.content.split("\n").filter((line) => {
    const isDishOptionLine = /^\s*(?:[•*-]|\d+[.)])\s*/.test(line);
    return !isDishOptionLine || !message.suggestions?.some((dish) => line.includes(dish.name));
  }).join("\n").trim();
}

type CityBackdropStyle = CSSProperties & { "--city-wallpaper"?: string };

function cityBackdropStyle(background: StaticImageData | undefined): CityBackdropStyle {
  return background ? { "--city-wallpaper": `url("${background.src}")` } : {};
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

function ProfileAvatar({ email, pack }: { email: string; pack: ReturnType<typeof getCityPack> }) {
  const cultureArt = pack?.artwork.culture;
  const initial = email.trim().slice(0, 1).toUpperCase() || "U";
  return (
    <span className={`avatar profile-avatar${cultureArt ? " has-culture" : ""}`}>
      {cultureArt && (
        <AnimatedCityArtwork
          fallback={cultureArt}
          frames={pack?.artworkFrames?.culture}
          alt=""
          fill
          sizes="44px"
          className="profile-avatar-art"
        />
      )}
      <span className="profile-avatar-initial">{initial}</span>
    </span>
  );
}

function dishAddBlockReason(dish: Pick<MenuDish, "price" | "orderability">, budget: number, restaurantOpen = true): string {
  const reasons = dish.orderability?.allowed === false
    ? dish.orderability.reasons.map((reason) => reason.message)
    : [];
  if (dish.price > budget) reasons.push(`Price ₹${dish.price} exceeds your budget of ₹${budget}.`);
  if (!restaurantOpen) reasons.push("This restaurant is closed and cannot take orders.");
  return reasons.join(" ");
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
  const addBlockReason = dishAddBlockReason(dish, budget, dish.isOpen);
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
        <div className="food-meta"><span>★ {dish.rating.toFixed(1)}</span><span className={dish.isOpen ? undefined : "opening-label"}>{dish.closedLabel ?? `~${dish.etaMinutes} min`}</span></div>
        <div className="food-tile-bottom">
          <strong>₹{dish.price}</strong>
          {dish.price > budget && <span className="budget-hint">Above your budget</span>}
        </div>
        <span className="add-button-tooltip" aria-label={addBlockReason ? `Cannot add ${dish.name}: ${addBlockReason}` : undefined} tabIndex={addBlockReason ? 0 : undefined}>
          <button className="add-dish-button" onClick={onAdd} disabled={busy || Boolean(addBlockReason)}>
            {busy ? "Adding…" : "Add to cart"}
          </button>
          {addBlockReason && <span className="add-button-hint" role="tooltip">{addBlockReason}</span>}
        </span>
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
        <span className="restaurant-meta">★ {restaurant.rating.toFixed(1)} <i /> {restaurant.isOpen ? `~${restaurant.etaMinutes} min` : <span className="opening-label">{restaurant.closedLabel}</span>}</span>
      </span>
      <span className="restaurant-arrow" aria-hidden="true">→</span>
    </button>
  );
}

const darkQuery = "(prefers-color-scheme: dark)";
function watchAppearance(refresh: () => void) {
  const media = window.matchMedia(darkQuery);
  media.addEventListener("change", refresh);
  return () => media.removeEventListener("change", refresh);
}

function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    // Browsers can allow session cookies while blocking access to web storage.
    return undefined;
  }
}

export default function GenieApp() {
  const [loginRequired, setLoginRequired] = useState(false);
  const [logout, setLogout] = useState<"idle" | "pending" | "failed" | "changed">("idle");
  const logoutSession = useRef("");

  async function signOut(session: string) {
    logoutSession.current = session;
    setLogout("pending");
    browserStorage()?.removeItem("twiggy-session");
    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST", keepalive: true, headers: { "X-Twiggy-Session": session },
      });
      if (response.ok) setLoginRequired(true);
      setLogout(response.ok ? "idle" : response.status === 409 ? "changed" : "failed");
    } catch {
      setLogout("failed");
    }
  }

  // Unmount the entire diner tree so late responses cannot populate a new login.
  if (logout === "idle") {
    return <DinerSession key={loginRequired ? "login" : "diner"} loginRequired={loginRequired}
      setLoginRequired={setLoginRequired} onSignOut={signOut} />;
  }
  return (
    <main className="auth-page">
      {logout === "pending" ? <p role="status">Signing out…</p> : logout === "changed" ? (
        <div role="alert">
          <p>The browser session changed. Your previous login may still be active.</p>
          <button onClick={() => { setLoginRequired(true); setLogout("idle"); }}>Back to sign in</button>
        </div>
      ) : (
        <div role="alert">
          <p>We couldn’t confirm sign-out. Your session may still be active.</p>
          <button onClick={() => signOut(logoutSession.current)}>Retry sign out</button>
        </div>
      )}
    </main>
  );
}

function DinerSession({ onSignOut, loginRequired, setLoginRequired }: {
  onSignOut: (session: string) => void;
  loginRequired: boolean;
  setLoginRequired: (required: boolean) => void;
}) {
  const [requests] = useState(() => new AbortController());
  const deviceDark = useSyncExternalStore(watchAppearance, () => window.matchMedia(darkQuery).matches, () => false);
  const [startup, setStartup] = useState<"loading" | "failed" | "ready">("loading");
  const authenticated = startup === "ready";
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [authError, setAuthError] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [diet, setDiet] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("");
  const [allergens, setAllergens] = useState("");

  const [sessionId, setSessionId] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatSessions, setChatSessions] = useState<ChatSessionSummary[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [activityExpanded, setActivityExpanded] = useState(false);
  const [noticePhase, setNoticePhase] = useState<"collapsed" | "expanded" | "hidden">("collapsed");
  const [trace, setTrace] = useState<TraceItem[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [cart, setCart] = useState<Cart | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewSource, setPreviewSource] = useState<"chat" | "cart">("cart");
  const [trackingId, setTrackingId] = useState<string | null>(null);
  const [confirmedLocation, setConfirmedLocation] = useState<string | null>(null);
  const [editingDelivery, setEditingDelivery] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [draft, setDraft] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [highValueConfirmed, setHighValueConfirmed] = useState(false);
  const [cancelRequest, setCancelRequest] = useState<{ id: string; totalAmount: number }[]>([]);
  const [chatError, setChatError] = useState("");
  const [view, setView] = useState<AppView>("home");
  const [accountTab, setAccountTab] = useState<AccountTab>("profile");
  const [accountOpen, setAccountOpen] = useState(false);
  const [pendingTheme, setPendingTheme] = useState<string | null>(null);
  const [themeError, setThemeError] = useState("");
  const accountRef = useRef<HTMLDivElement>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [toastNotification, setToastNotification] = useState<AppNotification | null>(null);
  const [suggestionQuantities, setSuggestionQuantities] = useState<Record<string, number>>({});
  const [cityRestaurants, setCityRestaurants] = useState<RestaurantResult[]>([]);
  const [restaurants, setRestaurants] = useState<RestaurantResult[]>([]);
  const [feedDishes, setFeedDishes] = useState<FeedDish[]>([]);
  const [discoveryBusy, setDiscoveryBusy] = useState(false);
  const [showAllRestaurants, setShowAllRestaurants] = useState(false);
  const [discoveryError, setDiscoveryError] = useState("");
  const [searchText, setSearchText] = useState("");
  const [activeSearch, setActiveSearch] = useState("");
  const [restaurantDetails, setRestaurantDetails] = useState<RestaurantDetails | null>(null);
  const [restaurantDishes, setRestaurantDishes] = useState<MenuDish[]>([]);
  const [restaurantPageLoading, setRestaurantPageLoading] = useState(false);
  const [restaurantPageError, setRestaurantPageError] = useState("");
  const [shoppingBusy, setShoppingBusy] = useState("");
  const [shoppingError, setShoppingError] = useState("");
  const [cartOpen, setCartOpen] = useState(false);
  const [cartItemBusy, setCartItemBusy] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMinimized, setChatMinimized] = useState(false);
  const [chatMaximized, setChatMaximized] = useState(false);
  const [widgetPosition, setWidgetPosition] = useState<{ x: number; y: number } | null>(null);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("upi");
  const [paymentSummary, setPaymentSummary] = useState<PaymentSummary | null>(null);
  const [paymentError, setPaymentError] = useState("");
  const chatEndRef = useRef<HTMLDivElement>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<HTMLDivElement>(null);
  const dragOffsetRef = useRef<{ x: number; y: number } | null>(null);
  const activitySequenceRef = useRef(0);
  const discoveryRequestRef = useRef(0);
  const orderStatusesRef = useRef(new Map<string, OrderStatus>());
  const ordersInitializedRef = useRef(false);

  const publishNotification = useCallback((input: Omit<AppNotification, "id" | "createdAt" | "read">) => {
    const notification: AppNotification = {
      ...input,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      read: false,
    };
    setNotifications((current) => [notification, ...current].slice(0, 30));
    setToastNotification(notification);
  }, []);

  const syncOrderNotifications = useCallback((nextOrders: Order[]) => {
    if (ordersInitializedRef.current) {
      for (const order of nextOrders) {
        const previousStatus = orderStatusesRef.current.get(order.id);
        if (previousStatus && previousStatus !== order.status) {
          publishNotification({
            kind: "order",
            title: "Order update",
            message: `Order #${order.id.slice(0, 8)} is now ${order.status.replaceAll("_", " ").toLowerCase()}.`,
            orderId: order.id,
          });
        }
      }
    }
    orderStatusesRef.current = new Map(nextOrders.map((order) => [order.id, order.status]));
    ordersInitializedRef.current = true;
  }, [publishNotification]);

  useEffect(() => {
    if (!toastNotification) return;
    const timer = window.setTimeout(() => setToastNotification(null), 3_600);
    return () => window.clearTimeout(timer);
  }, [toastNotification]);

  useEffect(() => {
    if (!notificationsOpen) return;
    const notificationWrap = document.querySelector(".notification-wrap");
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && notificationWrap && !notificationWrap.contains(event.target)) {
        setNotificationsOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNotificationsOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [notificationsOpen]);

  useEffect(() => {
    if (!accountOpen) return;
    const outside = (event: Event) => {
      if (event.target instanceof Node && !accountRef.current?.contains(event.target)) setAccountOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAccountOpen(false);
        accountRef.current?.querySelector("button")?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [accountOpen]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !mobileMenuRef.current?.contains(event.target)) {
        setMobileMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileMenuOpen]);

  const expectedDiner = useRef<string | null>(null);
  const webSession = useRef("");
  const protectedFetch = useCallback(async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (expectedDiner.current) headers.set("X-Twiggy-Diner", expectedDiner.current);
    if (init.body) headers.set("Content-Type", "application/json");
    const response = await fetch(url, { ...init, headers, signal: requests.signal });
    if (response.status === 401 && !requests.signal.aborted) {
      requests.abort();
      setLoginRequired(true);
    }
    return response;
  }, [requests, setLoginRequired]);

  const api = useCallback(
    async <T,>(url: string, init: RequestInit = {}): Promise<T> => {
      const response = await protectedFetch(url, init);
      return responseJson<T>(response);
    },
    [protectedFetch],
  );

  const cartRequestRef = useRef(0);
  const refreshCart = useCallback(async () => {
    const requestId = ++cartRequestRef.current;
    const result = await api<{ cart: Cart }>("/api/cart");
    if (requestId !== cartRequestRef.current) return;
    setCart(result.cart);
    return result.cart;
  }, [api]);

  const ordersRequestRef = useRef(0);
  const refreshOrders = useCallback(async () => {
    const requestId = ++ordersRequestRef.current;
    const result = await api<{ orders: Order[] }>("/api/orders");
    if (requestId !== ordersRequestRef.current) return;
    syncOrderNotifications(result.orders);
    setOrders(result.orders);
  }, [api, syncOrderNotifications]);

  const loadDiscovery = useCallback(
    async (activeProfile: UserProfile, queryText = "") => {
      const requestId = ++discoveryRequestRef.current;
      setDiscoveryBusy(true);
      setDiscoveryError("");
      try {
        const searchParams = new URLSearchParams({ maxPrice: "100000", includeMenus: "featured", includeClosed: "true" });
        if (queryText.trim()) {
          searchParams.set("q", queryText.trim());
        }
        const result = await api<{ restaurants: RestaurantResult[]; menus: MenuResponse[] }>(
          `/api/restaurants?${searchParams.toString()}`,
        );
        if (requestId !== discoveryRequestRef.current) return;
        const rankedRestaurants = [...result.restaurants].sort(
          (left, right) => Number(right.isOpen) - Number(left.isOpen) || right.rating - left.rating || left.etaMinutes - right.etaMinutes,
        );
        setRestaurants(rankedRestaurants);
        if (!queryText.trim()) setCityRestaurants(rankedRestaurants);

        const restaurantById = new Map(rankedRestaurants.map((restaurant) => [restaurant.id, restaurant]));
        const dishes = result.menus.flatMap((menu) => {
          const restaurant = restaurantById.get(menu.restaurant.id);
          if (!restaurant) {
            return [];
          }
          return menu.dishes.map((dish) => ({
            ...dish,
            restaurantName: menu.restaurant.name,
            cuisine: menu.restaurant.cuisine,
            etaMinutes: restaurant.etaMinutes,
            isOpen: restaurant.isOpen,
            closedLabel: restaurant.closedLabel,
          }));
        });
        setFeedDishes(rankDishRecommendations(dishes, activeProfile.budget).sort((a, b) => Number(b.isOpen) - Number(a.isOpen)));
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
    if (!profile || discoveryBusy) return;
    const next = Math.min(...cityRestaurants.map(r => r.nextChangeAt ?? Infinity));
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(async () => {
      if (activeSearch) {
        try {
          const result = await api<{ restaurants: RestaurantResult[] }>("/api/restaurants?includeClosed=true");
          setCityRestaurants(result.restaurants);
        } catch {
          // Discovery below handles authentication and retry feedback.
        }
      }
      void loadDiscovery(profile, activeSearch);
    }, Math.max(1000, next - Date.now() + 250, discoveryError ? 30000 : 0));
    return () => window.clearTimeout(timer);
  }, [activeSearch, api, cityRestaurants, discoveryBusy, discoveryError, loadDiscovery, profile]);

  const restoreConversation = useCallback(async () => {
    const saved = browserStorage()?.getItem("twiggy-session");
    if (saved) {
      // A selected thread can be older than the first page of recent conversations.
      const response = await protectedFetch(`/api/chat?sessionId=${encodeURIComponent(saved)}`);
      if (response.status !== 404 && response.status !== 400) {
        return responseJson<{ sessionId: string; messages: ChatMessage[] }>(response);
      }
      browserStorage()?.removeItem("twiggy-session");
    }
    const { sessions } = await api<{ sessions: ChatSessionSummary[] }>("/api/chat");
    const latest = sessions[0];
    if (!latest) return { sessionId: "", messages: [] };
    return api<{ sessionId: string; messages: ChatMessage[] }>(`/api/chat?sessionId=${latest.id}`);
  }, [api, protectedFetch]);

  useEffect(() => {
    if (loginRequired || startup !== "loading") return;
    browserStorage()?.removeItem("twiggy-token");
    let active = true;
    void (async () => {
      try {
        const response = await protectedFetch("/api/profile");
        const { user } = await responseJson<{ user: UserProfile }>(response);
        if (!active) return;
        webSession.current = response.headers.get("X-Twiggy-Session") ?? "";
        if (!webSession.current) throw new Error("Missing browser session ID.");
        expectedDiner.current = user.id;
        const [history] = await Promise.all([restoreConversation(), refreshCart(), refreshOrders()]);
        if (!active) return;
        setSessionId(history.sessionId);
        setMessages(history.messages);
        setProfile(user);
        setStartup("ready");
        void loadDiscovery(user);
      } catch {
        if (active) setStartup("failed");
      }
    })();
    return () => { active = false; };
  }, [protectedFetch, startup, loginRequired, restoreConversation, loadDiscovery, refreshCart, refreshOrders]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, trace]);

  function toggleHistory() {
    if (!historyOpen) {
      setHistoryBusy(true);
      setHistoryError("");
    }
    setHistoryOpen(!historyOpen);
  }

  useEffect(() => {
    if (!historyOpen || !authenticated) return;
    let active = true;
    void api<{ sessions: ChatSessionSummary[] }>("/api/chat")
      .then((result) => { if (active) setChatSessions(result.sessions); })
      .catch((error: unknown) => {
        if (active) setHistoryError(error instanceof Error ? error.message : "Could not load conversations.");
      })
      .finally(() => { if (active) setHistoryBusy(false); });
    return () => { active = false; };
  }, [api, historyOpen, authenticated]);

  useEffect(() => {
    if (!profile?.city) return;
    const expandTimer = window.setTimeout(() => setNoticePhase("expanded"), 750);
    const dismissTimer = window.setTimeout(() => setNoticePhase("hidden"), 4_500);
    return () => {
      window.clearTimeout(expandTimer);
      window.clearTimeout(dismissTimer);
    };
  }, [profile?.city]);

  useEffect(() => {
    const resetPositionForMobile = () => {
      if (window.innerWidth <= 740) {
        setWidgetPosition(null);
      }
    };
    window.addEventListener("resize", resetPositionForMobile);
    return () => window.removeEventListener("resize", resetPositionForMobile);
  }, []);

  const hasActiveOrders = orders.some(({ status }) => status !== "DELIVERED" && status !== "CANCELLED");
  useEffect(() => {
    if (!authenticated || !profile) return;
    let stopped = false;
    let pending = false;
    let timer: number;
    const schedule = () => {
      if (!stopped && !document.hidden) {
        timer = window.setTimeout(poll, hasActiveOrders ? 10_000 : 60_000);
      }
    };
    async function poll() {
      if (stopped || pending || document.hidden) return;
      pending = true;
      try {
        await refreshOrders();
      } catch (error) {
        setChatError(error instanceof Error ? error.message : "Could not refresh order status.");
      } finally {
        pending = false;
        schedule();
      }
    }
    function visibilityChanged() {
      window.clearTimeout(timer);
      if (!document.hidden) void poll();
    }
    schedule();
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [hasActiveOrders, profile, refreshOrders, authenticated]);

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
      await responseJson<{ ok: true }>(
        await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
      setLoginRequired(false);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Sign-in failed.");
    } finally {
      setAuthBusy(false);
    }
  }

  function signOut() {
    requests.abort();
    onSignOut(webSession.current);
  }
  const conversationRequest = useRef(0);
  async function openConversation(id: string) {
    setHistoryOpen(false);
    browserStorage()?.setItem("twiggy-session", id);
    if (id === sessionId && !chatError) return;
    const request = ++conversationRequest.current;
    setChatError("");
    setHistoryError("");
    setMessages([]);
    setTrace([]);
    setActivity([]);
    setPreview(null);
    setCancelRequest([]);
    setSessionId(id);
    try {
      const history = await api<{ messages: ChatMessage[] }>(`/api/chat?sessionId=${encodeURIComponent(id)}`);
      if (request === conversationRequest.current) setMessages(history.messages);
    } catch (error) {
      if (request === conversationRequest.current) {
        setChatError(error instanceof Error ? error.message : "Could not load this conversation.");
      }
    }
  }

  function startNewConversation() {
    setCancelRequest([]);
    conversationRequest.current++;
    setSessionId("");
    browserStorage()?.removeItem("twiggy-session");
    setMessages([]);
    setTrace([]);
    setActivity([]);
    setPreview(null);
    setDraft("");
    setChatError("");
    setHistoryError("");
    setHistoryOpen(false);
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
    setRestaurantPageLoading(true);
    setShoppingError("");
    setRestaurantPageError("");
    setRestaurantDetails(null);
    setRestaurantDishes([]);
    setView("restaurant");
    window.scrollTo({ top: 0, behavior: "smooth" });
    try {
      const [details, menu] = await Promise.all([
        api<RestaurantDetails>(`/api/restaurants/${encodeURIComponent(restaurant.id)}`),
        api<MenuResponse>(`/api/restaurants/${encodeURIComponent(restaurant.id)}/menu`),
      ]);
      setRestaurantDetails(details);
      setRestaurantDishes(menu.dishes);
    } catch (error) {
      setRestaurantPageError(error instanceof Error ? error.message : "Could not load this restaurant.");
    } finally {
      setRestaurantPageLoading(false);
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
      publishNotification({ kind: "cart", title: "Added to cart", message: `${dishName} was added to your cart.` });
      addActivity(`${dishName} added to your live cart`, "done");
      updateActivity(activityId, "done");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not add this dish to your cart.";
      setShoppingError(message);
      publishNotification({ kind: "cart", title: "Cart update blocked", message });
      updateActivity(activityId, "error", message);
    } finally {
      setShoppingBusy("");
    }
  }

  function askSuggestionQuantity(dish: ChatDishSuggestion) {
    setSuggestionQuantities((current) => ({ ...current, [dish.id]: current[dish.id] ?? 0 }));
    setMessages((current) => [...current, {
      role: "assistant",
      content: `How many ${dish.name} would you like?`,
      quantityPrompt: dish,
    }]);
  }

  async function addSuggestedDish(dish: ChatDishSuggestion, quantity: number, switchFromRestaurantId?: string) {
    if (shoppingBusy || !profile || !Number.isInteger(quantity) || quantity < 1 || quantity > 50) return;
    if (
      !switchFromRestaurantId && cart?.restaurantId && dish.restaurantId &&
      cart.restaurantId !== dish.restaurantId
    ) {
      const currentRestaurantId = cart.restaurantId;
      setMessages((current) => [...current, {
        role: "assistant",
        content: `Your current cart is from ${cart.restaurantName}. This dish is from ${dish.restaurantName}. Would you like to switch restaurants?`,
        cartSwitchPrompt: { dish, quantity, currentRestaurantId },
      }]);
      return;
    }
    const budgetLimit = profile.budget;
    setShoppingBusy(dish.id);
    setShoppingError("");
    setPreview(null);
    setMessages((current) => current.map((message) => message.quantityPrompt?.id === dish.id
      ? { ...message, quantitySelected: quantity }
      : message));
    setMessages((current) => [...current, { role: "user", content: `${quantity} × ${dish.name}` }]);
    const activityId = addActivity(`Adding ${quantity} × ${dish.name} to your cart`, "working");
    let cartWasUpdated = false;
    try {
      const result = await api<{ cart: Cart }>("/api/cart", {
        method: "POST",
        body: JSON.stringify({
          dishId: dish.id,
          quantity,
          budgetLimit,
          replaceExistingRestaurant: Boolean(switchFromRestaurantId),
          ...(switchFromRestaurantId ? { expectedExistingRestaurantId: switchFromRestaurantId } : {}),
        }),
      });
      setCart(result.cart);
      cartWasUpdated = true;
      publishNotification({ kind: "cart", title: "Added to cart", message: `${quantity} × ${dish.name} was added to your cart.` });
      const orderPreview = await api<Preview>("/api/orders/preview", {
        method: "POST",
        body: JSON.stringify({ budgetLimit }),
      });
      setPreview(orderPreview);
      setPreviewSource("cart");
      setHighValueConfirmed(false);
      setMessages((current) => [...current, {
        role: "assistant",
        content: `${switchFromRestaurantId ? `Switched to ${dish.restaurantName} and added` : "Added"} ${quantity} × ${dish.name}. Your Order Preview is ready below. Review it before continuing to payment.`,
      }]);
      addActivity(`${dish.name} added to your live cart`, "done");
      updateActivity(activityId, "done");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not add this dish to your cart.";
      setShoppingError(message);
      if (!cartWasUpdated) publishNotification({ kind: "cart", title: "Cart update blocked", message });
      setMessages((current) => [...current, { role: "assistant", content: cartWasUpdated
        ? `${quantity} × ${dish.name} is in your cart, but I couldn't prepare the preview: ${message}`
        : `I couldn't add ${dish.name}: ${message}` }]);
      updateActivity(activityId, "error", message);
    } finally {
      setShoppingBusy("");
    }
  }

  function adjustSuggestionQuantity(dishId: string, change: number) {
    setSuggestionQuantities((current) => ({
      ...current,
      [dishId]: Math.max(0, Math.min(50, (current[dishId] ?? 0) + change)),
    }));
  }

  async function setCartItemQuantity(item: CartItem, quantity: number) {
    setCartItemBusy(item.id);
    setShoppingError("");
    try {
      const response = quantity === 0
        ? await api<{ cart: Cart }>(`/api/cart/${encodeURIComponent(item.id)}`, { method: "DELETE" })
        : await api<{ cart: Cart }>(`/api/cart/${encodeURIComponent(item.id)}`, {
            method: "PATCH",
            body: JSON.stringify({ quantity }),
          });
      setCart(response.cart);
      setPreview(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not update this cart item.";
      setShoppingError(message);
      publishNotification({ kind: "cart", title: "Cart update blocked", message });
    } finally {
      setCartItemBusy("");
    }
  }

  function showAccount(tab: AccountTab, checkout = false) {
    setAccountOpen(false);
    setMobileMenuOpen(false);
    setAccountTab(tab);
    setEditingDelivery(checkout);
    setView("profile");
    window.scrollTo(0, 0);
  }

  async function saveAccount(changes: object, destination = false) {
    const { user } = await api<{ user: UserProfile }>("/api/profile", {
      method: "PATCH", body: JSON.stringify(changes),
    });
    if (user.city !== profile?.city) setNoticePhase("collapsed");
    setProfile(user);
    if (!destination && accountTab !== "preferences") return;
    setPreview(null);
    setConfirmedLocation(null);
    setHighValueConfirmed(false);
    setSearchText("");
    setActiveSearch("");
    void loadDiscovery(user);
    if (editingDelivery && destination) {
      setEditingDelivery(false);
      setPaymentError("");
      setView("review");
      try {
        const updated = await api<Preview>("/api/orders/preview", { method: "POST", body: "{}" });
        setPreview(updated);
        setPreviewSource("cart");
      } catch (error) {
        setPaymentError(error instanceof Error ? error.message : "Refresh your order review.");
      }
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

  async function cancelOrderPreview() {
    if (!preview || checkoutBusy) return;
    setCheckoutBusy(true);
    setPaymentError("");
    setShoppingError("");
    const activityId = addActivity("Canceling the order preview", "working");
    try {
      const result = await api<{ cart: Cart }>("/api/orders/preview", { method: "DELETE" });
      setCart(result.cart);
      setPreview(null);
      setPreviewSource("cart");
      setHighValueConfirmed(false);
      setCartOpen(false);
      setView("home");
      setMessages((current) => [...current, {
        role: "assistant",
        content: "I canceled the order preview and cleared the selected dishes from your cart. You can choose another dish whenever you're ready.",
      }]);
      updateActivity(activityId, "done", "The preview was canceled and the cart was cleared.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not cancel the order preview.";
      setChatError(message);
      updateActivity(activityId, "error", message);
    } finally {
      setCheckoutBusy(false);
    }
  }

  function continueToPayment() {
    if (!preview || !preview.deliveryLocation.hasPin || confirmedLocation !== preview.confirmationId) return;
    if (preview.requiresAdditionalConfirmation && !highValueConfirmed) {
      setPaymentError("Please explicitly approve this order above ₹2,000 before continuing.");
      return;
    }
    if (isPreviewExpired(preview)) {
      setPreview(null);
      setPaymentError("Preview expired. Review your order again.");
      return;
    }
    setPaymentError("");
    setView("payment");
    setPaymentMethod("upi");
    addActivity("Order confirmed for checkout", "done");
  }

  async function completeDemoPayment() {
    if (!preview || !profile || !preview.deliveryLocation.hasPin || confirmedLocation !== preview.confirmationId) return;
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
          body: JSON.stringify({ sessionId, confirmationId: preview.confirmationId, deliveryConfirmed: true, highValueConfirmed }),
        });
      } else {
        order = await api<Order>("/api/orders/place", {
          method: "POST",
          body: JSON.stringify({
            confirmationId: preview.confirmationId,
            deliveryConfirmed: true,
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
      orderStatusesRef.current.set(order.id, order.status);
      ordersInitializedRef.current = true;
      setOrders((current) => [order, ...current.filter((item) => item.id !== order.id)]);
      publishNotification({ kind: "order", title: "Order placed", message: `Order #${order.id.slice(0, 8)} has been placed.`, orderId: order.id });
      setPreview(null);
      setHighValueConfirmed(false);
      addActivity("Order placed", "done");
      updateActivity(
        activityId,
        "done",
        paymentMethod === "cod" ? "Payment due on delivery." : "Demo payment completed; no real charge was made.",
      );
      // The committed order is already in state. A stale poll must not overwrite it.
      ordersRequestRef.current += 1;
      cartRequestRef.current += 1;
      setCart(null);
      setView("orders");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Checkout could not be completed.";
      setPaymentError(message);
      if (/preview|confirmation id|delivery location|delivery pin/i.test(message)) {
        setPreview(null);
        setConfirmedLocation(null);
        setView("review");
      }
      updateActivity(activityId, "error", message);
    } finally {
      setCheckoutBusy(false);
    }
  }

  async function sendMessage(input = draft) {
    const text = input.trim();
    if (!text || chatBusy) return;
    // A bare yes or no answers Genie's question first, if it just asked one.
    const lastReply = [...messages].reverse().find((message) => message.role === "assistant")?.content.trim();
    const answersQuestion = messages.at(-1)?.cartEditPending ||
      (Boolean(lastReply?.endsWith("?")) && /^(?:yes|y|yeah|yep|no|haan|ha)[.!]*$/i.test(text));
    if (preview && /^(?:(?:proceed|go|take me) to|open|show) (?:the |my )?cart[.!]*$/i.test(text)) {
      setDraft("");
      setCartOpen(true);
      return;
    }
    if (preview && /^(?:how long(?: will (?:it|this|my order) take)?|how much(?: is (?:it|this|the total))?|what(?:'s| is) the (?:total|eta))\??$/i.test(text)) {
      setDraft("");
      setMessages((current) => [...current, { role: "user", content: text }, {
        role: "assistant",
        content: `About ${preview.etaMinutes} min, total ₹${preview.totalAmount}. Your preview is still open.`,
      }]);
      return;
    }
    if (preview && !answersQuestion && previewDeclineMessage(text)) {
      setDraft("");
      setChatError("");
      setMessages((current) => [...current, { role: "user", content: text }]);
      void cancelOrderPreview();
      return;
    }
    if (preview && !answersQuestion && approvalMessage(text)) {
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
    setCancelRequest([]);
    setChatBusy(true);
    setMessages((current) => [...current, { role: "user", content: text }]);
    let assistantStarted = false;
    let assistantCompleted = false;
    let streamDone = false;
    let shownPreview = preview;
    const replaceIncompleteReply = () => {
      if (!assistantStarted || assistantCompleted) return;
      setMessages((current) => {
        const next = [...current];
        const last = next[next.length - 1];
        if (last?.role === "assistant") {
          next[next.length - 1] = { ...last, content: "I couldn't finish that reply. Please try again." };
        }
        return next;
      });
    };
    try {
      const response = await protectedFetch("/api/chat", {
        method: "POST",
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
          browserStorage()?.setItem("twiggy-session", data.sessionId);
        } else if (eventName === "text" && typeof data.text === "string") {
          assistantCompleted = true;
          const suggestions = Array.isArray(data.suggestions) ? data.suggestions as ChatDishSuggestion[] : undefined;
          const reply: ChatMessage = {
            role: "assistant", content: data.text, cartEditPending: data.cartEditPending === true,
            ...(suggestions ? { suggestions } : {}),
          };
          if (!assistantStarted) {
            assistantStarted = true;
            setMessages((current) => [...current, reply]);
          } else {
            setMessages((current) => {
              const next = [...current];
              const last = next[next.length - 1];
              if (last?.role === "assistant") {
                next[next.length - 1] = { ...last, ...reply };
              }
              return next;
            });
          }
        } else if (eventName === "tool_start") {
          setActivityExpanded(true);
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
          shownPreview = data.preview as Preview;
          setPreview(shownPreview);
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
        } else if (eventName === "cancel_request") {
          setCancelRequest(data.orders as { id: string; totalAmount: number }[]);
        } else if (eventName === "error") {
          const message = String(data.message);
          setChatError(message);
          replaceIncompleteReply();
        } else if (eventName === "done") {
          streamDone = true;
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (requests.signal.aborted) return;
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() ?? "";
        for (const block of blocks) handleBlock(block);
      }
      if (buffer.trim()) handleBlock(buffer);
      if (!streamDone) {
        replaceIncompleteReply();
        throw new Error("Genie's response ended before completion. Please try again.");
      }
    } catch (error) {
      replaceIncompleteReply();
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
      void Promise.all([refreshCart(), refreshOrders()]).then(async ([latest]) => {
        // Replace a preview that no longer matches the cart.
        const lines = (items: CartItem[]) => items.map((item) => `${item.id}:${item.quantity}`).sort().join();
        if (!latest || !shownPreview || lines(shownPreview.items) === lines(latest.items)) return;
        setPreview(null);
        if (!latest.items.length) return;
        const next = await api<Preview>("/api/orders/preview", { method: "POST", body: "{}" });
        setPreview(next);
        setPreviewSource("cart");
        setHighValueConfirmed(false);
      }).catch((error: unknown) => {
        setChatError(error instanceof Error ? error.message : "Could not refresh the cart or orders.");
      });
    }
  }

  function trackingControls(order: Order) {
    if (order.status === "CANCELLED") return null;
    const expanded = trackingId === order.id;
    return (
      <>
        <div className="order-actions">
          <button type="button" aria-expanded={expanded} onClick={() => {
            setTrackingId(expanded ? null : order.id);
            if (!expanded) void refreshOrder(order.id);
          }}>{expanded ? "Close map" : "Track order"}</button>
          {["PLACED", "ACCEPTED", "PREPARING"].includes(order.status) &&
            <button onClick={() => void cancelOrder(order.id)}>Cancel order</button>}
        </div>
        {expanded && <TwiggyMap api={api} order={order} />}
      </>
    );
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

  const signupCityPack = getCityPack(city);

  if (startup === "failed") {
    return (
      <main className="auth-page">
        <div role="alert">
          <p>We couldn’t load your saved data. Please try again.</p>
          <button className="primary-button" onClick={() => setStartup("loading")}>Retry</button>
        </div>
      </main>
    );
  }

  if (!loginRequired && startup === "loading") {
    return <main className="auth-page" aria-busy="true"><p>Loading your Twiggy session…</p></main>;
  }

  if (!authenticated || !profile) {
    return (
      <main className="auth-page" data-city={signupCityPack?.id} style={cityBackdropStyle(signupCityPack?.artwork.background)}>
        <div className="auth-layout">
          <section className="auth-story">
            <BrandLockup />
            <CityIdentityRibbon cityName={city} pack={signupCityPack} />
            <div className="auth-story-copy">
              <p className="eyebrow">GOOD FOOD, YOUR WAY</p>
              <h1>Find your next <span>favourite.</span></h1>
              <p>Discover local restaurants, find dishes that fit your preferences, and let Genie help with the details.</p>
              <div className="auth-benefits">
                <span><i>✓</i> Recommendations that respect your diet</span>
                <span><i>✓</i> Your allergens checked before adding</span>
                <span><i>✓</i> You approve every order</span>
              </div>
              {signupCityPack?.artwork.kitchenSpeciality && (
                <div className="auth-kitchen-art" aria-hidden="true">
                  <AnimatedCityArtwork
                    fallback={signupCityPack.artwork.kitchenSpeciality}
                    frames={signupCityPack.artworkFrames?.kitchenSpeciality}
                    alt=""
                    fill
                    sizes="220px"
                  />
                </div>
              )}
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
                      <select required value={diet} onChange={(event) => setDiet(event.target.value)}>
                        <option value="" disabled>Select your diet</option>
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
                    <input value={address} onChange={(event) => setAddress(event.target.value)} placeholder="Add this when you’re ready to order" />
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

  const availability = new Map([...cityRestaurants, ...restaurants].map(r => [r.id, r]));
  const closedFor = (id?: string | null) => id ? availability.get(id)?.closedLabel : undefined;
  const cartClosure = closedFor(cart?.restaurantId);
  const menuStatus = restaurantDetails && (availability.get(restaurantDetails.id) ?? restaurantDetails);
  const recommendedRestaurants = showAllRestaurants ? restaurants : restaurants.slice(0, 8);
  const recommendedDishes = feedDishes.slice(0, 8);
  const cityPack = getCityPack(profile.city);
  const { currentOrders, pastOrders } = splitOrdersForDisplay(orders);
  const currentPaymentSummary = paymentSummary && currentOrders.some(
    (order) => order.id === paymentSummary.orderId,
  ) ? paymentSummary : null;
  const searchDishes = feedDishes.filter((dish) => {
    const query = activeSearch.toLowerCase();
    return dish.name.toLowerCase().includes(query) || dish.cuisine.toLowerCase().includes(query);
  });
  const widgetStyle = !chatMaximized && widgetPosition
    ? { left: `${widgetPosition.x}px`, top: `${widgetPosition.y}px` }
    : undefined;
  const restaurantHeroImage = restaurantDishes[0] ? getDishImage(restaurantDishes[0].name) : undefined;
  const unreadNotificationCount = notifications.filter((item) => !item.read).length;

  const accountLinks = (Object.keys(accountTabs) as AccountTab[]).map(key => (
    <button type="button" key={key} onClick={() => showAccount(key)}
      className={view === "profile" && accountTab === key ? "selected" : ""}>
      <AccountIcon name={key} />{accountTabs[key]}
    </button>
  ));
  const theme = pendingTheme ?? profile.account?.theme ?? "light";
  async function changeTheme(value: "light" | "dark" | "system") {
    if (value === theme || pendingTheme) return;
    setPendingTheme(value);
    setThemeError("");
    try {
      const { user } = await api<{ user: UserProfile }>("/api/profile", {
        method: "PATCH", body: JSON.stringify({ account: { theme: value } }),
      });
      setProfile(current => current?.id === user.id
        ? { ...current, account: { ...current.account, theme: user.account?.theme } }
        : current);
    } catch {
      setThemeError("Couldn’t save appearance. Please try again.");
    } finally {
      setPendingTheme(null);
    }
  }

  const themeControl = (
    <div className="theme-options">
      <div role="group" aria-label="Appearance">
        {([
          ["light", "Light mode", "M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"],
          ["dark", "Dark mode", "M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z"],
          ["system", "Use system theme", "M5 4h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM12 17v4m-4 0h8"],
        ] as const).map(([value, label, path]) => (
          <button key={value} type="button" title={label} aria-label={label}
            aria-pressed={theme === value} aria-disabled={pendingTheme !== null}
            onClick={() => void changeTheme(value)}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20"
              fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d={path} />
            </svg>
          </button>
        ))}
      </div>
      {themeError && <small role="alert">{themeError}</small>}
    </div>
  );
  return (
    <main className="app-shell" data-theme={theme === "system" ? deviceDark ? "dark" : "light" : theme} data-city={cityPack?.id} style={cityBackdropStyle(cityPack?.artwork.background)}>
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
        <div className="topbar-actions">
        <div className="notification-wrap">
          <button
            className="notification-trigger"
            aria-label={unreadNotificationCount ? `Notifications, ${unreadNotificationCount} unread` : "Notifications"}
            aria-haspopup="dialog"
            aria-expanded={notificationsOpen}
            onClick={() => setNotificationsOpen((open) => !open)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
            {unreadNotificationCount > 0 && <span className="notification-badge">{unreadNotificationCount > 9 ? "9+" : unreadNotificationCount}</span>}
          </button>
          {notificationsOpen && (
            <section className="notification-menu" role="dialog" aria-label="Notifications">
              <header><div><strong>Notifications</strong><small>{unreadNotificationCount ? `${unreadNotificationCount} unread` : "You're all caught up"}</small></div>{unreadNotificationCount > 0 && <button onClick={() => setNotifications((current) => current.map((item) => ({ ...item, read: true })))}>Mark all read</button>}</header>
              {notifications.length ? (
                <ul>
                  {notifications.slice(0, 12).map((item) => (
                    <li key={item.id}>
                      <button className={item.read ? "notification-item" : "notification-item unread"} onClick={() => {
                        setNotifications((current) => current.map((entry) => entry.id === item.id ? { ...entry, read: true } : entry));
                        setNotificationsOpen(false);
                        if (item.kind === "order") { setView("orders"); void refreshOrders(); }
                        else setCartOpen(true);
                      }}>
                        <span className={`notification-item-icon notification-${item.kind}`} aria-hidden="true">{cityPack?.artwork.noticeBoard ? <AnimatedCityArtwork fallback={cityPack.artwork.noticeBoard} frames={cityPack.artworkFrames?.noticeBoard} animate={!item.read} alt="" fill sizes="48px" /> : "⌁"}</span>
                        <span className="notification-item-copy"><strong>{item.title}</strong><small>{item.message}</small><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time></span>
                        {!item.read && <i aria-label="Unread" />}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="notification-empty">Cart and order updates will appear here.</p>}
            </section>
          )}
        </div>
        <div className="profile-area" ref={accountRef}>
          <button className="profile-trigger" onClick={() => setAccountOpen(open => !open)}
            aria-expanded={accountOpen} aria-controls="account-options" aria-label={`Open profile for ${profile.email}`}>
            <ProfileAvatar email={profile.email} pack={cityPack} />
            <span className="profile-trigger-copy">
              <strong>{profile.account?.name || profile.email}</strong>
              <small className="profile-city-copy">
                {cityPack?.cityName ?? profile.city}
                {cityPack && <span lang={cityPack.language}>{cityPack.nativeName}</span>}
              </small>
            </span>
            <svg className="account-caret" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5" stroke="currentColor" strokeWidth="1.7" fill="none" /></svg>
          </button>
          {accountOpen && <nav id="account-options" className="account-options" aria-label="Account options">
            {accountLinks}
            {themeControl}
            <button className="account-exit" onClick={signOut}><AccountIcon name="exit" />Sign out</button>
          </nav>}
        </div>
        <div className="mobile-menu-wrap" ref={mobileMenuRef}>
          <button
            className="profile-trigger mobile-menu-trigger"
            aria-label="Open navigation menu"
            aria-haspopup="menu"
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-navigation-menu"
            onClick={() => setMobileMenuOpen((open) => !open)}
          >
            <ProfileAvatar email={profile.email} pack={cityPack} />
            <span className="profile-trigger-copy">
              <strong>{profile.account?.name || profile.email}</strong>
              <small className="profile-city-copy">
                {cityPack?.cityName ?? profile.city}
                {cityPack && <span lang={cityPack.language}>{cityPack.nativeName}</span>}
              </small>
            </span>
          </button>
          {mobileMenuOpen && (
            <nav id="mobile-navigation-menu" className="mobile-menu" aria-label="Mobile navigation">
              <button className={view === "home" ? "selected" : ""} onClick={() => { setView("home"); setMobileMenuOpen(false); }}>Home</button>
              <button onClick={() => { setView("home"); setChatOpen(true); setChatMinimized(false); setMobileMenuOpen(false); }}>Ask Genie <span aria-hidden="true">✦</span></button>
              <button className={view === "orders" ? "selected" : ""} onClick={() => { setView("orders"); void refreshOrders(); setMobileMenuOpen(false); }}>Orders</button>
              <button onClick={() => { setCartOpen(true); setMobileMenuOpen(false); }}>Cart <b>{cart?.items.length ?? 0}</b></button>
              {accountLinks}
              {themeControl}
              <button className="mobile-menu-logout" onClick={signOut}>Sign out</button>
            </nav>
          )}
        </div>
        </div>
      </header>

      {toastNotification && (
        <div className="notification-toast" role="status" aria-live="polite">
          <span aria-hidden="true">{cityPack?.artwork.noticeBoard ? <AnimatedCityArtwork fallback={cityPack.artwork.noticeBoard} frames={cityPack.artworkFrames?.noticeBoard} animate={!toastNotification.read} alt="" fill sizes="30px" /> : "⌁"}</span>
          <div><strong>{toastNotification.title}</strong><small>{toastNotification.message}</small></div>
          <button aria-label="Dismiss notification" onClick={() => setToastNotification(null)}>×</button>
        </div>
      )}

      <div className="page-content">
        {view === "home" && (
          <section className="discovery-page">
            <section className="city-hero">
              <div className="city-hero-copy">
                <div className="city-hero-heading">
                  {cityPack?.artwork.kitchenSpeciality && (
                    <span className="city-hero-kitchen-icon" aria-hidden="true">
                      <AnimatedCityArtwork
                        fallback={cityPack.artwork.kitchenSpeciality}
                        frames={cityPack.artworkFrames?.kitchenSpeciality}
                        alt=""
                        fill
                        sizes="72px"
                      />
                    </span>
                  )}
                  <div className="city-hero-heading-copy">
                    {cityPack && (
                      <p className="city-hero-localized" lang={cityPack.language}>
                        {cityPack.heroGreeting}
                      </p>
                    )}
                    <p className="eyebrow">GOOD FOOD IN {profile.city.toUpperCase()}</p>
                  </div>
                </div>
                <h1>What sounds <span>delicious?</span></h1>
                <p className="muted">A little inspiration, picked for you.</p>
                <button
                  className="primary-button hero-genie-button"
                  onClick={() => { setChatOpen(true); setChatMinimized(false); }}
                >
                  Ask Genie <span aria-hidden="true">→</span>
                </button>
              </div>
              {cityPack?.artwork.banner ? (
                <div className="city-hero-art">
                  <Image
                    src={cityPack.artwork.banner}
                    alt=""
                    fill
                    preload
                    sizes="(max-width: 740px) 100vw, 52vw"
                  />
                </div>
              ) : <div className="city-hero-art city-hero-art-neutral" aria-hidden="true" />}
            </section>

            {noticePhase !== "hidden" && (
              <div className={`city-toast${noticePhase === "expanded" ? " is-expanded" : ""}`} aria-live="polite">
                <CityNotice pack={cityPack}>
                  <strong>Good food, your way</strong>
                  <span>Your city sets the scene. Your preferences shape every recommendation.</span>
                </CityNotice>
              </div>
            )}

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
              <>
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
                      {!restaurants.length && !searchDishes.length && (
                        <CityEmptyState
                          pack={cityPack}
                          title="No matches yet"
                          description={`No matching restaurants or dishes in ${profile.city} yet.`}
                        />
                      )}
                    </>
                  )}
                </section>
                <CityDivider pack={cityPack} />
              </>
            ) : (
              <>
                <section className="feed-section">
                  <div className="section-heading">
                    <div><p className="eyebrow">HANDPICKED FOR YOU</p><h2>Recommended restaurants</h2></div>
                    <span>{discoveryBusy ? "Loading restaurants…" : `${showAllRestaurants ? restaurants.length : Math.min(8, restaurants.length)} of ${restaurants.length} restaurants · open first`}</span>
                  </div>
                  {!discoveryBusy && restaurants.length > 0 && <TwiggyMap api={api} restaurants={restaurants} />}
                  {discoveryBusy ? <p className="feed-message">Finding great spots around you…</p> : (
                    <div className="restaurant-grid">
                      {recommendedRestaurants.map((restaurant) => (
                        <RestaurantTile key={restaurant.id} restaurant={restaurant} onOpen={() => void openRestaurant(restaurant)} />
                      ))}
                      {!recommendedRestaurants.length && (
                        <CityEmptyState
                          pack={cityPack}
                          title="No restaurants found"
                          description={`No restaurants with dishes matching your profile were found in ${profile.city}.`}
                        />
                      )}
                    </div>
                  )}
                  {!discoveryBusy && restaurants.length > 8 && (
                    <div className="restaurant-view-all-row">
                      <button
                        type="button"
                        className="restaurant-view-all-button"
                        aria-expanded={showAllRestaurants}
                        onClick={() => setShowAllRestaurants((showAll) => !showAll)}
                      >
                        {showAllRestaurants ? "Show fewer restaurants" : "View all restaurants"}
                        <span aria-hidden="true">{showAllRestaurants ? "↑" : "→"}</span>
                      </button>
                    </div>
                  )}
                </section>
                <CityDivider pack={cityPack} />

                <section className="feed-section">
                  <div className="section-heading">
                    <div className="section-heading-title"><p className="eyebrow">A LITTLE SOMETHING FOR TODAY</p><h2>Today’s picks</h2></div>
                    <span>Based on your profile · not discounts</span>
                  </div>
                  {discoveryBusy ? <p className="feed-message">Finding dishes you might love…</p> : (
                    <CitySectionFrame pack={cityPack}>
                      <div className="dish-shelf dish-shelf--centered">
                        {recommendedDishes.map((dish) => (
                          <DishTile
                            key={dish.id}
                            dish={dish}
                            budget={profile.budget}
                            busy={shoppingBusy === dish.id}
                            onAdd={() => void addDishToCart(dish.id, dish.name)}
                          />
                        ))}
                        {!recommendedDishes.length && (
                          <CityEmptyState
                            pack={cityPack}
                            title="No dishes to show yet"
                            description={`No dishes are available for your current profile in ${profile.city}.`}
                          />
                        )}
                      </div>
                    </CitySectionFrame>
                  )}
                </section>
                <CityDivider pack={cityPack} />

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
                      ) : (
                        <CityEmptyState
                          pack={cityPack}
                          title={`No ${category.title.toLowerCase()} matches`}
                          description={`No clear ${category.title.toLowerCase()} matches are currently available in ${profile.city}.`}
                        />
                      )}
                      <CityDivider pack={cityPack} />
                    </section>
                  );
                })}
              </>
            )}
          </section>
        )}
        {view === "restaurant" && (
          <section className="restaurant-page">
            <button className="back-link" onClick={() => setView("home")}>← Back to restaurants</button>
            {restaurantPageLoading && <p className="feed-message">Loading restaurant details and menu…</p>}
            {restaurantPageError && <p className="page-error" role="alert">{restaurantPageError}</p>}
            {restaurantDetails && (
              <>
                <section className="restaurant-detail-hero">
                  {restaurantHeroImage ? (
                    <Image src={restaurantHeroImage.imageUrl} alt={restaurantHeroImage.alt} fill unoptimized sizes="(max-width: 740px) 100vw, 1240px" />
                  ) : cityPack?.artwork.banner ? (
                    <Image src={cityPack.artwork.banner} alt="" fill sizes="(max-width: 740px) 100vw, 1240px" />
                  ) : null}
                  <div className="restaurant-detail-hero-shade" />
                  <div className="restaurant-detail-brand">
                    <span className="restaurant-detail-logo" aria-hidden="true">{restaurantDetails.name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("")}</span>
                    <div>
                      <p>{restaurantDetails.cuisine} · {restaurantDetails.city}</p>
                      <h1>{restaurantDetails.name}</h1>
                      <span className="restaurant-detail-rating">★ {restaurantDetails.rating.toFixed(1)} <i /> {menuStatus?.closedLabel ?? "Open now"}</span>
                    </div>
                  </div>
                </section>

                <div className="restaurant-detail-summary">
                  <div>
                    <p className="eyebrow">ABOUT THIS RESTAURANT</p>
                    <p className="restaurant-description">{restaurantDetails.description}</p>
                  </div>
                  <div className="restaurant-location-card">
                    <span aria-hidden="true">⌖</span>
                    <div><strong>Delivery area</strong><small>{restaurantDetails.city}</small><small>Street address isn’t included in the restaurant data.</small></div>
                  </div>
                </div>

                <section className="restaurant-menu-section">
                  <div className="restaurant-page-section-heading"><div><p className="eyebrow">FRESH FROM THE KITCHEN</p><h2>Menu</h2></div><span>{restaurantDishes.length} dishes</span></div>
                  {restaurantDishes.length ? (
                    <ul className="restaurant-menu-list">
                      {restaurantDishes.map((dish) => (
                        <li key={dish.id}>
                          <div className="restaurant-menu-copy">
                            <strong>{dish.name}</strong>
                            <small>{dish.vegType} · {dish.prepMinutes} min prep · ★ {dish.rating.toFixed(1)}</small>
                            {dish.allergens.length > 0 && <small>Contains: {dish.allergens.join(", ")}</small>}
                          </div>
                          <div className="restaurant-menu-action">
                            <strong>₹{dish.price}</strong>
                            <span className="add-button-tooltip" aria-label={dishAddBlockReason(dish, profile.budget, menuStatus?.isOpen) ? `Cannot add ${dish.name}: ${dishAddBlockReason(dish, profile.budget, menuStatus?.isOpen)}` : undefined} tabIndex={dishAddBlockReason(dish, profile.budget, menuStatus?.isOpen) ? 0 : undefined}>
                              <button className="add-dish-button" disabled={shoppingBusy === dish.id || Boolean(dishAddBlockReason(dish, profile.budget, menuStatus?.isOpen))} onClick={() => void addDishToCart(dish.id, dish.name)}>{shoppingBusy === dish.id ? "Adding…" : "Add to cart"}</button>
                              {dishAddBlockReason(dish, profile.budget, menuStatus?.isOpen) && <span className="add-button-hint" role="tooltip">{dishAddBlockReason(dish, profile.budget, menuStatus?.isOpen)}</span>}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : !restaurantPageLoading ? <CityEmptyState pack={cityPack} title="Menu unavailable" description="This restaurant has no menu items to show right now." /> : null}
                  {shoppingError && <p className="page-error" role="alert">{shoppingError}</p>}
                </section>

                <section className="restaurant-reviews-section">
                  <div className="restaurant-page-section-heading"><div><p className="eyebrow">DINER FEEDBACK</p><h2>Ratings & reviews</h2></div><span className="restaurant-review-score">★ {restaurantDetails.rating.toFixed(1)} / 5</span></div>
                  <div className="restaurant-review-empty"><span aria-hidden="true">✦</span><div><strong>Restaurant rating</strong><p>This is the rating supplied in the restaurant catalogue. Written customer comments aren’t included in the available data.</p></div></div>
                </section>
              </>
            )}
          </section>
        )}
        {view === "profile" && (
          <section className="account-page account-hub">
            <button className="back-link" onClick={() => {
              setView(editingDelivery ? "review" : "home");
              setEditingDelivery(false);
            }}>← {editingDelivery ? "Back to order review" : "Back to Home"}</button>
            <div className="account-heading">
              <p className="eyebrow">{editingDelivery ? "CHECKOUT" : "YOUR ACCOUNT"}</p>
              <h1>{accountTabs[accountTab]}</h1>
              <p className="muted">{accountTab === "profile" ? "Manage your personal details and delivery address."
                : accountTab === "preferences" ? "Manage your diet, budget and allergens."
                : editingDelivery ? "The selected address becomes your default. Review your updated ETA before payment."
                : "Save places you order to and choose a default for checkout."}</p>
            </div>
            <AccountPanel key={accountTab + String(editingDelivery)} profile={profile} tab={accountTab}
              cities={cities} api={api} checkout={editingDelivery} save={saveAccount}
              navigate={showAccount} />
          </section>
        )}

        {view === "orders" && (
          <section className="account-page orders-page">
            <div className="account-heading"><p className="eyebrow">YOUR TWIGGY ORDERS</p><h1>Current orders</h1><p className="muted">Follow orders in progress. Your latest delivery stays here until you place another order.</p></div>
            {currentPaymentSummary && (
              <div className="order-success-banner">
                <span>✓</span>
                <div><strong>Order placed</strong><small>{currentPaymentSummary.status === "DEMO_PAID" ? "Demo payment completed — no real charge was made." : "Cash on delivery — payment is due when your order arrives."}</small></div>
              </div>
            )}
            {currentOrders.length ? (
              <ul className="orders-list-page">
                {currentOrders.map((order) => (
                  <li key={order.id}>
                    <div className="order-page-top">
                      <div><p className="eyebrow">ORDER #{order.id.slice(0, 8)}</p><h2>₹{order.totalAmount}</h2></div>
                      <span className={`status status-${order.status.toLowerCase()}`}>{order.status.replaceAll("_", " ")}</span>
                    </div>
                    <p className="order-page-meta">~{order.etaMinutes} min · {new Date(order.createdAt).toLocaleString()}</p>
                    {currentPaymentSummary?.orderId === order.id && <p className="payment-status-note">{currentPaymentSummary.status === "DEMO_PAID" ? "Demo payment · no real charge" : "Cash on delivery · due on delivery"}</p>}
                    {order.status !== "CANCELLED" && (
                      <CityOrderTracker pack={cityPack} status={order.status} orderId={order.id} />
                    )}
                    {trackingControls(order)}
                  </li>
                ))}
              </ul>
            ) : (
              <CityEmptyState
                pack={cityPack}
                title="No orders in progress"
                description="When you place an order, its journey will appear here."
              />
            )}
            {pastOrders.length > 0 && (
              <details className="orders-history">
                <summary>Past orders <span>{pastOrders.length}</span></summary>
                <ul className="orders-list-page orders-list-past">
                  {pastOrders.map((order) => (
                    <li key={order.id}>
                      <div className="order-page-top">
                        <div><p className="eyebrow">ORDER #{order.id.slice(0, 8)}</p><h2>₹{order.totalAmount}</h2></div>
                        <span className={`status status-${order.status.toLowerCase()}`}>{order.status.replaceAll("_", " ")}</span>
                      </div>
                      <p className="order-page-meta">~{order.etaMinutes} min · {new Date(order.createdAt).toLocaleString()}</p>
                      {trackingControls(order)}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        )}

        {view === "review" && (
          <section className="checkout-page">
            <button className="back-link" onClick={() => setCartOpen(true)}>← Back to cart</button>
            <div className="account-heading"><p className="eyebrow">CHECKOUT · STEP 1 OF 2</p><h1>Review your order</h1><p className="muted">Check every item before continuing. Nothing is placed until you confirm.</p></div>
            {preview ? (
              <div className="checkout-card">
                <div className="checkout-card-heading"><div><p className="eyebrow">FROM {preview.restaurantName.toUpperCase()}</p><h2>Your order</h2></div><strong>₹{preview.totalAmount}</strong></div>
                <section className="delivery-review">
                  <h3>Where should we deliver?</h3>
                  <p>{preview.deliveryLocation.address || "No address saved"} · {preview.deliveryLocation.city}</p>
                  {preview.deliveryLocation.hasPin ? (
                    <label className="confirm-check">
                      <input type="checkbox" checked={confirmedLocation === preview.confirmationId}
                        onChange={e => setConfirmedLocation(e.target.checked ? preview.confirmationId : null)} />
                      Deliver to this address and saved pin
                    </label>
                  ) : <p>Set a delivery pin before continuing to payment.</p>}
                  <button type="button" className="secondary-button" onClick={() => {
                    setConfirmedLocation(null);
                    showAccount("addresses", true);
                  }}>{preview.deliveryLocation.hasPin ? "Change delivery location" : "Set delivery location"}</button>
                </section>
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
                <p className="preview-note">Preview expires at {new Date(preview.expiresAt).toLocaleTimeString()}. ETA uses {preview.travelTimeSource === "google_routes" ? "Google Maps traffic-aware routing" : "a straight-line estimate"}.</p>
                {preview.requiresAdditionalConfirmation && (
                  <label className="confirm-check">
                    <input type="checkbox" checked={highValueConfirmed} onChange={(event) => setHighValueConfirmed(event.target.checked)} />
                    I explicitly approve this order above ₹2,000.
                  </label>
                )}
                {paymentError && <p className="page-error" role="alert">{paymentError}</p>}
                <button className="primary-button full-width" disabled={Boolean(cartClosure) || checkoutBusy || !preview.deliveryLocation.hasPin || confirmedLocation !== preview.confirmationId || (preview.requiresAdditionalConfirmation && !highValueConfirmed)} onClick={continueToPayment}>Confirm order & continue to payment</button>
              </div>
            ) : (
              <div className="checkout-card">{paymentError && <p role="alert">{paymentError}</p>}<p>Your preview is no longer available. Review your active cart again.</p><button className="primary-button" disabled={Boolean(cartClosure)} onClick={() => void openOrderReview()}>Refresh order review</button></div>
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
                <p>Deliver to {preview.deliveryLocation.address} · {preview.deliveryLocation.city}</p>
                <div className="payment-options">
                  <label className={paymentMethod === "upi" ? "selected" : ""}><input type="radio" name="payment" value="upi" checked={paymentMethod === "upi"} onChange={() => setPaymentMethod("upi")} /><span><b>UPI</b><small>Simulated demo payment</small></span></label>
                  <label className={paymentMethod === "card" ? "selected" : ""}><input type="radio" name="payment" value="card" checked={paymentMethod === "card"} onChange={() => setPaymentMethod("card")} /><span><b>Card</b><small>Simulated demo payment</small></span></label>
                  <label className={paymentMethod === "cod" ? "selected" : ""}><input type="radio" name="payment" value="cod" checked={paymentMethod === "cod"} onChange={() => setPaymentMethod("cod")} /><span><b>Cash on delivery</b><small>Payment due when the order arrives</small></span></label>
                </div>
                <CityNotice pack={cityPack}>
                  <strong>Demo only</strong>
                  <span>No card number, UPI ID, or banking details will be requested.</span>
                </CityNotice>
                {paymentError && <p className="page-error" role="alert">{paymentError}</p>}
                <button className="primary-button full-width" disabled={Boolean(cartClosure) || checkoutBusy} onClick={() => void completeDemoPayment()}>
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
                    <li key={item.id} className="cart-item-row">
                      <span className="item-name">{item.name}<small>{item.vegType} · {item.prepMinutes} min prep</small></span>
                      <div className="cart-item-actions">
                        <div className="quantity-control" aria-label={`Quantity for ${item.name}`}>
                          <button
                            type="button"
                            aria-label={item.quantity === 1 ? `Remove one ${item.name}` : `Decrease ${item.name} quantity`}
                            disabled={cartItemBusy === item.id}
                            onClick={() => void setCartItemQuantity(item, item.quantity - 1)}
                          >−</button>
                          <span aria-live="polite">{item.quantity}</span>
                          <button
                            type="button"
                            aria-label={`Increase ${item.name} quantity`}
                            disabled={Boolean(cartClosure) || cartItemBusy === item.id || item.quantity >= 50}
                            onClick={() => void setCartItemQuantity(item, item.quantity + 1)}
                          >+</button>
                        </div>
                        <strong>₹{item.price * item.quantity}</strong>
                        <button
                          type="button"
                          className="cart-remove-button"
                          aria-label={`Remove ${item.name} from cart`}
                          disabled={cartItemBusy === item.id}
                          onClick={() => void setCartItemQuantity(item, 0)}
                        >
                          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4h4v2m2 0-.6 10H6.6L6 6m2.5 3v4m3-4v4" /></svg>
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="cart-total"><span>Subtotal</span><strong className={cart.totalAmount > profile.budget ? "cart-over-budget" : undefined}>₹{cart.totalAmount}</strong></div>
                {cart.totalAmount > profile.budget && <p className="budget-hint cart-budget-warning">Above your default budget of ₹{profile.budget}</p>}
                {shoppingError && <p className="page-error" role="alert">{shoppingError}</p>}
                {cartClosure && <p className="opening-label">{cart.restaurantName} · {cartClosure}</p>}
                <button className="primary-button full-width drawer-checkout-button" disabled={Boolean(cartClosure) || checkoutBusy} onClick={() => void openOrderReview()}>{checkoutBusy ? "Preparing review…" : "Review order"}</button>
              </>
            ) : (
              <div className="empty-cart">
                <CityEmptyState
                  pack={cityPack}
                  title="Your cart is waiting"
                  description="Find something delicious to get started."
                />
                <button className="secondary-button" onClick={() => { setCartOpen(false); setView("home"); }}>Explore the menu</button>
              </div>
            )}
          </aside>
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
            <button className={`widget-brand widget-brand-trigger${historyOpen ? " history-open" : ""}`} onClick={toggleHistory} aria-label={historyOpen ? "Close conversation history" : "Open conversation history"} aria-expanded={historyOpen}>
              <span className="genie-orb"><span className="genie-logo-spark" aria-hidden="true">✦</span><svg className="genie-logo-sidebar" viewBox="0 0 20 20" aria-hidden="true"><rect x="2.25" y="2.5" width="15.5" height="15" rx="3" /><path d="M7.2 2.8v14.4M4.7 6h.1M4.7 9h.1" /></svg></span><span className="widget-brand-copy"><strong>Genie</strong><small>Your Twiggy food assistant</small></span><span className="widget-live-dot" />
            </button>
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
                  <div className="message-bubble">
                    {visibleChatContent(message)}
                    {message.suggestions && message.suggestions.length > 0 && (
                      <div className="chat-dish-suggestions">
                        {message.suggestions.map((dish) => (
                          <button type="button" className="chat-dish-suggestion" disabled={Boolean(closedFor(dish.restaurantId))} key={dish.id} onClick={() => askSuggestionQuantity(dish)}>
                            <span><strong>{dish.name}</strong><small>{dish.restaurantName} · ₹{dish.price} · {closedFor(dish.restaurantId) ?? `~${dish.etaMinutes} min`}</small></span>
                            <b aria-hidden="true">→</b>
                          </button>
                        ))}
                      </div>
                    )}
                    {message.cartEditPending && index === messages.length - 1 && (
                      <div className="chat-cart-switch">
                        <div>
                          <button type="button" className="primary-button" disabled={chatBusy} onClick={() => void sendMessage("apply change")}>Apply change</button>
                          <button type="button" className="secondary-button" disabled={chatBusy} onClick={() => void sendMessage("no")}>Keep my cart</button>
                        </div>
                      </div>
                    )}
                    {message.quantityPrompt && (
                      <div className="chat-quantity-picker">
                        {message.quantitySelected ? (
                          <small>Quantity selected: {message.quantitySelected}</small>
                        ) : (
                          <>
                            <div className="chat-quantity-counter">
                              <button type="button" aria-label="Decrease quantity" disabled={Boolean(closedFor(message.quantityPrompt.restaurantId)) || shoppingBusy === message.quantityPrompt.id || (suggestionQuantities[message.quantityPrompt.id] ?? 0) === 0} onClick={() => adjustSuggestionQuantity(message.quantityPrompt!.id, -1)}>−</button>
                              <strong aria-live="polite">{suggestionQuantities[message.quantityPrompt.id] ?? 0}</strong>
                              <button type="button" aria-label="Increase quantity" disabled={Boolean(closedFor(message.quantityPrompt.restaurantId)) || shoppingBusy === message.quantityPrompt.id} onClick={() => adjustSuggestionQuantity(message.quantityPrompt!.id, 1)}>＋</button>
                            </div>
                            <button type="button" className="primary-button" disabled={Boolean(closedFor(message.quantityPrompt.restaurantId)) || shoppingBusy === message.quantityPrompt.id || (suggestionQuantities[message.quantityPrompt.id] ?? 0) < 1} onClick={() => void addSuggestedDish(message.quantityPrompt!, suggestionQuantities[message.quantityPrompt!.id] ?? 0)}>
                              {shoppingBusy === message.quantityPrompt.id ? "Adding…" : (suggestionQuantities[message.quantityPrompt.id] ?? 0) < 1 ? "Choose a quantity" : `Add ${suggestionQuantities[message.quantityPrompt.id]} to cart`}
                            </button>
                          </>
                        )}
                      </div>
                    )}
                    {message.cartSwitchPrompt && (
                      <div className="chat-cart-switch">
                        <p>Switching will replace the current cart from <strong>{cart?.restaurantName ?? "another restaurant"}</strong>.</p>
                        <div>
                          <button
                            type="button"
                            className="primary-button"
                            disabled={Boolean(closedFor(message.cartSwitchPrompt.dish.restaurantId)) || shoppingBusy === message.cartSwitchPrompt.dish.id}
                            onClick={() => void addSuggestedDish(
                              message.cartSwitchPrompt!.dish,
                              message.cartSwitchPrompt!.quantity,
                              message.cartSwitchPrompt!.currentRestaurantId,
                            )}
                          >
                            Switch cart
                          </button>
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={() => setMessages((current) => current.map((item) => item === message
                              ? { ...item, cartSwitchPrompt: null, content: "I kept your current cart unchanged." }
                              : item))}
                          >
                            Keep current cart
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
              {preview && view === "home" && (
                <div className="message-row assistant">
                  <span className="message-avatar">✦</span>
                  <div className="message-bubble chat-order-preview">
                    <strong>Order Preview</strong>
                    <p>Confirm delivery to {preview.deliveryLocation.address || preview.deliveryLocation.city} in Order Review before payment.</p>
                    <small>{preview.restaurantName} · ~{preview.etaMinutes} min</small>
                    <ul>
                      {preview.items.map((item) => (
                        <li key={item.id}><span>{item.quantity} × {item.name}</span><span>₹{item.price * item.quantity}</span></li>
                      ))}
                    </ul>
                    <div className="chat-order-preview-total"><span>Total</span><strong>₹{preview.totalAmount}</strong></div>
                    <div className="chat-order-preview-actions">
                      <button type="button" className="primary-button" disabled={Boolean(cartClosure)} onClick={() => void openOrderReview()}>
                        Review and confirm
                      </button>
                      <button type="button" className="secondary-button" disabled={checkoutBusy} onClick={() => void cancelOrderPreview()}>
                        Cancel order
                      </button>
                    </div>
                  </div>
                </div>
              )}
              {cancelRequest.map((order) => (
                <div className="message-row assistant" key={order.id}>
                  <span className="message-avatar">✦</span>
                  <div className="message-bubble chat-order-preview">
                    <strong>Cancel order #{order.id.slice(0, 8)} (₹{order.totalAmount})?</strong>
                    <button type="button" className="secondary-button" onClick={() => {
                      setCancelRequest([]);
                      void cancelOrder(order.id);
                    }}>Cancel this order</button>
                  </div>
                </div>
              ))}
              {chatBusy && <div className="thinking"><span /><span /><span /> Genie is thinking</div>}
              <div ref={chatEndRef} />
            </div>

            <section className="activity-disclosure">
              <button className="activity-toggle" aria-expanded={activityExpanded} onClick={() => setActivityExpanded((expanded) => !expanded)}>
                <span><strong>Live activity</strong><small>{chatBusy ? "Genie is working" : activity.at(-1)?.name ?? "Recent actions"}</small></span>
                <span className="activity-toggle-state">{chatBusy ? "WORKING" : "DETAILS"} <b aria-hidden="true">{activityExpanded ? "⌃" : "⌄"}</b></span>
              </button>
              {activityExpanded && (
                <div className="activity-content">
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
                </div>
              )}
            </section>

            {chatError && <div className="inline-error" role="alert">{chatError}</div>}
            {preview && (
              <div className="widget-preview">
                <div><span>ORDER PREVIEW</span><strong>₹{preview.totalAmount}</strong></div>
                <p>Delivery · {preview.deliveryLocation.address || preview.deliveryLocation.city}</p>
                <p>{preview.restaurantName} · about {preview.etaMinutes} min</p>
                <div className="widget-preview-actions">
                  <button className="primary-button" onClick={() => setCartOpen(true)}>Proceed to cart</button>
                  <button className="secondary-button" disabled={checkoutBusy} onClick={() => void cancelOrderPreview()}>Cancel</button>
                </div>
              </div>
            )}
          </div>
          {historyOpen && (
            <aside className="chat-history-panel" aria-label="Conversation history">
              <div className="chat-history-heading"><strong>Chats</strong></div>
              <button type="button" className="new-chat-button" onClick={startNewConversation}>＋ New chat</button>
              {historyBusy ? <p className="chat-history-empty">Loading conversations…</p> : historyError ? <p className="chat-history-error" role="alert">{historyError}</p> : chatSessions.length ? (
                <div className="chat-history-list">
                  {chatSessions.map((session) => (
                    <button type="button" key={session.id} className={sessionId === session.id ? "active" : ""} onClick={() => void openConversation(session.id)}>
                      <span>{session.title}</span><small>{new Date(session.updatedAt).toLocaleDateString()}</small>
                    </button>
                  ))}
                </div>
              ) : <p className="chat-history-empty">Your conversations will appear here.</p>}
            </aside>
          )}
          <form className="composer widget-composer" onSubmit={(event) => { event.preventDefault(); void sendMessage(); }}>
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
