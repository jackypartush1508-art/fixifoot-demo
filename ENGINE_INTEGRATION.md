# Fixifoot engine integration (v15.1)

The web app is static and runs in the browser. It keeps a **live, approximate preview**: the total-contact check (`contact.js`), the auto-prescription (`rx.js` `suggestRx`), manual edits and a decal preview of the insole text. The **Python Fixifoot engine** (`/workspace/fixifoot-engine/`, built separately) produces the production files: the parametric insole STL with the edits applied, the debossed underside text, its own contact heatmap and % contact, measurements and a suggested Rx.

The adapter is in `engine.js`, and its UI is the **Fixifoot engine** card in Production → Validation:

- **Send to engine:** `POST {engineUrl}/v1/insole` with the request JSON below. The response is the result JSON. The engine URL is set with ⚙ Engine URL (saved as `localStorage.fxEngineUrl`) or with `window.FIXI_ENGINE_URL` in config.js.
- **⬇ Engine request (JSON):** download the same request as a file, for offline or batch runs.
- **⬆ Import engine result:** load a result JSON file.

A valid result is saved on the order at `orders.workflow.engine[side]` as a compact summary with no mesh payload. If the result has an insole STL, it is placed on the scan and the in-browser total-contact check runs on it too, so both % values show side by side.

CORS: the engine must allow `POST` from `https://jackypartush1508-art.github.io` with `Content-Type: application/json`.

## Request: `fixifoot-engine/1`

```json
{
  "version": "fixifoot-engine/1",
  "requestId": "uuid",
  "createdAt": "2026-12-17T09:00:00.000Z",
  "orderId": "FXF-MXRC00FH",
  "product_type": "insole",
  "side": "R",
  "branchId": "bgc",
  "customer": { "id": "uuid", "name": "Juan Dela Cruz" },
  "product": { "id": "fullcontact", "kind": "insole", "name": "Full-contact TPU insole", "shore": "90A", "sku": "FX-INS-FULLCONTACT-EU40" },
  "sandal": null,
  "scan": {
    "side": "R", "source": "file", "file": "right.stl", "units": "mm",
    "soleOnly": true,
    "scanMethod": "fullwb_plate",
    "storagePath": "customers/<id>/scans/right.stl",
    "toAppMatrix": [16 numbers, column-major 4x4: as-scanned file coordinates -> app frame (Y-up, mm, heel at +z, floor y=0)],
    "format": "stl", "encoding": "base64", "frame": "as-scanned",
    "data": "<binary STL, base64>"
  },
  "appMeasurements": { "lengthMm": 250, "ballWidthMm": 104, "heelWidthMm": 74, "archHeightMm": 4.4, "csi": 77,
                       "archType": "flat", "rearfootDeg": null, "ballLinePct": 73, "archApexPct": 40 },
  "rx": { "...": "structured prescription, schema = rx.js emptyRx()" },
  "edit": { "archBoost": 6, "heelCupDepth": 17, "rearfootDeg": -3, "forefootDeg": 0,
            "metPad": { "on": true, "heightMm": 4.5, "offsetMm": 0 },
            "reliefs": [ { "u": 0.74, "sn": 0.1, "ru": 0.04, "rs": 0.25, "depth": 2 } ] },
  "params": { "...": "the app's resolved insole parameters (rules.js + rx + edit)" },
  "text": {
    "enabled": true, "mode": "deboss", "placement": "underside-heel", "direction": "heel-to-toe",
    "depthMm": 0.8, "font": "bold", "minStrokeMm": 1.6, "minCapMm": 5, "autoFit": true,
    "lines": [ { "role": "logo", "text": "FIXIFOOT", "capMm": 9 },
               { "role": "name", "text": "JUAN DELA CRUZ", "capMm": 6.1 },
               { "role": "marker", "text": "R  FXF-MXRC00FH", "capMm": 5.3 } ],
    "customerName": "JUAN DELA CRUZ", "sideMarker": "R", "orderNo": "FXF-MXRC00FH",
    "area": { "uFrom": 0.05, "uTo": 0.40, "lenMm": 80.5, "widthMm": 40.3 }
  },
  "want": { "insole": "stl", "heatmap": "per-vertex", "contact": true, "measurements": true, "suggestedRx": true }
}
```

Notes on the request:

- `product_type` is `"insole"` or `"sandal"`. Sandal covers flip-flops, slides, the two-strap sandal and the clog. The same value is copied into `rx.product_type`. For a sandal order, `sandal` is set as follows (sizes EU 34–48):
  `{ "size": "40", "soleColor": "#1f2a30", "strapColor": "#c8784a", "soleThickness": "slim|standard|thick", "textPlace": "footbed|side" }`.
  Sandal text goes on the footbed at the heel, or on the side of the sole when `textPlace` is `side`. Insole text always goes under the heel.

- `scan.data` is left out when the raw mesh isn't in memory, for example an order reopened from the cloud. In that case the engine uses `scan.storagePath` from the Supabase `scans` bucket.
- `scan.soleOnly` is true for EZSTEP-type plate scans: sole only, no dorsum, rim walls up to about 21 mm.
- **Coordinates for `edit.reliefs`:** `u` runs from 0 at the heel to 1 at the toe, as a fraction of foot length. `sn` is the signed position across the foot, from -1 at the lateral edge to +1 at the medial edge. `ru` and `rs` are the ellipse radii in those units, and `depth` is in mm.
- `text.lines[].capMm` holds the app's auto-fit. The engine may fit again with its own font metrics, but it must keep the depth within 0.6–1.0 mm and strokes at or above `minStrokeMm`. The text always stays on the underside, never on the foot side.
- The scan-method ids are listed in `contact.js` `SCAN_METHODS`: nonwb, semiwb_foambox, semiwb_seated, fullwb_glass, fullwb_plate, fullwb_standing, unknown.

## Result

```json
{
  "version": "fixifoot-engine/1",
  "engineVersion": "0.3.0",
  "requestId": "uuid (echo)",
  "status": "ok",
  "error": null,
  "insole": { "format": "stl", "encoding": "base64", "units": "mm", "frame": "scan", "file": "FXF-...-insole-right.stl", "data": "<base64>", "url": null },
  "contact": {
    "percent": 86.4,
    "thresholdsMm": [1, 3],
    "regions": { "heel": { "contactPct": 92 }, "arch": { "contactPct": 81 }, "met": { "contactPct": 88 } },
    "heatmap": { "kind": "per-vertex", "of": "scan", "distancesMm": [0.2, 0.4, 1.8] }
  },
  "measurements": { "lengthMm": 251, "ballWidthMm": 102, "heelWidthMm": 64, "archIndex": 0.356, "archHeightMm": 5.0, "archType": "flat", "rearfootDeg": null },
  "suggestedRx": { "...": "same schema as rx.js emptyRx()" },
  "text": { "applied": true, "lines": ["FIXIFOOT", "JUAN DELA CRUZ", "R  FXF-MXRC00FH"], "depthMm": 0.8 },
  "warnings": ["arch contact below 80 %"]
}
```

Notes on the result:

- **Required fields:** none, strictly. Whatever is present gets used. `status` must be `"ok"` if it is present.
- **Heatmap kinds:** `heatmap.kind` is either `per-vertex` (one signed distance per scan vertex, in mm; negative means the insole penetrates the foot) or `grid`. A grid looks like this: `{ "kind": "grid", "res": 1, "x0": -50, "y0": 0, "nx": 110, "ny": 260, "values": [...] }`, row-major, mm, with `null` meaning outside the foot.
- **Insole frame:** `insole.frame` decides how the app places the insole on the scan.
  - `"scan"` (recommended): the STL uses the same coordinates as the input scan. The app applies `toAppMatrix` and the placement is exact.
  - `"app"`: the STL is already in the app frame. Placement is exact.
  - `"print"`: the STL is in the Fixifoot print frame (Z-up, centred, resting on z=0) and keeps the 80-byte header tag `FIXIFOOT-FRAME1 <side> <cx> <cz> <y0>` from the STL the app exported. Placement is exact.
  - Anything else: shape search. This is approximate, roughly 1 mm and 1°, which can cost tens of % contact.
- **Insole file:** `insole.url` can replace `data` for large files, for example a signed Supabase Storage URL. The app stores the url and size, not the mesh.
- **Validation:** the app checks each result with `checkEngineResult()` and rejects an unknown version prefix, a non-ok status, a `contact.percent` that isn't a number, an insole with neither data nor url, and an unknown heatmap kind.

## What is stored on the order (`orders.workflow`, jsonb; additive, no schema change)

- `label`: `{ showName, name }`, set per order in the prescription form under Insole text.
- `edit[side]` and `editVersions[side]`: the manual edits and their version history.
- `engine[side]`: `{ at, requestId, engineVersion, percent, regions, measurements, suggestedRx, text, warnings, insole: { format, url, bytes, file } }`.


## Status with engine v1 (17 Dec 2026)

- **Tested locally:** `uvicorn api.app:app --host 127.0.0.1 --port 8000` was run on the box against the EZSTEP scans, and `POST /v1/insole` returned `status: ok`.
- **Insole placement:** `insole.frame = "scan"` is placed exactly through `toAppMatrix`.
- **Heatmap:** the per-vertex heatmap length equals the number of non-indexed corners of the scan the app sent (R 70,653, L 69,936). It is drawn on the real scan mesh in Validation. Use **Show the engine heatmap on the 3D foot**.
- **Alignment check:** for plantar vertices, the app compared the foot-to-engine-insole gap it measures itself with the engine's distance. The two differ by a constant 1.5 mm (median 1.50, p90 1.63 mm), which is the engine's allowance. The spatial spread is only 0.13 mm.
- **Colours on the engine view:** green is the contact band [−plannedSoftTissueMm, +1 mm], yellow is 1–3 mm, red is over 3 mm, and purple means the insole pushes in further.
- **Asks for the engine:**
  - Please add a per-corner class array, for example `contact.heatmap.classes_b64` as uint8 (0 outside, 1 contact, 2 planned, 3 near, 4 gap, 5 penetration, 6 relief). The app could then tell planned support (arch lift, post, pad) apart from real pressure in purple areas.
  - `sandal.textPlace` (footbed or side) is not implemented yet. The app keeps the choice and shows the engine's warning.
- **Optional shared secret:** set `localStorage.fxEngineKey`, which is sent as `X-API-Key`. It is visible in the browser, so treat it only as a light gate. The real protection is CORS plus HTTPS plus rate limits.
- **Sign convention:** `edit.rearfootDeg` and `edit.forefootDeg` are positive for a medial post (varus / forefoot varus) and negative for lateral. See `rx.js` `applyEdit`.
- **Endpoint:** the app calls only `POST {engineUrl}/v1/insole`.

## v15.7 – 3D fit view and the optional aligned pair

The app's **3D fit view** (wizard Check step and Advanced → Validation) shows the foot scan in 3D with the insole directly beneath it, in the same coordinates.

Current engine v1 path (unchanged):
- `POST {engineUrl}/v1/insole` returns `insole` (STL, base64 in `insole.data`) with `insole.frame = "scan"`. The app moves it into the app frame with the scan's `align.toApp` matrix (the same `toAppMatrix` sent in the request).
- The contact colours on the insole top come from `contact.heatmap` (per-vertex distances, one per scan triangle corner). If there is no heatmap, the app uses its own `contact.js` distances.
- If the engine is unreachable or returns an error, the panel shows the in-app insole preview instead, and says so.

Future engine response – optional aligned pair (accepted now, ignored when absent):

```json
{
  "foot_stl_b64": "<base64 binary STL, mm>",
  "insole_stl_b64": "<base64 binary STL, mm>",
  "frame": "shared"
}
```

- The two files must be in **one shared frame**, in mm. The app draws them exactly as returned, with no extra alignment or seating.
- They may also be nested: `aligned.foot_stl_b64` / `aligned.insole_stl_b64` (also `alignedPair` or `meshes`).
- `frame`: `"shared"` or omitted means the pair is drawn as-is (any orientation is fine for viewing). `"scan"` means the shared frame is the scan frame, and the app applies `toApp` to **both** meshes, so they stay aligned and stand Y-up like the rest of the app.
- When the pair is present it takes priority over `insole`. The heatmap colouring still uses the app's contact check on that insole, because the per-corner heatmap belongs to the scan we sent, not to the returned foot mesh.
- Please keep `insole` in the response as well, so older app versions keep working.

## v15.8 – intake, staff sliders, shared frame, classes, engine metadata

### Request (all optional, sent only when set; older engines ignore them)
Top level of `POST /v1/insole` (the engine also reads them from `rx`):

| field | values | when sent |
|---|---|---|
| `shoe_type` | `sport` / `casual` / `dress` / `work` (labels: Sport shoes, Everyday, Dress/leather, Work/safety) | always (default `casual`) |
| `weight_kg` | number | when entered |
| `support_level` | `standard` / `reinforced` / `extra` | only when Advanced staff override it (otherwise the engine derives it: < 70 standard, 70–95 reinforced, > 95 extra) |
| `shell_thickness_mm` | 1.5–6.0 | only when staff moved the slider |
| `arch_support_mm` | −3.0–+6.0 (added to the auto arch lift) | only when staff moved the slider |
| `heel_thickness_mm` | 3.0–10.0 | only when staff moved the slider |
| `heel_cup_depth_mm` | 6.0–22.0 | only when staff moved the slider |

The intake (shoe type, weight, staff overrides) is saved on the order (`orders.workflow.intake`) and the shoe type and weight on the customer (`customers.profile.settings.intake`).

### Response – shared frame
- `foot_stl_b64` + `insole_stl_b64`, top level or under `aligned`, with `frame: "shared"`.
- `"shared"` is the **engine frame**: Z-up, +Y heel → toe, mm, origin at the heel back on the ground, foot already resting on the insole. The app draws both meshes exactly as returned and only turns them Z-up → Y-up for the viewer ((x, y, z) → (x, z, −y)); no scan alignment, seating or scaling.
- `"scan"`: `toApp` is applied to both. `"app"`: drawn unchanged.
- The camera is re-aimed when the source changes from the preview to the engine result, because the shared frame puts the heel at z = 0 instead of centred.

### Response – classes
- `classes_b64` (or `contact.heatmap.classes_b64`): uint8 per scan corner, same order as the distances. 0 outside, 1 contact (green, “Touching 0–1 mm”), 2 planned correction → dark green “Planned support”, 3 near (yellow, “Small gap 1–3 mm”), 4 gap (orange, “Gap > 3 mm”), 5 penetration → red/purple “Pressing beyond plan”, 6 relief (grey).
- Without classes the distance colouring is kept.

### Response – metadata (key names not confirmed yet)
Read defensively from `metadata`, `meta`, the top level, `support`, `resolved`, `effective`:
- shoe type: `shoe_type` / `shoeType`; support level: `support_level` / `supportLevel`; `weight_kg`
- effective values: `effective_params` / `effectiveParams` / `effective` / `resolved_params`
- print settings: `print_settings` / `printSettings` / `print`, with `infill_pct` / `infillPct` / `infill` and `wall_count` / `walls` / `wallCount`

Shown under the 3D view, in the order detail (“Shoe, support & engine settings”) and in the customer PDF (“Shoe type, support and build”). Stored per side in `orders.workflow.engineMeta`.

## v15.9 – wired to the live platform engine

### Request
- **Outline:** the official Fixifoot template is the engine default. The app does **not** send `rx.outline` (it is removed from the request unless an old outline was explicitly chosen) and does not send `rx.template_length_mm`.
- `shoe_type`: `sport` / `casual` / `dress` / `work`, default `casual`. Buttons: Sport shoes, Casual, Dress/leather, Work/safety.
- `weight_kg`: support preview uses the engine thresholds: standard < 70, reinforced 70–95, extra > 95.
- Optional `shoe_size` + `size_system` (`eu` default, `us_men`, `us_women`, `uk`), sent only when a shoe size is entered. Saved on the order and the customer intake.
- Staff sliders unchanged: `shell_thickness_mm` 1.5–6, `arch_support_mm` −3–+6, `heel_thickness_mm` 3–10, `heel_cup_depth_mm` 6–22, sent only when touched.
- **Heel cup and the shoe preset:** the engine treats `rx.heelCupMm` as an explicit heel cup, which overrides the shoe-type preset. The simple wizard sends its auto prescription, so for wizard orders (and the wizard preview) the app leaves the heel-cup keys out of `rx`. A heel cup changed later by a clinician in Validation is still sent. Verified live: work gives heel cup 18 mm, casual 13 mm.

### Response (exact keys read first, v15.8 fallbacks kept)
- `foot_stl_b64`, `insole_stl_b64`, `frame: "shared"`, `aligned{foot_stl_b64, insole_stl_b64, frame: "shared"}`: engine frame, Z-up, +Y heel to toe, mm.
- `contact.heatmap.classes_b64` (+ `classes_legend`): 2 = planned (dark green, “Planned support”), 5 = pressing (red/purple, “Pressing beyond plan”).
- `shoe_type`, `support_level`, `support`, `print_settings`, `effective_params`, `recommended_size{eu, us_men, us_women, uk, mondopoint_mm}`, `size_used`.
- Heel cup shown everywhere (3D view line, order detail, PDF “What we built into your insole” and “Shoe type, support and build”) comes from `effective_params.heel_cup_depth_mm`, not `rxUsed.heel_cup`.
- `recommended_size` is shown on the order detail and in the customer PDF.
- **Difference from the spec:** the live `/v1/insole` response does **not** include `shoe_type_preset` (the pipeline computes it, but `platform.py` does not copy it into the /v1 response). The app reads it when present and otherwise just omits it.
- Engine metadata is stored for **both** feet when the wizard order is saved, even if only one side's 3D view was opened (cached results are reused, missing sides are fetched).
