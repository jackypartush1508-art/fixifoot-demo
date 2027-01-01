# v21.2 — designer fixes, refresh persistence and upload conflicts (Jan 1, 2027)

Status: implemented and regression-tested locally on branch v21. Not pushed. Service worker version 21.2; app version v21.2.
v21 was rebased onto main 31fa22e from /workspace/v18-plan/repo. config.js was not changed by this work and points to https://compounds-samba-xml-prerequisite.trycloudflare.com.

## Changes
- 2f786e1, 6e5261c, 31fe4db: staff Left foot / Right foot buttons form an equal 50/50 row, Left on the left and Right on the right, with secondary styling and cyan when selected. 422 and 409 check_sides banners have primary Rescan actions. While a rescan banner is visible, diagnosis Continue is a text link. Raw staff text above Confirm was removed, and API parameter names are cleaned from UI text. Opening order or diagnosis with no feet redirects to the scan screen.
- 8860e99: engine analysis, score, recommendation and gate state persist across refresh; existing print jobs are verified again after refresh.
- 791a08e, 0835e03: an upload detected for an occupied slot does not overwrite it. An amber banner asks the customer to check which foot they scanned, with primary Rescan and secondary "Use as left foot" (or right). The secondary action places the scan in the other slot and sends /analyze-pair with the chosen sides and no overrides. If a foot is missing, Continue remains visible and disabled, with a #8CB4C4 hint below it.
- 3378bfd, e6b46ee: **final order gate.** After a successful analysis, Confirm unlocks when both feet have order_ok === true and there is no other gate failure. If /run returns order_ok, the app uses it immediately; otherwise it uses the verify response. If the response has no order_ok field, the gate falls back to print_ok === true. print_ok on the new engine means printer-ready. Slicing no longer controls the order, and the customer does not see a slicing wait. This supersedes the earlier slicing gates in 9b9900e and bc78f85.
- Slicing status is shown only to staff: pending/queued ("Slicing · queue #N"), done ("Print time ~X h · Filament ~Y g (est.)"), failed, timed out or skipped, plus the G-code warnings count. The app polls verify in the background every 4 seconds for up to 10 minutes, stopping at a terminal state. Background polling updates slicing information only and never changes the order gate.
- e52d4ba: staff filament amount is labelled as an estimate, because the material is a TPU+EVA blend and the engine calculates grams using TPU density. Customer material copy is unchanged pending Jacky's decision.
- 8f1766a: orders save slice_status, print_time_min, filament_g and gcode_url for each foot under engineJob.jobs, plus a pair summary under engineJob. Pair totals are summed; each foot's G-code URL is stored on that foot, and the pair-level gcode_url is null. Local orders are saved in localStorage. Cloud orders use the existing orders.settings JSON, with no database migration. Orders confirmed before slicing finishes are updated when background results arrive.

## Test results — desktop 1440x900 and mobile 390x844
Full final3c regression against staging engine 8001 through local CORS proxies, using /workspace/fe211/run7.mjs. All runs were serial, one browser at a time. There were 16 runs in the full suite, followed by one serial rerun of desktop normal to capture the updated filament copy. Every run exited 0; the longest took 156 seconds.

| Scenario | Desktop | Mobile | Evidence |
|---|---|---|---|
| Normal pair + refresh diagnosis + refresh order | Pass | Pass | Confirm unlocked while slicing was held pending. Refresh restored score 52, Work & Stand and "Continue with Work & Stand", re-verified the existing jobs and unlocked the order. Background updates changed the saved order from pending to done with print time, filament and G-code URL for each foot. Slicing details were hidden from the customer. |
| pranav-flat-left: staff Left → Confirm | Pass | Pass | Initially locked because the side was unconfirmed. Staff buttons measured 650/650 px on desktop and 162/162 px on mobile, 44 px high, Left on the left. Selecting Left turned it cyan; the rerun unlocked Confirm while slicing continued. |
| ishaan 422: Rescan left foot and reupload | Pass | Pass | 422 orientation_uncertain kept the order locked and demoted Continue. Rescan cleared and highlighted only the left slot. Uploading a valid pair returned 200 and unlocked Confirm. |
| ishaan 422: staff Use anyway | Pass | Pass | Use anyway appeared only for staff. Override analysis returned 200, but the print checks failed, so Confirm remained locked. |
| Same-side 409 check_sides | Pass | Pass | 409 showed the amber banner and Rescan. Rescan cleared both feet and kept the order locked. |
| Generic 422 (mock proxy) | Pass | Pass | "We couldn't read this scan. Please rescan." with Rescan; Rescan cleared both scans and the order stayed locked. |
| Occupied-slot conflict: Rescan right foot | Pass | Pass | Amber banner; existing right scan preserved and no analysis request before a choice. Primary Rescan right foot cleared and highlighted the right slot. |
| Occupied-slot conflict: Use as left foot | Pass | Pass | After recreating the conflict, the secondary action put the new scan in the left slot and sent one /analyze-pair with the chosen sides and no overrides. The engine returned 422 orientation_uncertain for the original scan still in the right slot, and the app offered Rescan right foot. |
| Missing foot: locked Continue | Pass | Pass | Continue visible and disabled with no feet and with only the right foot. Hint "Add your left foot scan to continue", color rgb(140, 180, 196). |
| Slicing failed / timeout and legacy fallback (simulated) | Pass | Pass | Failed slicing, and a transition from pending to timeout, left Confirm enabled because order_ok was true. Staff saw the failure or timeout; customers did not. Polling stopped at terminal states. Without order_ok, print_ok false locked Confirm and print_ok true unlocked it. |

### Time from analysis to unlock — normal pair
| Viewport | Analysis start → unlock | Analysis response → unlock | Last foot's order_ok → unlock |
|---|---|---|---|
| Desktop | 46.3 s | 45.8 s | less than 0.1 s |
| Mobile | 46.5 s | 46.0 s | less than 0.1 s |

The first desktop run, before the filament copy change, took 45.5 s from analysis start. Most of the time is the engine's two sequential /run requests, about 22–23 seconds per foot. The recorded unlock time is when the app received both results and published the unlocked state; the order screen then showed Confirm enabled.

No JavaScript exceptions, Hebrew text or page-level horizontal overflow were recorded in the results (desktop 1425/1440, mobile 390/390). node --check passed for changed JavaScript. The later cloud persistence change was checked separately with a mocked cloud client: initial save, background update and preservation of other order settings passed.

## Screenshots
Directory: /workspace/fixifoot-v18-assets/v21-shots/. The following exist for both desktop and mobile:
- final3-{desktop,mobile}-slice-pending-order.png and final3-{desktop,mobile}-slice-pending-staff-order.png (pending state and queue position simulated)
- final3-{desktop,mobile}-normal-staff-slice-order.png
- final3-{desktop,mobile}-normal-refreshed-diagnosis.png
- final3-{desktop,mobile}-pranavflat-staff-order.png, final3-{desktop,mobile}-pranavflat-selected-order.png (captured immediately after choosing Left, before the rerun finished), final3-{desktop,mobile}-pranavflat-after-choice-order.png
- final3-{desktop,mobile}-ishaan-analysis.png, final3-{desktop,mobile}-ishaan-anyway-staff-order.png, final3-{desktop,mobile}-sameside-analysis.png
- final3-{desktop,mobile}-conflict-scan.png, final3-{desktop,mobile}-missing-foot-scan.png
- final3-{desktop,mobile}-slice-failed-staff-order.png (simulated)

Reviewed screenshots show Left on the left and English only, with no horizontal scrolling or mid-word breaks in interface text. Duplicate, redundant or misleading screenshots were removed from this directory.

## Open issues
- Cloud order persistence was tested only with a mocked client. No cloud orders were created during browser testing.
- Background polling belongs to the current page session. If the customer closes the page or starts a new order before slicing finishes, the saved order may remain pending until that session's jobs are checked again.
- In the "Use as left foot" test, the pre-existing right-slot scan (archy_scan-ishaan.stl) caused the engine to return 422 orientation_uncertain. The frontend action itself sent the requested sides.
- When analysis returns 409 or 422, the assessment screen still shows default or previously selected arch and size details below the error banner.
- A broken file cannot be uploaded through the UI; generic 422 was tested with a mock proxy.
