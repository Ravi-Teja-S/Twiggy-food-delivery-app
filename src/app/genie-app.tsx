"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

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

type ChatMessage = { role: "user" | "assistant"; content: string };
type TraceItem = { name: string; arguments?: unknown; result?: unknown; isError?: boolean };

const cities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];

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
  const [cart, setCart] = useState<Cart | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [draft, setDraft] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [highValueConfirmed, setHighValueConfirmed] = useState(false);
  const [chatError, setChatError] = useState("");
  const chatEndRef = useRef<HTMLDivElement>(null);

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
        await Promise.all([refreshCart(), refreshOrders()]);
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
  }, [api, refreshCart, refreshOrders, sessionId, token]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, trace]);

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
    window.localStorage.removeItem("twiggy-token");
    window.localStorage.removeItem("twiggy-session");
    setToken("");
    setProfile(null);
    setSessionId("");
    setMessages([]);
    setTrace([]);
    setPreview(null);
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || chatBusy) return;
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
          setTrace((current) => [
            ...current,
            { name: String(data.name), arguments: data.arguments },
          ]);
        } else if (eventName === "tool_result") {
          setTrace((current) => {
            const next = [...current];
            const lastIndex = next.map((item) => item.name).lastIndexOf(String(data.name));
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
          setHighValueConfirmed(false);
        } else if (eventName === "order") {
          setPreview(null);
          setHighValueConfirmed(false);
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
      setChatError(error instanceof Error ? error.message : "Chat request failed.");
    } finally {
      setChatBusy(false);
      void Promise.all([refreshCart(), refreshOrders()]).catch((error: unknown) => {
        setChatError(error instanceof Error ? error.message : "Could not refresh the cart or orders.");
      });
    }
  }

  async function confirmOrder() {
    if (!sessionId || !preview) return;
    setChatBusy(true);
    setChatError("");
    try {
      const result = await api<{ id: string; status: string; totalAmount: number; etaMinutes: number }>(
        "/api/chat/confirm",
        {
          method: "POST",
          body: JSON.stringify({ sessionId }),
        },
      );
      const confirmationMessage = `Your order is placed. Order ID: ${result.id}.`;
      setMessages((current) => [
        ...current,
        { role: "user", content: "Yes, place this order." },
        { role: "assistant", content: confirmationMessage },
      ]);
      setPreview(null);
      setHighValueConfirmed(false);
      await Promise.all([refreshCart(), refreshOrders()]);
    } catch (error) {
      setChatError(error instanceof Error ? error.message : "Order confirmation failed.");
    } finally {
      setChatBusy(false);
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
        <div className="auth-card">
          <div className="brand-lockup">
            <span className="brand-mark">t</span>
            <span>twiggy <b>genie</b></span>
          </div>
          <p className="eyebrow">YOUR FOOD, YOUR RULES</p>
          <h1>What sounds good?</h1>
          <p className="muted">Tell Genie what you crave. Your diet and allergens are protected in code.</p>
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
            {authError && <p className="error-text">{authError}</p>}
            <button className="primary-button full-width" disabled={authBusy}>
              {authBusy ? "One moment…" : authMode === "signup" ? "Create my account" : "Log in"}
            </button>
          </form>
          <p className="footnote">Your profile is private to your account. Genie never places an order without your confirmation.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <span className="brand-mark">t</span>
          <span>twiggy <b>genie</b></span>
        </div>
        <div className="user-badge">
          <span className="avatar">{profile.email.slice(0, 1).toUpperCase()}</span>
          <div><strong>{profile.email.split("@")[0]}</strong><small>{profile.diet} · {profile.city}</small></div>
          <button className="ghost-button" onClick={signOut}>Log out</button>
        </div>
      </header>

      <div className="workspace">
        <section className="chat-column">
          <div className="chat-heading">
            <div>
              <p className="eyebrow">YOUR PERSONAL FOOD ASSISTANT</p>
              <h1>Hey there. <span>Hungry?</span></h1>
              <p className="muted">Cravings, constraints, and changes—just say the word.</p>
            </div>
            <div className="safety-pill"><span />Diet & allergy guardrails on</div>
          </div>

          <div className="chat-card">
            <div className="chat-messages">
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

            {trace.length > 0 && (
              <details className="tool-trace" open>
                <summary>Tool activity <span>{trace.length}</span></summary>
                {trace.map((item, index) => (
                  <div className="trace-item" key={`${item.name}-${index}`}>
                    <div className="trace-name"><span className={item.isError ? "trace-dot error" : "trace-dot"} />{item.name.replaceAll("_", " ")}</div>
                    {item.arguments !== undefined && <pre>{JSON.stringify(item.arguments, null, 2)}</pre>}
                    {item.result !== undefined && <pre className={item.isError ? "error-text" : ""}>{JSON.stringify(item.result, null, 2)}</pre>}
                  </div>
                ))}
              </details>
            )}

            {chatError && <div className="inline-error">{chatError}</div>}

            {preview && (
              <div className="preview-box">
                <div className="preview-title"><span>ORDER PREVIEW</span><strong>₹{preview.totalAmount}</strong></div>
                <p className="preview-restaurant">{preview.restaurantName} <span>· about {preview.etaMinutes} min</span></p>
                <ul>
                  {preview.items.map((item) => (
                    <li key={item.id}><span>{item.quantity} × {item.name}</span><b>₹{item.price * item.quantity}</b></li>
                  ))}
                </ul>
                <p className="preview-note">Travel estimate: {preview.travelTimeSource === "openrouteservice" ? "road route" : "straight-line estimate"}. Nothing has been ordered yet.</p>
                {preview.requiresAdditionalConfirmation && (
                  <label className="confirm-check">
                    <input type="checkbox" checked={highValueConfirmed} onChange={(event) => setHighValueConfirmed(event.target.checked)} />
                    I explicitly approve this order above ₹2,000.
                  </label>
                )}
                <button
                  className="primary-button full-width"
                  disabled={chatBusy || (preview.requiresAdditionalConfirmation && !highValueConfirmed)}
                  onClick={() => void confirmOrder()}
                >
                  Yes, place this order
                </button>
              </div>
            )}

            <form className="composer" onSubmit={sendMessage}>
              <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Tell Genie what you're craving…"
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
            <p className="composer-note">Genie always shows a preview and waits for your yes.</p>
          </div>
        </section>

        <aside className="side-column">
          <section className="side-card cart-card">
            <div className="side-card-heading"><div><p className="eyebrow">YOUR ORDER</p><h2>Live cart</h2></div><span className="count-badge">{cart?.items.length ?? 0}</span></div>
            {cart?.items.length ? (
              <>
                <p className="cart-restaurant">{cart.restaurantName}</p>
                <ul className="cart-list">
                  {cart.items.map((item) => (
                    <li key={item.id}>
                      <span className="item-quantity">{item.quantity}×</span>
                      <span className="item-name">{item.name}<small>{item.vegType} · {item.prepMinutes} min prep</small></span>
                      <b>₹{item.price * item.quantity}</b>
                    </li>
                  ))}
                </ul>
                <div className="cart-total"><span>Subtotal</span><strong>₹{cart.totalAmount}</strong></div>
              </>
            ) : (
              <div className="empty-cart"><span>＋</span><p>Your cart is waiting for something delicious.</p></div>
            )}
          </section>

          <section className="side-card profile-card">
            <div className="side-card-heading"><div><p className="eyebrow">YOUR PROFILE</p><h2>Preferences</h2></div><span className="profile-icon">◈</span></div>
            <div className="profile-line"><span>Diet</span><strong>{profile.diet}</strong></div>
            <div className="profile-line"><span>Allergens</span><strong>{profile.allergens.length ? profile.allergens.join(", ") : "None listed"}</strong></div>
            <div className="profile-line"><span>Default budget</span><strong>₹{profile.budget}</strong></div>
            <p className="guardrail-note"><span>✓</span> Every item is checked against these preferences before it can enter your cart.</p>
          </section>

          <section className="side-card orders-card">
            <div className="side-card-heading"><div><p className="eyebrow">RECENT ACTIVITY</p><h2>Your orders</h2></div></div>
            {orders.length ? (
              <ul className="order-list">
                {orders.slice(0, 4).map((order) => (
                  <li key={order.id}>
                    <div className="order-top"><strong>₹{order.totalAmount}</strong><span className={`status status-${order.status.toLowerCase()}`}>{order.status.replaceAll("_", " ")}</span></div>
                    <small>#{order.id.slice(0, 8)} · ~{order.etaMinutes} min</small>
                    <div className="order-actions">
                      <button onClick={() => void refreshOrder(order.id)}>Track</button>
                      {["PLACED", "ACCEPTED", "PREPARING"].includes(order.status) && <button onClick={() => void cancelOrder(order.id)}>Cancel</button>}
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="empty-orders">Your placed orders will show up here.</p>}
          </section>
          <p className="side-footnote">Powered by verified Twiggy tools · MCP ready</p>
        </aside>
      </div>
    </main>
  );
}
