# Bengaluru city artwork animations

These Lottie JSON exports use the existing city artwork as embedded raster images. The original WebP files remain the static fallback.

| City artwork | Lottie export | Motion included |
| --- | --- | --- |
| `culture.webp` | `culture-flower-garland.json` | Gentle illustration sway. The garland tying action is not separately animated because the seller and garland are one raster layer. |
| `delivery.webp` | `delivery-scooter-speed.json` | Subtle ride bob and animated speed lines. The baked-in wheels do not rotate independently. |
| `empty.webp` | `empty-sleeping-dog.json` | Gentle sleeping bob and animated Z z z. |
| `kitchen-speciality.webp` | `kitchen-speciality-dosa-walk.json` | Gentle walking bob. Dosa balancing and individual limbs are not separately animated in the raster. |
| `notice-board.webp` | `notice-board-ajja-look.json` | Small whole-illustration turn. Face, eyes, and smile are not separately animated. |

For app integration, map each city artwork key to the matching JSON export and retain its `.webp` source as the fallback. The current `CityArtwork` pack can use these files once app integration is requested.
