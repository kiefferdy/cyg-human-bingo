# Light Up Bingo

A mobile human bingo game for Christian Youth Gen at Makati Gospel Church on December 12, 2026. Players meet people, collect points and save **People who lit up my night**, a personalized PNG with their conversations and optional selfies.

Built with React, TypeScript, Vite, a Cloudflare Worker and D1. One deployment serves all three pages.

| Page | Who uses it |
| --- | --- |
| `/` | Students join with a nickname, complete squares and save their keepsake. |
| `/host` | The organizer signs in, edits prompts, manages registered players, opens the waiting room, sets prizes and controls scoring. |
| `/leaderboard` | The projector shows a join QR code, countdown, standings and final results. The QR uses the current site's public address. |

## Run a local rehearsal

Use Node 22.13 or newer and npm. From the project directory:

```sh
npm ci
cp .dev.vars.example .dev.vars
```

Set `HOST_SECRET` in `.dev.vars` to a long, private local password. Then run:

```sh
npm run db:local
npm run dev
```

Open the printed local URL. Add `/host` to it and sign in with the value you set. Open the player page in two different browser profiles to simulate two students. A QR code that points to localhost works only on the laptop. Use the deployed HTTPS address for the venue rehearsal.

## Edit the prompts

1. Open **Host desk** and choose a prompt. On a phone, tap its row to open the editor and use **Back to prompts** to return to your place. The starter card has 25 prompts. A round can use any mix of actions, partner clues and shared connections.
2. Choose **Add prompt** to append a square. Enter the title, instructions, detail to remember and an optional example. The keepsake example shows how the participant’s answer will look. **Clear fields** lets you reuse the square.
3. Drag a row by its handle to reorder it. For a long move or when using a keyboard, open the row’s actions, choose **Move to position…**, and enter the destination. To delete, choose **Remove from draft** and confirm the title. Choose **Undo removal** beside the draft status to restore that square. On phones it stays in the bottom bar. You can undo until you add, move or remove another prompt, or successfully save.
4. Choose **Preview player card** to try the current order, filters and squares, including unsaved edits. Tap a tile to see what the student will be asked. Close the preview to continue editing. On a larger screen, switch between **Phone** and **Wide**.
5. Choose **Save draft** to keep your work, even with an empty card or unfinished prompts. A validation link takes you to the field that needs attention. If the draft exceeds 96 KiB, shorten some text or remove prompts and save again.
6. To enable **Start round**, save at least one prompt and complete every prompt on the card. Starting freezes that edition. Edits during a round apply to future rounds. If two organizers edit at once, review the combined draft and choose which wording or order to keep where their changes conflict.

## Clear rehearsal players

Open **Host desk → Players** to see all registered nicknames, including players with zero points. Search for a nickname to find one person. The score column identifies the round it covers. You can switch back to **Prompts** to continue an unsaved edit.

When scoring is closed, choose **Remove player** beside a nickname or **Clear all players** at the bottom. Bulk clearing covers the entire roster, even with a search filter. Review the count and type `CLEAR` to confirm. If a registration changes during confirmation, review the refreshed roster and confirm again. During scoring you can still view the list.

Removal frees the nickname, ends the registration and erases its points from every round. This can change the winners still showing on the projector. The removed player can join again with a fresh score. Their saved photos and conversations remain under **View keepsakes on this phone** in the same browser. Starting another round retains registrations, so for a fresh event roster, clear the rehearsal players before students check in.

## Run the 20-minute game

- **First 2 minutes.** Open the waiting room to display the join QR, project `/leaderboard`, and select **Enter full screen**. Students using a saved link can check in even while the previous finalists are on screen. Their card opens automatically when the host starts. Demonstrate a match using “Swap favorite movies”, Bea and Ratatouille.
- **Next 15 minutes.** Set the scoring duration and number of prize spots (defaults are 15 minutes and three prizes), then start. Each player can earn one point per prompt. Ask players to meet a different person for each square. Both partners can record the conversation on their own cards. **Still to do** shows open squares and drafts and can be combined with a type filter. Enter a partner nickname and answer, optionally add a selfie, and tap **Claim 1 point**. If someone goes back first, the square shows **Ready to claim**. The score updates when the server confirms the point. The projector updates every five seconds.
- **Last 3 minutes.** The server closes scoring at the deadline. Use **Next** if the prize results span multiple pages. If a tie spans the final prize cutoff, draw among the players marked for the remaining spots. Ask everyone to open **My keepsake**, finish any conversations they started and save their image. The projector keeps showing the finalists until you open the next waiting room.

The host countdown follows the server clock. If the host desk loses its connection, it keeps your prompt edits and shows the last round update. Use **Retry** when the connection returns. Players should keep their tab open during an outage. A point must reach the server before the buzzer, and their conversation can still go into their keepsake.

Before the event, try a complete round in the fellowship hall with the projector, an iPhone using Safari and an Android phone using Chrome. From the back row, scan the QR and read the last finalist’s name, score and prize label. On each phone, earn a point, cancel and retake a selfie, refresh, and open the saved keepsake in Photos or Gallery. After rehearsal, open a **new waiting room** for the event.

## Production and future releases

The deployed player address is [human-bingo.mgc-cyg.workers.dev](https://human-bingo.mgc-cyg.workers.dev/). Organizers use the [host desk](https://human-bingo.mgc-cyg.workers.dev/host). Open the [live leaderboard](https://human-bingo.mgc-cyg.workers.dev/leaderboard) on the projector.

The **MGC CYG** Cloudflare account owns the production Worker named `human-bingo`. Its `DB` binding points to the `human-bingo` D1 database in Asia Pacific. Migration `0001_game.sql` is recorded in D1. The initial release was published through the dashboard with the static files bundled into the Worker. For future releases, Wrangler serves the same build through Cloudflare’s static assets service at the same address.

Pushes to `main` run the **Deploy production** GitHub Actions workflow. It installs the locked dependencies on Node 24, runs the tests, builds the app and deploys the Worker and its static assets. Set the GitHub Actions repository secret `CLOUDFLARE_API_TOKEN` to a deployment token for this Worker in the **MGC CYG** account. Only the Wrangler deploy step receives the token. The account and database IDs are in `wrangler.jsonc`.

If a release needs a D1 schema change, apply the migration separately before pushing code that depends on it. Use a migration compatible with the currently deployed version. From the repository root, run `npm ci`, sign in to **MGC CYG** with `npx wrangler login`, then run `npm run db:remote`. For a manual release, run `npm test`, `npm run deploy:check` and `npm run deploy` after signing in.

After a release, check the player, host and projector pages. Scan the projector QR code on an event phone using the venue Wi-Fi.

The host password is stored as the encrypted Worker secret `HOST_SECRET`. To rotate it, run `npx wrangler secret put HOST_SECRET` and enter the new value at the prompt. Use a separate value in `.dev.vars` for local rehearsals. Prompt edits take effect through **Save draft** and starting a new round.

For a separate Cloudflare account, create a D1 database using `npx wrangler d1 create human-bingo`, replace both the Cloudflare account ID and the database UUID in `wrangler.jsonc`, then follow the build, migration, deployment and secret steps above. Keep the site available after scoring closes so students can download their keepsakes.

Cloudflare documents the setup in its [React and Vite guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/react/) and [D1 migration guide](https://developers.cloudflare.com/d1/reference/migrations/).

## Data and scoring

D1 stores deck revisions, round snapshots, public nicknames, hashed session credentials and accepted prompt IDs. The server checks the round and deadline in the same database operation that awards a point. Repeated claims return the original result, including a retry after closing time.

Partner names, free-text answers and optional resized selfies stay on the player's device in IndexedDB. Point requests send the player, round and prompt IDs and the two required field lengths. This is a trust-based icebreaker. The server verifies the registration, timing and uniqueness of each claim. A point appears as confirmed when the server accepts it. If the connection drops, the phone retains the entry for retry. A conversation that reaches the server too late can still appear on the keepsake.

At cutoff, an unsubmitted conversation with both a partner nickname and an answer goes into the keepsake automatically and earns zero points. A name, an answer or a photo is enough to start a conversation. Players can return to **Finish your conversations** in the original round, fill in the missing details and choose **Save to keepsake**. Only finished entries appear in the PNG.

Use the same phone, browser and address to return to saved keepsakes. Download images before clearing browser data. The site header shows today’s date in Manila. Keepsake images show the date the round started in Manila, even if you download them later. Keepsakes with more than 25 finished conversations download as numbered PNG pages. Phones with limited memory may produce smaller pages. Where the phone supports image sharing, use its share sheet. Older rounds are accessible in the keepsake round selector.

## Verify the build

```sh
npm test
npm run deploy:check
npx playwright install chromium
npm run test:e2e
```

The browser rehearsal needs `HOST_SECRET` in the local `.dev.vars`. It runs a dedicated local server on port 4178 and migrates a temporary database, separate from the development and event databases. For an existing Chromium-based browser, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to its executable.

The tests cover draft validation, competing draft edits, frozen rounds, duplicate claims, deadlines, cutoff ties, independent phones, photo persistence and PNG generation. Deployment dry-run packages the actual Worker and browser assets without publishing them.

The [parol illustration](public/parol.webp) was created for this event using the built-in ImageGen tool and optimized as a transparent WebP.

<details>
<summary>Artwork prompt</summary>

Create one isolated high-end dimensional Filipino Christmas parol lantern game asset, front-three-quarter view. A single five-point star, delicately folded translucent dyed capiz-like tissue paper facets held by a very fine bamboo frame, warm golden center lit from within with burnt orange and marigold facets, tiny details of deep plum edging, two graceful amber and russet fringed paper tassels on the lower left and right star points. A short narrow hanging cord on top. Genuine transparent background, entirely cut out. Softly polished studio product art, tactile paper grain, excellent depth, soft self-lit edges, beautiful warm focal piece, no background shadow box. Center subject, no text, no logo, no human, no extra objects. Frame entire star and tassels with a little breathing room for mobile game hero. Designed to sit against rich midnight teal.

</details>
