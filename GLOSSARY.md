# Twiggy Ordering Experience

The ordering experience connects diners with local restaurants and dishes while keeping discovery, ordering, and delivery understandable across cities.

## Language

**Conversation**:
A diner’s durable, resumable Genie chat thread. One **Conversation** can contain multiple **Shopping Cycles**.

**Shopping Cycle**:
A single order attempt, from the diner’s request through cart edits and review until an **Order** is placed or the diner explicitly abandons the attempt. A diner has one active **Shopping Cycle** shared across conversations.

**Shopping Constraints**:
Requirements the diner states for a **Shopping Cycle**, such as diet, allergens, spice, budget, and delivery time. They remain active until the diner explicitly changes them or ends the cycle.

**Search City**:
The canonical city Genie uses to find restaurants and dishes in a **Conversation**. A diner may name a different city to browse; common city aliases resolve to the canonical city name.

**Delivery City**:
The canonical city in a diner's delivery profile. Orders can only be placed with restaurants in the same **Delivery City**. Browsing another **Search City** does not change the **Delivery City**.

**Saved Address**:
A delivery destination a diner keeps for reuse, including a map pin, address details and optional delivery instructions. A diner can designate one **Saved Address** as the default.

**Delivery Serviceability**:
Whether the restaurant serves the diner's **Delivery City**.

**Delivery ETA**:
The estimated number of minutes until delivery, equal to preparation time plus distance-based travel time. For a cart, preparation time is the longest preparation time among its dishes.

**Dish Query**:
A food name or phrase used to find matching menu items. A **Dish Query** searches dish names and variants; it is distinct from a cuisine filter.

**Cuisine Category**:
A named catalog classification assigned to a restaurant and used to group related food offerings.

**Inferred Cuisine**:
A **Cuisine Category** Genie considers likely to contain a requested **Dish Query**. A **Dish Query** may have more than one **Inferred Cuisine**.

**Catalog Match**:
A restaurant or menu item that matches the explicitly requested catalog search criteria, regardless of whether the diner's profile allows ordering it.

**Orderability Decision**:
The server's result for whether a **Catalog Match** may be added to a cart under the diner's diet and allergen profile, including any blocking reasons.

**Order Preview**:
A review of the exact cart contents, total, delivery address, and ETA that may be approved for placement. A changed cart or delivery address requires a new **Order Preview**.

**Order Approval**:
The diner’s explicit approval of the current **Order Preview**. It applies only to that preview and cannot authorize a changed or expired cart.

**Design System**:
The shared visual rules and reusable components that keep Twiggy's ordering experience consistent and usable.

**Design Skeleton**:
The shared layout, typography, spacing, controls, and semantic color rules that remain stable across cities.

**City Pack**:
A city's identity data, native-script name, artwork, and decorative motifs used within the shared **Design Skeleton**.
_Avoid_: City Theme, City Skin

**In-progress Order**:
An order that has been placed, accepted, is being prepared, or is out for delivery.

**Current Order**:
An order the diner is following: all **In-progress Orders**, plus the newest delivered order until another order is placed.

**Past Order**:
An order that was cancelled, or a delivered order that has been superseded by a newer order.

**Slot**:
A named place in a shared component where a **City Pack** can provide artwork or identity without changing the component's geometry or behavior.
