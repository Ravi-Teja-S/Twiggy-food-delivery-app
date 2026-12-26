import { useState } from "react";
import type { AccountDetails, AddressEntry } from "@/lib/account";
import { TwiggyMap } from "./twiggy-map";

export const accountTabs = { profile: "Profile", preferences: "Preferences", addresses: "Delivery addresses" };
export type AccountTab = keyof typeof accountTabs;
export type AccountUser = {
  id: string; email: string; diet: string; allergens: string[]; budget: number;
  city: string; address?: string; latitude?: number; longitude?: number; account?: AccountDetails;
};
type Props = {
  profile: AccountUser;
  tab: AccountTab;
  cities: string[];
  checkout: boolean;
  navigate: (tab: AccountTab) => void;
  save: (changes: object, destination?: boolean) => Promise<void>;
  api: <T>(url: string, init?: RequestInit) => Promise<T>;
};

export function AccountIcon({ name }: { name: AccountTab | "exit" }) {
  const paths = {
    profile: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2",
    preferences: "M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
    addresses: "M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    exit: "M10 3H4v18h6m-1-9h12m-5-5 5 5-5 5",
  };
  return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

export function AccountPanel({ profile, tab, cities, checkout, navigate, save, api }: Props) {
  const info = profile.account ?? {};
  const [name, setName] = useState(info.name ?? "");
  const [age, setAge] = useState(String(info.age ?? ""));
  const [diet, setDiet] = useState(profile.diet);
  const [budget, setBudget] = useState(String(profile.budget));
  const [allergens, setAllergens] = useState(profile.allergens.join(", "));
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const primary: AddressEntry = {
    label: info.label || "Home", address: profile.address ?? "", city: profile.city,
    pin: profile.latitude != null && profile.longitude != null
      ? { latitude: profile.latitude, longitude: profile.longitude } : undefined,
  };
  const entries = primary.address ? [primary, ...(info.others ?? [])] : [...(info.others ?? [])];
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState<AddressEntry>(primary);
  const [makeDefault, setMakeDefault] = useState(false);

  function start(index: number) {
    setDraft(entries[index] ?? { label: "", city: profile.city, address: "" });
    setEditing(index);
    setMakeDefault(index === 0 || checkout || !primary.address);
    setNotice("");
    setError("");
  }

  async function commit(data: object, destination = false) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await save(data, destination);
      setEditing(null);
      setNotice("Changes saved");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save changes.");
    } finally { setBusy(false); }
  }

  function storeAddresses(list: AddressEntry[], apply: boolean) {
    const [first, ...others] = list;
    if (!first) return;
    if (apply && checkout && !first.pin) {
      setError("Choose a delivery pin before returning to checkout.");
      return;
    }
    const changed = first.city !== profile.city;
    if (apply && changed && !window.confirm(`Switch delivery city to ${first.city}? Your cart will be checked again.`)) return;
    void commit({
      account: { label: first.label, others },
      ...(apply ? { city: first.city, address: first.address, confirmCityChange: changed,
        ...(first.pin ?? {clearPin: true}) } : {}),
    }, apply);
  }

  function submit() {
    if (tab === "profile") return void commit({ account: { name, age: age ? Number(age) : null } });
    if (tab === "preferences") return void commit({
      diet, budget: Number(budget), allergens: allergens.split(",").map(x => x.trim()).filter(Boolean),
    });
    if (editing === null) return;
    if (!draft.address.trim() || !draft.label.trim()) return setError("Enter a label and delivery address.");
    const next = entries.filter((_, i) => i !== editing);
    next.splice(makeDefault ? 0 : editing, 0, draft);
    storeAddresses(next, makeDefault);
  }

  async function locate() {
    setLocating(true);
    setError("");
    try {
      const { coords } = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 10000 }));
      setDraft(old => ({...old, pin: {latitude: coords.latitude, longitude: coords.longitude}}));
    } catch { setError("Location unavailable. Try the map or type an address."); }
    finally { setLocating(false); }
  }

  return <div className="account-layout">
    {!checkout && <nav aria-label="Account sections" className="account-tabs">
      {(Object.keys(accountTabs) as AccountTab[]).map(key => <button key={key} type="button" disabled={busy}
        aria-current={key === tab ? "page" : undefined} onClick={() => navigate(key)}>
        <AccountIcon name={key} />{accountTabs[key]}</button>)}
    </nav>}
    <form className="settings-card account-card" onSubmit={e => { e.preventDefault(); submit(); }}
      onChange={() => setNotice("")}>
      {tab === "profile" && <>
        <h2>Personal details</h2>
        <div className="account-fields">
          <label>Full name<input autoComplete="name" maxLength={100} placeholder="Your name" value={name} onChange={e => setName(e.target.value)} /></label>
          <label>Age (optional)<input type="number" min="1" max="120" placeholder="Age" value={age} onChange={e => setAge(e.target.value)} /></label>
        </div>
        <label>Email address<input type="email" value={profile.email} readOnly /></label>
        <div className="account-summary">
          <AccountIcon name="addresses" />
          <div><strong>Default delivery address</strong><p>{profile.address || "No address saved"}</p></div>
          <button type="button" onClick={() => navigate("addresses")}>Manage</button>
        </div>
      </>}
      {tab === "preferences" && <>
        <h2>Food preferences</h2>
        <div className="account-fields">
          <label>Diet<select value={diet} onChange={e => setDiet(e.target.value)}>
            <option value="veg">Vegetarian</option><option value="jain">Jain</option>
            <option value="eggetarian">Eggetarian</option><option value="nonveg">Non-vegetarian</option>
          </select></label>
          <label>Default budget (₹)<input type="number" min="0" max="100000" required value={budget} onChange={e => setBudget(e.target.value)} /></label>
        </div>
        <label>Allergens<input placeholder="Peanuts, milk, soy" value={allergens} onChange={e => setAllergens(e.target.value)} />
          <small>Separate allergens with commas.</small></label>
      </>}
      {tab === "addresses" && editing === null && <>
        <h2>{checkout ? "Choose where to deliver" : "Saved places"}</h2>
        {entries.map((entry, index) => <div className="saved-place" key={index}>
          <div><strong>{entry.label}</strong>{index === 0 && <span>Default</span>}</div>
          <p>{entry.address}</p><small>{entry.city} · {entry.pin ? "Pin saved" : "No pin selected"}</small>
          <div className="place-actions">
            {(index > 0 || checkout) && <button disabled={busy} type="button" onClick={() =>
              checkout && !entry.pin ? start(index) : storeAddresses([entry, ...entries.filter((_, i) => i !== index)], true)}>
              {checkout ? entry.pin ? "Deliver here" : "Set pin" : "Make default"}</button>}
            <button disabled={busy} type="button" onClick={() => start(index)}>Edit</button>
            {index > 0 && <button type="button" disabled={busy} onClick={() => {
              if (window.confirm(`Remove ${entry.label} from saved places?`)) storeAddresses(entries.filter((_, i) => i !== index), false);
            }}>Remove</button>}
          </div>
        </div>)}
        {entries.length < 20 && <button type="button" disabled={busy} className="secondary-button" onClick={() => start(entries.length)}>+ Add address</button>}
      </>}
      {tab === "addresses" && editing !== null && <>
        <h2>{entries[editing] ? "Edit address" : "Add address"}</h2>
        <div className="account-fields">
          <label>Label<input required maxLength={40} value={draft.label} placeholder="Home, work or another place" onChange={e => setDraft({...draft,label:e.target.value})} /></label>
          <label>City<select value={draft.city} onChange={e => setDraft({...draft, city:e.target.value, pin:undefined})}>
            {cities.map(city => <option key={city}>{city}</option>)}</select></label>
        </div>
        <label>Delivery address<textarea required maxLength={500} rows={3} value={draft.address}
          onChange={e => setDraft({...draft, address:e.target.value, pin:undefined})} /></label>
        <div className="place-tools">
          <TwiggyMap key={draft.city} api={api} picker={{ city: draft.city, pin:draft.pin, save:(pin,address) =>
            setDraft(old => ({...old, pin, address:address || old.address})) }} />
          <button type="button" className="secondary-button" disabled={locating} onClick={() => void locate()}>{locating ? "Locating…" : "Use current location"}</button>
          {draft.pin && <>
            <a className="secondary-button" href={`https://www.google.com/maps/search/?api=1&query=${draft.pin.latitude}%2C${draft.pin.longitude}`} target="_blank" rel="noreferrer">Check pin ↗</a>
            <button type="button" className="secondary-button" onClick={() => setDraft({...draft,pin:undefined})}>Remove pin</button>
          </>}
        </div>
        <small aria-live="polite">{draft.pin ? "Pin saved in this draft. Check it matches the address." : "Select a pin before checkout. Editing the street address clears the pin."}</small>
        {editing > 0 && !checkout && <label className="default-choice"><input type="checkbox" checked={makeDefault} onChange={e => setMakeDefault(e.target.checked)} /> Make this my default address</label>}
      </>}
      {error && <p role="alert" className="page-error">{error}</p>}
      {notice && <small role="status">{notice}</small>}
      {(tab !== "addresses" || editing !== null) && <div className="settings-actions">
        <button className="primary-button" disabled={busy || locating}>{busy ? "Saving…" : checkout ? "Save and review order" : tab === "addresses" ? "Save address" : tab === "preferences" ? "Save preferences" : "Save profile"}</button>
        {editing !== null && <button type="button" className="secondary-button" disabled={busy || locating} onClick={() => { setEditing(null); setError(""); }}>Cancel</button>}
      </div>}
    </form>
  </div>;
}
