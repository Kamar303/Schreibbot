# Hill Rider / Schreibbot — Update v156

## Hill Rider
- Obstacles use visible world-positioned colliders. Fixed stones stay fixed in the ground; some later Open End sections add paired stones.
- Bridges, ramps, hills, gaps and the loop have matching track geometry and collision/ground surfaces.
- Ramp and cliff takeoffs no longer use forced jump animations. Vehicle movement follows speed, suspension, gravity, throttle, brake and player-controlled pitch.
- The loop path radius matches the drawn track; throttle and brake control movement around it.
- Open End difficulty increases over distance; online races do not use that difficulty ramp.
- Both game modes use a generated, high-resolution alpine environment image; the road, obstacles and car stay independently animated and physical.
- Vehicle speed, open-top body, seated clothed driver, engine, tank, tyres and suspension are rendered in both game modes.
- Garage upgrades are stored per selected car and change the vehicle artwork (engine/exhaust, tank size and steel/gold/ultra stages, tyre/rim and suspension coil). Character options include head shape, skin tone, hair colour/style, hat, jacket, trousers and shoes; the driver can also be hidden.
- Garage/shop/game screens use a single back-to-menu arrow and a consistent dark theme.
- Road markings are anchored to world positions rather than the camera.

## Handwriting workspace
- Long helper paragraphs and repeated technical explanations are hidden. Controls, labels, privacy details and live status/error messages remain available.

## Files changed
- `car-game.js`
- `index.html`
- `car-tower-games.css`
- `service-worker.js`
- `hill-rider-environment.webp`
- `ARCADE-UPDATE-v156.md`
