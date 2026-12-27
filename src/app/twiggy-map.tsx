import { useCallback, useEffect, useRef, useState } from "react";
import { measurePath, type Point } from "@/lib/map-path";

type Pin = { latitude: number; longitude: number };
type Marker = { position: Point | { toJSON(): Point }; addListener(name: string, cb: () => void): void };
type Prediction = { text: { toString(): string }; toPlace(): {
  fetchFields(options: { fields: string[] }): Promise<unknown>;
  location?: { toJSON(): Point }; formattedAddress?: string;
} };
type Maps = {
  Map: new (node: HTMLElement, options: object) => {
    fitBounds(bounds: unknown, padding: number): void;
    setCenter(p: Point): void; setZoom(z: number): void;
    addListener(name: string, cb: (e: { latLng: { toJSON(): Point } }) => void): void;
  };
  marker: { AdvancedMarkerElement: new (options: object) => Marker };
  LatLngBounds: new () => { extend(point: Point): void };
  Polyline: new (options: object) => { setPath(path: Point[]): void };
  places: { AutocompleteSuggestion: { fetchAutocompleteSuggestions(options: object):
    Promise<{ suggestions: { placePrediction?: Prediction }[] }> } };
};
let loading: Promise<Maps> | undefined;
function loadMaps() {
  if (loading) return loading;
  loading = new Promise<Maps>((resolve, reject) => {
    const script = document.createElement("script");
    const key = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
    if (!key) return reject(new Error("Missing map key"));
    script.src = "https://maps.googleapis.com/maps/api/js?libraries=marker,places&v=weekly&key=" + encodeURIComponent(key);
    const timer = setTimeout(reject, 12000);
    script.onload = () => {
      clearTimeout(timer);
      const maps = (window as Window & { google?: { maps: Maps } }).google?.maps;
      if (maps?.marker) resolve(maps);
      else reject();
    };
    script.onerror = () => { clearTimeout(timer); reject(); };
    document.head.append(script);
  });
  loading.catch(() => { loading = undefined; });
  return loading;
}

type Place = Pin & { closedLabel?: string | null; name: string; rating: number; cuisine: string; etaMinutes: number };
type Track = { approximate: boolean; pickup: Point; destination: Point; path: Point[]; name: string };
type Props = {
  api: <T>(url: string, init?: RequestInit) => Promise<T>;
  picker?: { city: string; pin: Pin | undefined; save(pin: Pin, address?: string): void };
  restaurants?: Place[];
  order?: { id: string; createdAt: string };
};

export function TwiggyMap(props: Props) {
  const [open, setOpen] = useState(false);
  if (props.order) return <div className="twiggy-map"><MapPanel {...props} /></div>;
  const label = props.picker ? "Choose on map" : "Restaurant map";
  return <div className="twiggy-map">
    <button type="button" className="secondary-button" aria-expanded={open}
      onClick={() => setOpen(!open)}>{open ? "Close map" : label}</button>
    {open && <MapPanel {...props} />}
  </div>;
}

function MapPanel({ api, picker, restaurants, order }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState("Loading map…");
  const [suggestions, setSuggestions] = useState<Prediction[]>([]);
  const [term, setTerm] = useState("");
  const [selected, setSelected] = useState<Point>();
  const [address, setAddress] = useState("");
  const [approximate, setApproximate] = useState(false);
  const [failed, setFailed] = useState(false);
  const focus = useRef<(p: Point) => void>(() => {});
  const generation = useRef(0);
  const [initial] = useState({ picker, restaurants, order });
  const request = useCallback(<T,>(body: object) => api<T>("/api/maps", { method: "POST", body: JSON.stringify(body) }), [api]);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const node = root.current!;
    async function init() {
      const center = await request<Point>({ action: "load", city: initial.picker?.city });
      if (stopped) return;
      const maps = await loadMaps();
      if (stopped) return;
      const map = new maps.Map(node, { center, zoom: initial.picker && !initial.picker.pin ? 12 : 14, mapId: "DEMO_MAP_ID",
        mapTypeControl: false, streetViewControl: false, fullscreenControl: true });
      function mark(position: Point, title: string, text: string, gmpDraggable = false) {
        const content = document.createElement("span");
        content.className = "twiggy-marker";
        content.textContent = text;
        return new maps.marker.AdvancedMarkerElement({ map, position, title, content, gmpDraggable });
      }
      const bounds = new maps.LatLngBounds();
      if (initial.picker) {
        const pin = initial.picker.pin;
        const start = pin ? { lat: pin.latitude, lng: pin.longitude } : center;
        map.setCenter(start);
        const marker = mark(start, "Delivery pin", "Drop-off", true);
        setMessage("Tap the map or drag the pin, then confirm the location.");
        const choose = (p: Point) => {
          generation.current++;
          marker.position = p;
          setSelected(p);
          setAddress("");
          setSuggestions([]);
          setTerm("");
        };
        focus.current = p => { choose(p); map.setCenter(p); map.setZoom(17); };
        map.addListener("click", e => choose(e.latLng.toJSON()));
        marker.addListener("dragend", () => {
          const p = marker.position;
          choose("toJSON" in p ? p.toJSON() : p);
        });
      } else if (initial.restaurants) {
        for (const place of initial.restaurants) {
          const p = { lat: place.latitude, lng: place.longitude };
          bounds.extend(p);
          const summary = [place.name, place.cuisine, place.rating + " ★", place.closedLabel ?? "~" + place.etaMinutes + " min"].join(" · ");
          mark(p, summary, place.rating + " ★").addListener("click", () => setMessage(summary));
        }
        map.fitBounds(bounds, 48);
        setMessage("Select a rating to see the restaurant and estimated delivery time.");
      } else if (initial.order) {
        const { id, createdAt } = initial.order;
        const data = await request<Track>({ action: "track", id });
        if (stopped) return;
        setApproximate(data.approximate);
        mark(data.pickup, data.name, "Pickup");
        mark(data.destination, "Delivery pin", "Drop-off");
        const path = data.path;
        for (const point of [data.pickup, ...path, data.destination]) bounds.extend(point);
        map.fitBounds(bounds, 55);
        if (path.length < 2) {
          setMessage("Road route unavailable. Follow the order timeline above.");
          return;
        }
        const measure = measurePath(path);
        const rider = mark(path[0]!, "Simulated rider", "🛵");
        const done = new maps.Polyline({ map, strokeColor: "#64748b", strokeWeight: 4 });
        const ahead = new maps.Polyline({ map, strokeColor: "#166534", strokeWeight: 5 });
        const update = () => {
          const fraction = (Date.now() - Date.parse(createdAt) - 35000) / 25000;
          const { position, index, remaining } = measure(fraction);
          rider.position = position;
          done.setPath([...path.slice(0, index), position]);
          ahead.setPath([position, ...path.slice(index)]);
          setMessage("Simulated delivery · " + (fraction < 0 ? "Awaiting pickup" : fraction >= 1 ? "Delivered" : remaining.toFixed(2) + " km left"));
          if (fraction >= 1) window.clearInterval(timer);
        };
        timer = window.setInterval(update, 250);
        update();
      }
    }
    Promise.resolve().then(() => stopped ? undefined : init()).catch((error) => {
      if (stopped) return;
      setFailed(true);
      setMessage(error instanceof Error && error.message.startsWith("No delivery pin") ? error.message :
        "Map unavailable. You can still use the address form, restaurant list or order timeline.");
    });
    return () => { stopped = true; window.clearInterval(timer); node.replaceChildren(); };
  }, [initial, request]);

  useEffect(() => {
    if (term.trim().length < 3) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        await request({ action: "places" });
        if (cancelled) return;
        const maps = await loadMaps();
        const result = await maps.places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: term, includedRegionCodes: ["in"],
        });
        if (!cancelled) setSuggestions(result.suggestions.flatMap(s => s.placePrediction ? [s.placePrediction] : []));
      } catch {
        if (!cancelled) setMessage("Search unavailable. Select a point on the map.");
      }
    }, 450);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [term, request]);

  async function selectPlace(prediction: Prediction) {
    const version = ++generation.current;
    try {
      await request({ action: "places" });
      const place = prediction.toPlace();
      await place.fetchFields({ fields: ["location", "formattedAddress"] });
      if (!place.location) throw new Error();
      if (version !== generation.current) return;
      focus.current(place.location.toJSON());
      setAddress(place.formattedAddress ?? "");
    } catch { setMessage("Select a point on the map instead."); }
  }

  async function confirmPin(p: Point) {
    const version = ++generation.current;
    let label = address;
    if (!label) {
      try {
        label = (await request<{ address: string }>({ action: "reverse", ...p })).address;
      } catch { label = ""; }
    }
    if (version !== generation.current) return;
    picker?.save({ latitude: p.lat, longitude: p.lng }, label);
    setMessage(label ? "Check the address, then save your preferences." : "Check your typed address before saving.");
  }

  return <div className="map-panel">
    {picker && !failed && <>
      <input aria-label="Search for a delivery location" placeholder="Search a street or landmark" value={term}
        onChange={e => { generation.current++; setTerm(e.target.value); setSuggestions([]); setSelected(undefined); }}
        onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }} />
      {suggestions.map((item, i) => <button type="button" className="map-suggestion" key={i}
        onClick={() => void selectPlace(item)}>{item.text.toString()}</button>)}
    </>}
    <div ref={root} hidden={failed} className="map-canvas" />
    {approximate && <p>Approximate route using the current pin for the same address. The original pin was unavailable.</p>}
    <p>{message}</p>
    {picker && selected && <button type="button" className="secondary-button"
      onClick={() => void confirmPin(selected)}>Use this pin</button>}
  </div>;
}
