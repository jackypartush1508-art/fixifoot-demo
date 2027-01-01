# v21.2 — designer fixes, refresh persistence and upload conflicts (Jan 1, 2027)

Status: implemented locally on branch v21; final regression is incomplete because staging engine 8001 became unavailable. Not pushed. config.js unchanged. Service worker version 21.2; app version v21.2.

## Changes
- 616b90c, 30f9bbd: staff Left foot / Right foot buttons form an equal 50/50 row, Left on the left and Right on the right, with secondary styling and cyan when selected. 422 and 409 check_sides banners have primary Rescan actions for the affected slot(s), or a generic Rescan. While a rescan banner is visible, diagnosis Continue is a secondary text link. Removed the raw staff text above Confirm; only "Engine print check reasons (staff)" remains, with API parameter names cleaned from UI text.
- 9a1b395: opening order or diagnosis with no feet redirects to the scan screen. Diagnosis banners refresh when the screen opens and when staff mode changes.
- ec6644d: service worker and app version bumped.
- 2760116: engine analysis, score, recommendation and gate state persist across refresh; existing print jobs are verified again before unlocking the order.
- 762d41b, 9c1968d: an upload detected for an occupied slot does not overwrite it. An amber banner says "This scan looks like another right foot. Please check which foot you scanned." (or left), with primary "Rescan right foot" and secondary "Use as left foot". The secondary action places the scan in the other slot and sends /analyze-pair with the chosen sides and no overrides. If a foot is missing, Continue remains visible and disabled, with a #8CB4C4 hint below it.
- 5b1783c: the updated engine can return "slicing in progress" from verification. The app now polls verification every 1.5 seconds for up to 180 seconds and keeps the order locked until both feet are verified. If polling times out, the order remains locked.

## Test results — desktop 1440x900 and mobile 390x844
Engine testing used staging 8001 through local CORS proxies. The full final run with /workspace/fe211/run6.mjs and final3c.mjs could not finish. Earlier results are listed below and are not a substitute for that final run.

| Scenario | Desktop | Mobile | Evidence |
|---|---|---|---|
| Normal pair + refresh diagnosis + refresh order | Partial | Partial | Before the engine change (762d41b), both feet verified and Confirm was enabled. After the engine change, initial verification reported slicing in progress and locked the order; refresh restored score 52, Work & Stand and "Continue with Work & Stand", re-verified existing jobs and enabled Confirm on the order screen. Polling added in 5b1783c has not completed a successful end-to-end run. |
| ishaan 422: Rescan left foot | Pass on earlier build; final blocked | Pass on earlier build; final blocked | At 762d41b, only the left slot was cleared and highlighted, Continue was demoted, and the order stayed locked. The earlier test then supplied an unsuitable right foot, so its reanalysis returned 422; the test script has since been corrected. |
| ishaan 422: staff Use anyway | Pass on 762d41b; final blocked | Pass on 762d41b; final blocked | Use anyway was visible only to staff. Override analysis returned 200, but print verification failed and Confirm stayed locked. |
| Occupied-slot conflict | Partial pass | Partial pass | Local test on 9c1968d: amber banner, existing right scan preserved, no analysis request until a choice; primary Rescan right foot cleared the right slot. The engine response after secondary "Use as left foot" was not completed. |
| Missing foot: locked Continue | Pass (local) | Pass (local) | Continue visible and disabled with no feet and with only the right foot. Hint "Add your left foot scan to continue", color rgb(140, 180, 196). |
| Same-side 409 check_sides | Pass on earlier build; final blocked | Pass on earlier build; final blocked | At 762d41b, 409 check_sides; Rescan cleared both feet. Order and diagnosis navigation then redirected to the scan screen without errors. |
| Generic 422 (mock proxy) | Partial | Partial | At 762d41b, generic 422 showed Rescan, cleared scans and kept the order locked. The old test harness duplicated the left file in this scenario; the harness is now fixed. |
| pranav-flat-left staff choice | Blocked | Blocked | At 762d41b the staff buttons measured 650/650 px on desktop and 162/162 px on mobile, 44 px high; selecting Left turned it cyan. That run was invalid for verification because the old test harness put pranav in both slots, and the engine then returned 502. No successful staff-choice unlock was recorded in v21.2. |

## Screenshots
Directory: /workspace/fixifoot-v18-assets/v21-shots/
- Current UI: final3-desktop-conflict-scan.png, final3-mobile-conflict-scan.png, final3-desktop-missing-foot-scan.png, final3-mobile-missing-foot-scan.png.
- Earlier v21.2 builds: final3-desktop-normal-refreshed-diagnosis.png, final3-mobile-normal-refreshed-diagnosis.png, final3-mobile-normal-refreshed-order.png, final3-desktop-ishaan-analysis.png, final3-mobile-ishaan-order.png, final3-mobile-ishaan-staff-analysis.png, final3-mobile-ishaan-anyway-staff-order.png, final3-mobile-sameside-analysis.png, final3-mobile-sameside-after-rescan-scan.png.
- Retained screenshots were reviewed: Left is on the left, English only, no horizontal scrolling, and no mid-word breaks in interface text. Misleading screenshots were removed from this directory.

## Open issues
- 8001 was healthy at the start of the final retest, then returned 502 and went down twice. Retries after 30 seconds and later checks could not reach it after the second outage. The frontend on 4180 and other local services also stopped at that time; these services were not changed by this work.
- A separate temporary engine on another port returned 401 to the frontend, so it was stopped and not used for results.
- The old browser test harness used random debugging ports and at times attached to another browser. final3c.mjs now uses an isolated Chrome profile and a system-assigned port for each run.
- Rerun all scenarios on 8001 once the engine and frontend are available, and capture the remaining final3 screenshots, especially pranav-flat-left staff choices.
