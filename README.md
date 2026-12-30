# CREIGNIFICENT Command Deck — Samsung Tizen TV app

A full-screen start-up dashboard for the Samsung UN50TU690T (2023, Tizen), built from the approved mockup. It mixes entertainment and business: app tiles for streaming services, HDMI tiles for the PlayStation and Mac Mini / Elgato, a USB Music player, and business cards that show live data where a public source exists (v1.0.4).

Status: built and tested on the box in headless Chrome at 1920x1080 with a mock Tizen shim. **Not yet installed or tested on the TV.** Nothing was pushed, deployed, or installed anywhere.

## Quick install with TizenBrew

1. On the TV, open **TizenBrew**.
2. Open the module manager, choose **Add module**, and enter `gh/CreigT/creignificent-command-deck`.
3. Open **CREIGNIFICENT Command Deck** from the TizenBrew home screen.

### App tiles under TizenBrew (v1.0.3)

A page opened as a TizenBrew module does not get the Tizen APIs, and it cannot read the TV's own app API on port 8001 because that API sends no CORS headers. Version 1.0.3 adds `service/service.js`, which TizenBrew starts because `package.json` names it in `serviceFile`. The service runs inside TizenBrew's Node.js service, which does have the Tizen APIs.

When an entertainment tile is pressed and `tizen.application` is missing, the page asks the service at `http://127.0.0.1:18103`. The service tries `POST http://127.0.0.1:8001/api/v2/applications/<id>` for each ID of that tile and checks whether the app reports running. If that does not open it, the service calls `tizen.application.launch` with the installed ID, looked up by ID or by app name. If the service cannot open the app, the page falls back to the earlier methods (remote-control WebSocket and REST on port 8001). The toast keeps a status line, for example `Opening YouTube (tizen:no svc:ok via:tv-api tv:200/running)`.

The service listens on 127.0.0.1 only, answers only pages served by TizenBrew (`http://127.0.0.1:8081` or `http://localhost:8081`), requires the header `X-Command-Deck: 1`, and opens only the seven apps on the deck. It sends no remote keys and does not touch inputs, HDMI, or settings.

The Tizen Studio steps further down are the backup route if a TizenBrew module can't launch apps or read USB storage on this TV.

## Live data and Back to the deck (v1.0.4)

### Back after opening an app

When an app opened from the deck is **closed**, the helper service brings TizenBrew back to the front and asks it to show the Command Deck. The service checks every 1.5 seconds whether the app the deck opened is still running (`tizen.application.getAppsContext`). It acts only after that app was seen running and is then no longer running. It then waits 1.5 seconds and checks again.

It does nothing while the app is still running but hidden, for example after the Home button or after switching to an HDMI input. It also does nothing if another deck app is on screen when the app closes. It never sends remote keys, never closes apps, and never touches inputs or HDMI. The watch ends after 6 hours.

To bring TizenBrew back it calls `tizen.application.launchAppControl` for `xvvl3S1bvH.TizenBrewStandalone` with TizenBrew's documented `module` launch data (`{"moduleName":"CreigT/creignificent-command-deck","moduleType":"gh"}`). If that is refused, it calls `tizen.application.launch` for TizenBrew.

Sources: TizenBrew module docs and source ([docs/MODULES.md](https://github.com/reisxd/TizenBrew/blob/main/docs/MODULES.md), `tizenbrew-ui/src/components/WebSocketClient.js`, which reads the `module` app-control data, and `tizenbrew-ui/src/pages/Settings.jsx` for Autolaunch). The return approach follows the `dock-launcher-tizen` 0.1.6 TizenBrew module, which brings TizenBrew back when an app opened from it closes. `tv-launcher` 1.5.0 uses the same app-control call to open TizenBrew straight into its module. Whether Back out of YouTube on this TV closes YouTube or only hides it is not yet confirmed on the TV.

If Back still lands on Samsung's home screen, the deck is one step away: press **Home**, open **TizenBrew**, and open **CREIGNIFICENT Command Deck**. Optional: in TizenBrew open **Settings > Autolaunch Settings** and choose **CREIGNIFICENT Command Deck**, so opening TizenBrew opens the deck directly. TizenBrew's Autolaunch has open bug reports on some TVs ([issue #151](https://github.com/reisxd/TizenBrew/issues/151)), so it may not work on every set.

### Live data

The page asks the helper service for `GET /live` on `127.0.0.1:18103`, with the same origin and header checks as `/launch`. The service fetches three fixed public addresses that need no key, and caches each for 15 minutes. The page refreshes every 15 minutes. The page's CSP is unchanged and still allows connections only to the local helper and the TV's local app API.

| Card | Source | Shown |
|---|---|---|
| Fontana, CA weather | [Open-Meteo](https://open-meteo.com/en/docs) forecast API, 34.0922, -117.4350, Fahrenheit | Current temperature, conditions, today's high and low, "Updated h:mm" |
| Terrence AI Hub | YouTube channel RSS `https://www.youtube.com/feeds/videos.xml?channel_id=UCfZ8AKwvIpagOsqRB-TjcFQ` | Latest upload title and publish date. OK lists the latest uploads |
| Today | The TV clock (Pacific time) | Weekday and date. Calendar and tasks: Not connected |
| @CryptoMentionss | None | NOT CONNECTED. X needs a signed-in API for posts |
| Creignificent pulse | None | NOT CONNECTED. Leads, quotes and builds are private |
| Ticker | The sources above plus [CISA advisories RSS](https://www.cisa.gov/cybersecurity-advisories/all.xml) | Current weather, latest Terrence AI Hub uploads, latest CISA advisories |

The channel ID was checked on December 29, 2026: `youtube.com/@TerrenceAiHub` links to `youtube.com/channel/UCfZ8AKwvIpagOsqRB-TjcFQ`, and that feed lists the channel's uploads. The channel's public YouTube name is "Terrence Ai".

Honest failure: if a refresh fails, the last good reading stays on screen marked "Offline · last update h:mm". If there has been no good reading, the weather shows "Weather unavailable" with no degrees, and the Terrence AI Hub card shows "YouTube feed unavailable". The SAMPLE labels are removed. LIVE marks real data, and NOT CONNECTED marks a card with no source.

Outside TizenBrew, for example in a desktop browser preview, the helper service is not running, so live data shows as unavailable.

## Business Operations, page 3 (v1.4.0)

- Page 3, **Business Operations**, shows the six income lanes from the ROI Lane Roadmaps in revenue-first rank order: 1 Repeat Clients, 2 Contracts, 3 Fiverr & Etsy, 4 Data Products, 5 Apps, 6 Terrence AI Hub. Each lane shows its rank, a short goal line, its next 3 steps and the laptop tools that produce material for it. The lane text is baked into `app/data/business-operations.json`, and the page shows "Roadmap as of Dec 29, 2026".
- The Contracts lane shows live counts from the Contract Board data: janitorial bids, AI and cybersecurity bids combined with student opportunities, and items due within 7 days. If that data is missing or offline, the lane says so instead of showing numbers. The other sales and client metrics read from the Google Sheet described above (v1.5.0) and say **NOT CONNECTED** until it is set up. YouTube subscribers say **NOT CONNECTED**. The settings button is in the top right of the lane detail panel; press **Right** from any lane, then **OK**.
- Open page 3 with the **Business Operations** footer button (Down, Left, OK) or the **Yellow** color key. Up and Down move between lanes, OK expands or collapses the selected lane.
- Page 2 and page 3 each show a page switch bar at the top right with **Home**, **Contract Board** and **Business Operations**. The current page is highlighted. On page 3, Up from lane 1 moves to the bar. On page 2, Left from the janitorial list moves to the bar. Left and Right move along the bar, OK opens the chosen page, Down returns to the page.
- Color keys: **Green** or **Red** = Home, **Blue** = Contract Board (on page 2, Blue still returns to the deck), **Yellow** = Business Operations. Back on page 2 or page 3 always returns to the deck and never exits the app. Back from page 3 puts focus on the Business Operations button.
- The Content Security Policy now allows the page to read its own `data/business-operations.json` (`connect-src 'self'`).

## Business numbers from Google Sheets (v1.5.0)

1. Keep a Google Sheet with a tab named **Numbers** and the columns **Metric**, **Value**, **As of (date)** and **Notes** in row 1. Enter numbers in **Value** and dates in **As of (date)**. Keep the metric names unchanged.
2. The metrics are: Monthly revenue, Monthly expenses, Open quotes, Repeat clients, Fiverr sales (this month), Etsy sales (this month), Data product sales (this month), App sales (this month), Qualified leads (this month), Proposal conversion rate and Active builds.
3. To let the TV read the sheet, set its Google Sheets sharing to **Anyone with the link** and **Viewer**. Anyone who has that link can then read the whole spreadsheet, so do not put anything else private in it. The sheet can stay private; in that case the TV shows **SHEET NOT SHARED**.
4. On the TV, press **Yellow** to open **Business Operations**, press **Right** to highlight **Business numbers sheet**, then press **OK**.
5. Enter the Sheet ID, which is the part of the sheet address between `/d/` and `/edit`, using the on-screen keyboard. You can also paste the ID or the full Google Sheets link. Choose **Save**.

The Sheet ID is saved only in the TV's local storage. It is not in this repository. The helper service reads the **Numbers** tab as CSV and caches it for 15 minutes. To read it sooner, open **Business numbers sheet** and choose **Refresh now**. **Disconnect** removes the saved ID. If an older helper service is still running after an update, restart TizenBrew.

- Page 3 shows Open quotes and Monthly revenue under Repeat Clients, the two sales figures under Fiverr & Etsy, Data product sales under Data Products, and App sales under Apps.
- The home **Creignificent pulse** card shows Qualified leads, Open quotes, Active builds and Monthly revenue. Press **OK** on that card to see all eleven metrics.
- Each entered value shows its date when one is present. A blank value shows **NOT ENTERED**. Zero is shown as zero.
- **NOT CONNECTED** means no Sheet ID is saved. **UNAVAILABLE** means the sheet could not be read for another reason, such as a network failure or missing columns. Failed reads are retried after about a minute.
- The Contracts lane keeps its live Contract Board counts. YouTube subscriber and X data are not connected by this sheet.
- The page still connects only to the local helper service. The helper service makes the request to Google Sheets, so the Content Security Policy is unchanged.

## Contract Board: restored lists with distances and student opportunities (v1.4.2)

- **Janitorial** and **AI and cybersecurity** use the v1.3.0 selection, sources, sorting and limits again: federal SAM.gov bids, California state bids from Cal eProcure, and Inland Empire local bids. Contract bids are not filtered by distance. The federal limits remain 25 janitorial bids and 15 AI and cybersecurity bids, before state and local bids are added.
- **AI and cybersecurity** starts with Cyber Student Opportunities, followed by the AI and cybersecurity bids in their v1.3.0 order. Student opportunities still come only from within 100 miles of Fontana, CA 92335, or are explicitly remote or online. Their rows show the type (Internship, Entry-level, Training, Scholarship or Competition) and open the official page with a QR code. Non-government programs such as the National Cyber League have no Federal, State or Local badge.
- Every row in both lists and the detail panel shows the approximate straight-line distance from **Fontana, CA 92335**. Distances are not driving distances. Rows within 100 miles have a green tag; other distances are neutral. Work that the listing explicitly describes as remote shows **Remote**. Listings that explicitly say statewide show **Statewide**. If there is no usable location, the tag says **— mi**.
- Federal distances use only the SAM.gov place of performance: ZIP code, then city and state. The contracting office is not used. State and local distances use the place named by the notice or, for a local notice, its issuing local area. When a state notice names several different places, no single distance is shown.
- Student sources: CalCareers, GovernmentJobs (San Bernardino County, Riverside County, Los Angeles County, Fontana and Riverside), CyberCorps Scholarship for Service, CISA/NICCS, National Cyber League and USAJOBS. USAJOBS is unavailable unless the GitHub Actions secrets USAJOBS_API_KEY and USAJOBS_EMAIL are set. Student source statuses appear under the second list's heading; the footer keeps the bid source statuses.
- The **Business Operations** Contracts lane shows Janitorial bids, AI / cyber + student (combined) and Due within 7 days.
- The **Contract Board data** workflow refreshes both lists every day at 11:40 UTC (3:40 AM Pacific standard time, 4:40 AM Pacific daylight time). After merging, run it manually to publish the restored data immediately, then close and reopen the deck on the TV.

Distance data: [U.S. Census Bureau 2026 Gazetteer Files](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html) and the [2020 ZCTA-to-county relationship file](https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_county20_natl.txt), stored in the repository.

## Contract Board: state and local bids (v1.3.0)

- The Contract Board now lists **California state bids** from Cal eProcure (the California State Contracts Register) and **Inland Empire local bids** from San Bernardino County ePro and the City of Rialto and City of Colton bid postings, next to the federal SAM.gov bids.
- Each row and the detail panel show a level badge: **Federal**, **State** or **Local**. The QR code opens that bid's own page on its source site.
- The footer shows a source status line, for example SAM.gov: ok, Cal eProcure: ok, SB County: unavailable (separated by dots). Each source is read separately; if one cannot be read, the others are still published and that source says unavailable.
- Sorting stays region tier first (SoCal, then the rest of California, then elsewhere), then Local, State, Federal, then deadline, so local and state Southern California bids come first.
- Sources are public pages that need no login. Fontana, Ontario, the City of Riverside and Rancho Cucamonga use PlanetBids, whose data service refuses direct access, and Riverside County's purchasing site answers with a Cloudflare check, so those are not used. BidNet Direct is an aggregator that repeats the official sources and is not used.
- scripts/state_local_bids.py runs after scripts/contract_board_filter.py in the daily workflow. Each item gets a level (federal, state or local) and a source, and the file gets a sources list with each source's status.
- After updating to v1.3.0, run the **Contract Board data** workflow manually to publish the state and local bids immediately; otherwise it happens at the next daily run.

## Contract Board, page 2 (v1.1.0)

The Command Deck has a second page, **Contract Board**. The home page stays the default and is unchanged except for one new button in the footer, **BLUE Contract Board**.

### Switching pages
- From the home page, press **Down** until the **Contract Board** button in the footer is highlighted, then press **OK**.
- Or press the **Blue** color key, if the remote has one. TizenBrew registers it because `package.json` lists `ColorF3Blue`.
- On the Contract Board, press **Back** or the **Blue** key to return to the home page. **Up / Down** chooses an opportunity, and **Left / Right** switches between the janitorial list and the AI and cybersecurity list.

### What it shows
- **Janitorial** (up to 25): open notices for janitorial or custodial work (NAICS 561720, PSC S201, or NAICS 561790 / 561210 / 561730 with a cleaning word in the title). Southern California comes first (Los Angeles, Orange, Riverside, San Bernardino, San Diego, Ventura, Imperial, Kern or Santa Barbara county), then the rest of California, then US notices with small-business-type set-asides (small business, 8(a), WOSB, SDVOSB, HUBZone). Each tier is sorted by deadline. The set-aside is shown as SAM.gov lists it and does not mean CREIGNIFICENT LLC qualifies for it.
- **AI and cybersecurity** (up to 15): open nationwide notices in NAICS 541511, 541512, 541513, 541519, 541690, 541715 and 518210, or with an IT product service code, whose titles match cyber, security, AI, machine learning, data, network, SOC, zero trust or cloud keywords. Pure training notices and certain medical equipment, hardware, subscription and non-IT security notices are left out unless AI is central. Sorted by deadline.
- Only active notices that are not award notices or justifications, and whose response deadline is still in the future, are listed. Repeat postings of the same opportunity (the same solicitation number, or the same title, agency and deadline) are merged, keeping the most actionable and then the newest posting.
- v1.2.0 places the two lists side by side with compact rows, showing eight or more opportunities in each at 1920 by 1080. Use **Up / Down** to scroll. Each heading shows the number listed out of the matching total. If one list is empty, its pane shrinks and the other list expands. Each row shows the title, a location badge (SoCal, California, state abbreviation, or US/Intl when no single state is known), the set-aside and the deadline. The panel on the right shows the full set-aside, agency, place, notice type, exact Pacific deadline and a QR code that opens its SAM.gov page. The QR code is drawn on the TV by the MIT-licensed qrcode-generator library.
- The status line shows `Updated <date time> from SAM.gov`. If the helper cannot refresh, it adds `offline, showing last download`. If the file is more than 2 days old, it adds `older than 2 days`. If no data is available, the page says `Contract data not published yet` or `Contract data unavailable`.

### Where the data comes from
SAM.gov publishes a daily Contract Opportunities CSV extract with no key (about 218 MB). The TV does not download it. Instead:

1. The workflow `.github/workflows/contract-board-data.yml` runs once a day (and can be started by hand). It downloads the CSV, runs `scripts/contract_board_filter.py`, and writes the small `contracts.json` to the `data` branch. It never commits to `main`.
2. The helper service reads `https://raw.githubusercontent.com/CreigT/creignificent-command-deck/data/contracts.json` at most every 3 hours and keeps the last good copy. The page asks the service for `GET /contracts` on `127.0.0.1:18103`, with the same origin and header checks as the other routes. The page's CSP is unchanged.

To run the filter on a computer: `python3 scripts/contract_board_filter.py --download --out contracts.json` (Python 3.7 or newer, no extra packages).

The workflow starts its daily schedule only after it is on `main`, and it can publish only if workflow permissions allow writing: **Settings > Actions > General > Workflow permissions > Read and write permissions**. Until `contracts.json` exists on the `data` branch, the Contract Board says `Contract data not published yet`.

After updating from v1.1.1 to v1.2.0, run the **Contract Board data** workflow manually to publish the wider lists immediately; otherwise it happens at the next daily run.

## USB Music through the helper service (v1.1.1)

Inside TizenBrew the module page has no `tizen.filesystem`, so USB Music could not see a USB drive and kept asking to plug one in. In v1.1.1, when `tizen.filesystem` is missing, the page asks the helper service (`GET /usb/tracks` on `127.0.0.1:18103`, with the same origin and header checks as the other routes).

The service looks for mounted USB drives in three ways: the kernel mount table (`/proc/mounts`, drives mounted as `/opt/media/USBDriveA1` and similar), folders named `USBDrive...` under `/opt/media` or `/opt/storage/usb` (only if the mount table cannot be read), and `tizen.filesystem.listStorages` if the service has it. It lists `.mp3`, `.m4a`, `.aac`, `.wav`, `.flac` and `.ogg` files up to 6 folder levels deep and 500 tracks, skips hidden files and symbolic links, and never writes to or deletes anything on the drive.

The page plays a track from `GET /usb/stream?id=...&t=...`. The id is a number from the last list, kept on the server, so the page never sends a file path. Before sending, the service checks that the real file is still inside a USB drive found by that scan. The `<audio>` element cannot send custom headers, so the stream requires the random token that the list response gave the page. The stream supports HTTP Range requests, which the player uses for seeking. The page's `media-src` now also allows `http://127.0.0.1:18103`.

USB Music says `No USB drive found`, `USB found but no music files`, or `Service unavailable`, depending on what it finds. When the page does have `tizen.filesystem` (the installed .wgt or the desktop mock), it works as before.

Whether TizenBrew's service is allowed to read `/opt/media` on the TV is not yet confirmed.

Contract Board fixes in v1.1.1: if the helper stops answering after a good load, the last list stays on screen with `offline, showing last download` instead of being cleared. When repeat postings of one opportunity are merged, the deadline now comes from the newest posting, so a newer posting that shortened the deadline is not hidden by an older posting with a later deadline.

## Files

| Path | What it is |
|---|---|
| `app/` | The Tizen web app, ready to import into Tizen Studio |
| `scripts/contract_board_filter.py` | Filters the SAM.gov daily CSV into `contracts.json` for the Contract Board |
| `scripts/state_local_bids.py` | Adds California state and Inland Empire local bids to `contracts.json` (v1.3.0) |
| `scripts/contract_distance.py` | Adds display-only distances from 92335 to contract bids (v1.4.2) |
| `scripts/geo_national.json.gz` | Nationwide U.S. Census Bureau data for bid distances |
| `scripts/contract_radius.py` | Distance calculation, remote detection and the student opportunity location rule |
| `scripts/geo_centroids.json` | Census Bureau data used for California and student opportunities |
| `scripts/student_opportunities.py` | Adds Cyber Student Opportunities to the AI and cybersecurity list |
| `.github/workflows/contract-board-data.yml` | Daily workflow that publishes `contracts.json` to the `data` branch |
| `app/config.xml` | Tizen manifest: package `Crgnfcnt01`, app id `Crgnfcnt01.CommandDeck`, TV profile, 3 public privileges, CSP |
| `app/index.html` | Page structure (look kept from the approved mockup) |
| `app/css/style.css` | Mockup styles plus app additions (toast, USB player, dialogs) |
| `app/css/fonts.css`, `app/fonts/*.woff` | Bundled fonts (Plus Jakarta Sans, Space Grotesk, Inter, Anton; SIL Open Font License), so no remote font loads |
| `app/js/apps.js` | The one app-ID map used for launching TV apps |
| `service/service.js` | Helper service that TizenBrew starts; opens TV apps for the deck when it runs as a TizenBrew module |
| `app/js/app.js` | Navigation, launching, HDMI dialogs, USB music, Back handling, clock |
| `app/js/numbers.js` | Business numbers from Google Sheets and the TV setting for its Sheet ID (v1.5.0) |
| `app/js/tizen-mock.js` | Test shim. It does nothing when the real `window.tizen` exists (on the TV) |
| `app/icon.png` | App icon |
| `CreignificentCommandDeck-unsigned.wgt` | Unsigned zip-format .wgt (config.xml at the root). **Not signed.** |
| `app-screenshot.png` | Fresh 1920x1080 screenshot of the built app |
| `test/verify.py`, `test/verify-results.txt` | Headless test script and its results |
| `test/usb-player.png`, `test/usb-empty.png`, `test/launch-fail-toast.png`, `test/exit-dialog.png`, `test/nav-end.png` | Test screenshots |
| `index.html`, `mockup.png` | The approved mockup (unchanged) |
| `tools/web-cli.bin` | Downloaded Tizen Studio 6.1 web CLI installer (installed to `~/tizen-studio`) |

## What it does

- Keeps the approved look: dark #0a0e14 background, green #00e5a0 accents, animated aurora, live Pacific-time clock, focus-expanding tiles. Starts with Disney+ focused, as in the mockup.
- Fix from the mockup: "Spectrum TV" is now smaller (29px, 44px when focused) and has 19px of space on each side of the tile.
- Remote control: arrows move between tiles, OK opens the focused tile.
- Entertainment tiles (Netflix, YouTube, Spectrum TV, HBO Max, Disney+, Paramount+, Spotify) call `tizen.application.launch` with each candidate ID in `js/apps.js` in turn. If none opens, a toast says: "<App> could not be opened. Make sure it is installed from the Samsung App Store, or open it from the TV Home screen." The app does not crash.
- PlayStation and Mac Mini / Elgato tiles show: "Press SOURCE on your remote, then choose HDMI". The app never calls any source, HDMI, or picture API.
- USB Music uses `tizen.filesystem` when the page has it, otherwise the helper service (v1.1.1), to look only at mounted removable storages (`removable_*`), scans up to 4 folder levels, and lists .mp3, .m4a, .aac, .wav and .flac files. The player shows the track title, play/pause, previous, next, a progress bar and the track list, all usable with the arrows and OK, plus the remote's media keys. With no USB drive it shows "Plug in your USB drive". With a drive that has no music it says so.
- Settings tile shows a note to use the remote's Settings button. It changes nothing.
- Since v1.0.4 the weather and the bottom cards show live data where a public, keyless source exists. Cards that need a private login say NOT CONNECTED. See "Live data and Back to the deck (v1.0.4)" below. No secrets, no API keys.
- Back: closes the USB player or a dialog; dismisses a toast if one is showing; otherwise moves focus to Netflix; on Netflix it asks "Exit Command Deck?" (Stay / Exit).
- Footer: "Sponsored by CREIGNIFICENT LLC". No phone number. The only names shown are MASTER and the channel name Terrence AI Hub.

## App ID sources

IDs come from public community lists and a Samsung app catalog listing. **None has been tested on this TV.** Each tile tries its IDs in order, so a wrong ID just falls through to the next one and then to the toast.

| Tile | IDs tried (in order) | Sources | Status |
|---|---|---|---|
| Netflix | 3201907018807, 11101200001, org.tizen.netflix-app | [samsung-tv-ws-api APPLICATIONS.md](https://github.com/xchwarze/samsung-tv-ws-api/blob/master/APPLICATIONS.md), [Homebridge Samsung Tizen app list](https://tavicu.github.io/homebridge-samsung-tizen/extra/applications.html), [Samsung-TV-Regional-Apps US.csv](https://github.com/SamadiPour/Samsung-TV-Regional-Apps) (lists 3201907018807 as Netflix), [Hubitat SamsungTVRemote library](https://github.com/DaveGut/HubitatActive) (org.tizen.netflix-app) | Listed by sources; UNVERIFIED on this TV |
| YouTube | 111299001912, 9Ur5IzDKqV.TizenYouTube | samsung-tv-ws-api, Homebridge list, US.csv, Hubitat library | Listed by sources; UNVERIFIED on this TV |
| Spectrum TV | 111299001510, sNUyBbfvHf.SpectrumTV | US.csv (111299001510, "Spectrum TV", publisher Spectrum), Hubitat library and its SmartThings status sample (sNUyBbfvHf.SpectrumTV) | Listed by sources; UNVERIFIED on this TV |
| HBO Max | 3202301029760, 3201601007230 | US.csv lists 3202301029760 as "Max"; Homebridge and samsung-tv-ws-api list "Max" 3202301029760 and "HBO Max" 3201601007230 | Listed by sources; UNVERIFIED on this TV. The installed app may be named Max |
| Disney+ | 3201901017640, MCmYXNxgcu.DisneyPlus, 3202009021709, 3202204027038 | US.csv, Homebridge list, samsung-tv-ws-api, Hubitat library | Listed by sources; UNVERIFIED on this TV |
| Paramount+ | 3201710014981, 3202110025305 | US.csv, Homebridge list, samsung-tv-ws-api | Listed by sources; UNVERIFIED on this TV |
| Spotify | 3201606009684, rJeHak5zRg.Spotify | US.csv, Homebridge list, samsung-tv-ws-api, Hubitat library | Listed by sources; UNVERIFIED on this TV |

One catalog found during research ([cleanyourtv-samsung TIZEN_APP_IDS.md](https://github.com/smartjaganrao/cleanyourtv-samsung/blob/main/docs/TIZEN_APP_IDS.md)) lists Disney+ as 3201907018807, which other sources identify as Netflix, so it was not used.

If a tile shows the "could not be opened" toast while the app is installed, the ID on this TV is different. The fix is to read the installed app IDs from the TV (for example with `sdb` shell `0 applist` in Tizen Studio, or from a Homebridge/SmartThings app list) and put the right ID first in `app/js/apps.js`.

## HDMI switching research

- Samsung documents `tizen.tvwindow.setSource()` with privilege `http://tizen.org/privilege/tv.window`, privilege level **public** ([TVWindow API](https://developer.samsung.com/smarttv/develop/api-references/tizen-web-device-api-references/tvwindow-api.html), [Configuring Web Applications](https://developer.samsung.com/smarttv/develop/guides/fundamentals/configuring-tv-applications.html)).
- Samsung's [Managing PiP Windows](https://developer.samsung.com/smarttv/develop/guides/pip-picture-in-picture/managing-pip-windows.html) guide describes it as changing the source of a picture-in-picture window inside the app, not as switching the TV's full-screen input.
- Whether a sideloaded third-party app on a 2023 TU690T can switch the full-screen HDMI input is **UNVERIFIED**. I found no source confirming it.
- Decision: the app does not request `tv.window` and never calls `setSource`. The HDMI tiles show the SOURCE instruction instead. This also keeps the live Mac Mini / Elgato streaming setup untouched.

## Honest limits

- Not tested on the TV or the Tizen emulator. Only headless Chrome with the mock shim.
- App launching, USB reading and media keys depend on the TV honoring the documented APIs and privileges.
- FLAC playback depends on the TV's audio support. If a file cannot play, a toast says so.
- The .wgt is **unsigned**. Samsung TVs install apps signed with the owner's Samsung certificate (author and distributor, with the TV's DUID added). Tizen Studio's default certificate is for emulator testing only.
- Samsung consumer TVs generally do not let a sideloaded third-party app start automatically when the TV turns on. See the last install step.
- Sideloaded apps can be removed by the TV after a firmware update or when Developer Mode is turned off. Keep the app folder as a backup.
- Developer Mode on Samsung TVs can switch itself off after a period; if installs stop working, check it again.

## SECURE

- Privileges requested (all public, least privilege): `application.launch` (open TV apps), `filesystem.read` (read the USB drive; no write privilege), `tv.inputdevice` (register media keys). No `tv.window`, no network privilege.
- CSP in `config.xml` and as a meta tag in `index.html`: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; media-src 'self' file: data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`. `file:` is needed to play USB audio; `data:` is used only by the mock shim's sample audio.
- `<tizen:allow-navigation href="none"/>`.
- No `eval`, no `new Function`, no remote scripts, no remote fonts. The headless test recorded no external network requests.
- `innerHTML` is used only with fixed, built-in icon and card templates. USB file names and all dynamic text are written with `textContent`. Inline style attributes were removed so the strict CSP holds.
- The mock shim exits immediately if `window.tizen` exists, so it cannot replace the real TV APIs.
- No secrets, keys, or tokens in any file.

## VERIFY

Headless Chrome 1920x1080, served over local HTTP, mock shim active. Result: **39 of 39 checks passed** (`test/verify-results.txt`).

- Mock shim active because the real `window.tizen` is missing; starts on Disney+.
- Arrow navigation reaches all 15 tiles.
- "Spectrum TV" label has 19px clearance on both sides.
- Launch failure: toast shown for all 7 entertainment tiles; all 3 Netflix candidate IDs tried in order. Launch success path shows no failure toast.
- PlayStation and Mac Mini / Elgato show the SOURCE instruction.
- USB with no drive: "Plug in your USB drive".
- USB with mock drive: 4 audio tracks found, including a subfolder; .jpg and .txt skipped. Play, pause, next, previous, and picking a track from the list all work.
- Back closes the USB panel, returns focus to Netflix, opens the exit dialog, cancels it, and Exit calls the app exit. Media keys registered.
- No page errors, no 404s, no external requests.
- `app-screenshot.png` reviewed: matches the approved mockup.

Not verified: anything on the real TV.

## DOCUMENT

Changes from the mockup: split into HTML/CSS/JS files; bundled fonts; Spectrum TV label fix; real tile actions; toast; USB player overlay; exit dialog; strict CSP; Tizen manifest and icon.

## Install guide (Windows laptop)

Do this only when you decide to install. Installing needs your Samsung certificate, which only you can create.

### 1. Find your laptop's IP address
1. On the laptop, click Start, type `cmd`, and press Enter.
2. Type `ipconfig` and press Enter.
3. Write down the **IPv4 Address** of your Wi-Fi or Ethernet adapter (for example 192.168.x.x). The laptop and TV must be on the same home network.

### 2. Turn on Developer Mode on the TV
1. On the TV remote, press the **Home** button and open **Apps**.
2. On the Apps screen, type **1 2 3 4 5** on the remote's number keys. If your remote has no number keys, open the on-screen number pad first. A **Developer Mode** window opens.
3. Switch **Developer mode** to **On**.
4. Select **Host PC IP**, enter the laptop's IPv4 address, and select **OK**.
5. Turn the TV off with the remote, wait a few seconds, and turn it back on. (If it does not restart by itself, unplug it for 30 seconds.)
6. Open **Apps** again and check that **Develop Mode** shows at the top.

### 3. Install Tizen Studio with the TV extensions
1. On the laptop, download **Tizen Studio 6.1** (web IDE, Windows 64-bit) from the Tizen Studio download page linked at https://developer.tizen.org/development/tizen-studio/download (or https://samsungtizenos.com/tools-download/).
2. Run the installer and accept the license. Keep the default folder.
3. When it finishes, open **Package Manager**.
4. On the **Main SDK** tab, make sure a Tizen version is installed.
5. Open the **Extension SDK** tab and install **TV Extensions-…**, **Samsung Certificate Extension**, and **TV Extensions Tools**.
6. Close Package Manager.

### 4. Create the Samsung certificate
1. Open **Tizen Studio** and go to **Tools > Certificate Manager**.
2. Click **+**, choose **Samsung**, then **Next**.
3. Choose **Create a new certificate profile**, name it (for example `CommandDeck`), and click **Next**.
4. Author certificate: choose **Create a new author certificate**, enter your name and a password, and click **Next**. Keep this password; you will need it to sign.
5. Distributor certificate: choose **Create a new distributor certificate**.
6. Sign in with your Samsung account when asked.
7. Privilege level: **Public**.
8. DUID: connect the TV first (step 5) or click the add button and enter the TV's DUID if shown; the TV must be reachable. Click **Next**, then **Finish**.
9. Allow it to set this profile as the active signing profile.

### 5. Connect to the TV with Device Manager
1. In Tizen Studio, open **Tools > Device Manager**.
2. Click **Remote Device Manager** (the icon at the top right of Device Manager).
3. Click **Scan**, or **+** and enter the TV's IP address (TV: Settings > General > Network > Network Status > IP Settings).
4. Set **Connection** to **ON**. If the TV asks to allow the connection, choose **Allow**.

### 6. Import, sign, and install the app
1. Copy the `app` folder to the laptop, for example `C:\Users\Terrance Creig\Documents\Creignificent Command Deck\app`.
2. In Tizen Studio: **File > Import > Tizen > Tizen Project**, choose **Select a project folder**, browse to that `app` folder, and click **Finish**.
3. Right-click the project and choose **Build Signed Package**.
4. Right-click the project and choose **Run As > Tizen Web Application**. The app installs and opens on the TV.
5. Alternative command line (in the Tizen Studio tools folder): `tizen install -n "CREIGNIFICENT Command Deck.wgt" -t <TV name from Device Manager>`.

Do not install `CreignificentCommandDeck-unsigned.wgt` directly; it is unsigned and the TV will reject it. Use it only as a packaged copy of the app folder.

### 7. Check it on the TV
1. Move with the arrows across all tiles.
2. Press OK on each streaming tile. If one shows "could not be opened", note which one.
3. Press OK on PlayStation and Mac Mini / Elgato: the SOURCE message should appear, and the input should not change.
4. Press OK on USB Music with the drive plugged in, and again with it unplugged.

### 8. Make it the first thing you open
- Samsung TVs generally do **not** let a sideloaded third-party app launch automatically at power-on. There is no supported setting for that on consumer models, so expect to open it yourself.
- To open it quickly: press **Home**, go to **Apps**, and find **CREIGNIFICENT Command Deck**. If your TV lets you reorder apps, move it to the front of the row.
- Check **Settings > General > Smart Features** (wording varies by model) for start-up options. On most models these only choose between the Home screen and the last source, not a third-party app.
