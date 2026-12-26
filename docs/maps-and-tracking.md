# Maps and order tracking

Agreed design for the hackathon. See [cost limits](adr/0001-zero-cost-maps.md), [simulation](adr/0002-simulated-delivery-tracking.md) and [commerce rules](adr/0003-hackathon-commerce-contract.md).

## Choosing a destination

The header shows the selected address label and locality. Open the selector to choose a saved address, search by text, request browser location or adjust a pin. Support Home, Work and custom labels, a default address, apartment and floor, landmark and delivery instructions. Keep manual entry available when GPS is denied or maps fail.

## Finding restaurants

Keep the list available and load the map only on request. Show Twiggy catalogue locations, ratings, cuisine and delivery estimates. Use city-specific markers, panels and dark styling where supported. Genie can use distance and ETA for discovery without imposing a delivery radius.

## Following an order

Push status changes into Genie over server-sent events. A compact chat card opens a full tracking page. Include a tracking link in MCP order results while preserving required fields. Verify ownership before showing any order details.

Label simulated tracking clearly. Show pickup and destination markers, a scooter moving along the road route, completed and remaining segments, distance remaining, arrival estimate, status timeline, recenter and fullscreen controls.

## When services are unavailable

Google Maps is the sole external provider. When routing is unavailable, use the local straight-line estimate at 20 km/h. Keep the timeline and ETA available without a map. City-only MCP users can complete checkout without selecting a pin.
