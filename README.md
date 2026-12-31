# Crossboard

Chess and checkers you play online with friends. One player creates a game and sends the link, and the others join from any browser, with no accounts. There are four modes for either game, and three more for chess:

- **Free-for-all**: four players on a cross-shaped board, with points for captures and checkmates.
- **2v2 teams** on the same board.
- **1v1**: ordinary chess.
- **3 players** on a six-sided board, free-for-all with points.
- **4D**: chess for two on a 4×4×4×4 board of sixteen small boards, drawn in 3D as four towers of four floors. A square is named by its board, then its place on it: B1c1 is square c1 on board B1, the bottom of tower B.
- **10 players**: ten full armies around a long hall, free-for-all with points.
- **5v5 teams** in the same hall, light against dark.

**4D chess** adds two directions to the usual two: a piece can also move to the same square on the board beside it, or above or below it. Rooks move straight in any one of the four directions, bishops diagonally across two, three or all four at once, knights two steps in one direction and one in another. Pawns move forward up a rank or up a row of boards, capture one step forward plus one sideways, and promote on the far rank of the far row of boards; there's no double step, en passant or castling. Each side's pawns start one row of boards in front of its pieces, so nothing can be taken on the first move. Picking a piece outlines its square on every other board. The 3D view is projected by hand into the page's SVG (`src/app/view3d.ts`, `src/app/Board3D.tsx`): drag it to turn it, pinch or ctrl-scroll to zoom, or switch to a flat 4 by 4 grid of boards under it; the choice is kept in the browser. Otherwise it plays like 1v1, with the same draws, except that only two lone kings count as too little to mate. 4D games are unrated; its bots and analysis use Crossboard's own search. The board is `hyper()` in `src/engine/geometry.ts`.

**Ten players** share a hall 34 squares long and 23 wide, with a bay for each army along its walls: three on each long side, two on each short one. Each king starts in a row of its own behind the rest of its army, so there's no castling. Captures and mates score as in free-for-all, and the most points win after 25 rounds; without a limit, games between bots went on for hundreds of moves. The colors go light, dark, light, dark around the hall, and in 5v5 those are the two sides, each with its points added together. Names, scores and clocks are in a list beside the board (`src/app/Roster.tsx`), where pressing a player picks out their army. Thin lines on the board show what has moved since your last turn. On a phone the board stands upright, and a button shows it closer. One press fills every free seat with bots, and a friend who comes later can sit down in a bot's place. Games for ten are unrated. The board is `hall()` in `src/engine/geometry.ts`.

**Checkers** uses Czech rules (česká dáma) in its four modes: men move and take diagonally forward only, kings fly any distance, taking is compulsory and a king's capture comes first. On the cross and six-sided boards, a man moves where a pawn of its color would capture, and kings follow the bishops' diagonals. There are no points: a player with no pieces or no move is out and leaves the board, and the last one standing wins (in 2v2, the last side). Checkers games are unrated, aren't kept on profiles, and have no bots or analysis yet, but a win counts towards [levels](#levels). The rules are in `src/engine/checkers.ts`.

Games can be timed, with presets from bullet (1 minute a side) to classical, or any time you type in: up to 3 hours a side, and up to a minute added after each move. "Give time…" gives an opponent some of your own: about a tenth of the starting time at a go (30 seconds in a 5-minute game), as long as you keep at least as much yourself. Partners can't give each other any, as that would make one clock of two.

Any free seat can take a bot, at easy, medium or hard. When a game ends, "Analyse this game" opens it at `/analysis`: an engine looks at every position, marks weak moves ?!, ? or ??, draws its best move as an arrow, and lets you try other moves. "Rematch" starts another game with the same settings as soon as everyone has pressed it, with sides swapped, or with more than two players everyone one seat further round. The room keeps a running score ("Ana 3 – 2 Ben") for as long as the same players stay at the board.

In 1v1, a phone held sideways shows the board at the full height of the screen, with the names, the clocks and the rest of the page beside it (`src/app/sideways.css`).

A sound and the browser tab's title say when it's your move, and a notification can tell you while the page is closed. So a game with no clock can go on for days, with the players never there at the same time. The home page lists the games you have on the go, the ones waiting for you first.

For people playing in the same room there are two more pages, which need no game server and keep their state in the browser:

- **`/local`**: 1v1 on one device. The board turns to whoever is on move, or stays put with Black's side upside down for a device lying flat between two players.
- **`/clock`**: a chess clock for a game on a real board. Each half of the screen is one side's clock; the far half is upside down. It does increment or delay, a different time for each side, pause, and keeps the screen on while it runs.

The full rules are on the home page and in `src/app/Rules.tsx`. Every flat board is described by its squares' corners in `src/engine/geometry.ts`, and the moves are worked out from how the squares touch; the 4D board's moves come from its squares' four coordinates.

## How it works

- **`src/engine/`** is the rules: the board, moves, check, checkmate, scoring and game end, and checkers in `checkers.ts`. It's plain TypeScript with no DOM or network code. The page uses it to show legal moves, and the server uses it to check every move. Nobody can cheat by editing the page.
- **`server/`** is the game server, a Cloudflare Worker. Each game is one Durable Object that holds the game, checks moves and pushes the new state to everyone over WebSockets. Games are saved after every change, so a refresh or server restart loses nothing. A game deletes itself after 7 days without activity.
- **`src/app/`** is the React page that's hosted on Vercel. It brings its own two fonts, Inter and Unbounded (`src/app/fonts/`), so it never waits for someone else's server to be drawn, and no one else is told who visits. Both are under the SIL Open Font License; the texts are next to them.
- **`src/protocol.ts`** holds the messages that pass between the page and the server.
- **`src/ai/`** is the bots and game analysis. The server's free plan allows too little computing time per request for a bot to think there, so bots think in a Web Worker in the browser of a player at the board, and the server checks their moves like anyone else's.
  - The 1v1 bot is [Stockfish](https://github.com/official-stockfish/Stockfish): the lite, single-threaded build of [Stockfish.js](https://github.com/nmrugg/stockfish.js), unchanged, in `public/stockfish/`. Stockfish is under the GPL v3 (`public/stockfish/COPYING.txt`); Crossboard's own code is under the MIT licence.
  - The other boards use Crossboard's own search in `src/ai/search.ts`. It uses alpha-beta for 4D and 2v2, and best-reply search for free-for-all, 3 players and ten. With ten, it looks only at the replies that take one of the bot's pieces or check its king.
  - Analysis (`src/ai/analyser.ts`, `src/ai/review.ts`) uses Stockfish for 1v1, 14 moves deep in each position, and marks moves by how much they cut the mover's chance of winning. The other boards use the same search as the bots, 0.3 s per position, and mark moves by what they lost against the best move it found.

A seat is tied to a random token kept in the browser's localStorage, so a player who refreshes or reconnects gets their seat back.

A connection can die without closing, as a phone's does when it loses its signal. So the page sends a small ping every 4 seconds, which Cloudflare answers without waking the game. After 4 seconds without an answer, the page connects again, and sends its last move again if that didn't get through. The server counts a page as gone after 90 seconds without a ping; a tab in the background sends one only about once a minute.

### Your games

The home page asks the server how each of your games stands (`POST /me/games`, in `server/myGames.ts`), and asks again every 20 seconds while you're there. Each room answers for itself, in the same words as at the top of its own page.

- **Which games:** those your browser has a seat in, and with an account, those you've joined on any other device too. For that, a room notes in the database which signed-in players have a game on the go there (the `player_rooms` table), and takes the note away once they don't. If the database is down just then, the room makes up for it at its next change.
- **How long:** a game stays listed until you've seen how it ended, and comes back if someone wants a rematch.
- **Signing out** takes an account's games off the list, though the browser still has the seats, as someone else may use it next.
- A browser forgets its seats in rooms that have been cleared away, or that someone has freed.

### Sound and notifications

What's worth telling a player, and in which words, is decided in `src/alerts.ts`, which the page and the server share: everyone's here, your move, an offer to end the game, the result, and someone wanting a rematch. Each is told once. While the page is open, it plays a sound and changes the tab's title (`src/app/attention.ts`).

Notifications are Web Push, turned on for each device in a game or on your profile. The browser subscribes with its maker's push service (Google, Apple, Mozilla or Microsoft), and the game server sends through that (`server/push.ts`). Turning them on puts one up at once: a device's own settings can block what the browser allows, which a page can't find out, but the player can see.

- **Who gets one:** a player with no page they're looking at. A page counts as looked at while it's on screen and has been touched in the last 5 minutes. The page tells the server once it has shown what's new. If the player goes before that, because they left at the same moment or the connection was dead, a notification follows after all. So it does if no one had touched the page for a while before it went off the screen. Each is held back for a second and a half, in case a premove answers it.
- **Where to:** a guest's notifications go with their seat in the room. A signed-in player's are kept with their sign-in session in the database, and cover all their games, on every device that has them on, until they sign out there.
- **Privacy:** the text is encrypted for the one browser it's meant for (RFC 8291). The push service sees which site is sending and when, but not the text, the players or the game.
- **The server's key:** requests are signed with a key that the server makes itself the first time it needs one, and keeps in the `keys` table. A browser takes only what's signed with the key it subscribed with. If the key is ever lost, the server makes a new one, and each browser subscribes again the next time it opens the site.
- **Time to come back:** when a player is gone on their own turn, the others can remove them after a minute. In a game with no clock, someone who gets notifications has a day.
- **Brave** has push messages off by default. The card then says which of its settings turns them on.
- **iPhone and iPad:** notifications only work once the site has been added to the home screen (iOS 16.4 or later). That app keeps its own data, apart from Safari's, so signing in is what brings your seat along.

### Accounts

Anyone can play as a guest. With an account (a name and a password, no email), you play under your account name, find your games on every device you sign in on, and your finished ones are kept on your profile at `/u/NAME`, each at its own lasting link `/game/ID` with the analysis.

- **Database:** Cloudflare D1, bound as `DB`. The tables are in `migrations/`. The account endpoints are in `server/accounts.ts`.
- **Passwords never reach the server.** The page stretches the password with PBKDF2 (300,000 rounds of SHA-256, salted with the site and the account name) and sends only the result. The server stores SHA-256 of that result with a random salt per account. This keeps password hashing slow for anyone with a copy of the database, while the server stays within the free plan's CPU allowance.
- **Rules:** names are 3 to 20 letters, digits, `_` or `-`, unique whatever their case, and can't be changed (the password stretching depends on them). Passwords are at least 8 characters. Ten wrong passwords for a name within 15 minutes lock out whoever sent them for the rest of that time, and nobody else. There's no password reset, as there's no email.
- **Sessions** last 180 days. The page keeps the token in localStorage and sends it as an `Authorization` header, and to rooms when joining. Changing the password signs out every other device. Deleting an account keeps its games for the other players, showing "Deleted player".
- One account sits in one seat per room; signing in on another device takes you back to your seat.
- **Limits:** one visitor can make 30 games in 10 minutes and 40 accounts in an hour, and sign in 60 times in 15 minutes. A visitor is a network address (the first half of it for IPv6), so a whole school may count as one. The numbers are in `server/limits.ts`; the counts are in the database, under a hash of the address, and are deleted soon after their time is up.

### Ratings

One Elo rating for every mode but 4D and the two for ten players, from rated games only. A lobby can switch to **Rated** when everyone seated is signed in and there are no bots; after that, guests and bots can't sit, and the game starts only once every player has pressed "I'm ready". Changing a setting or a seat asks everyone again, and a player who loses their connection has to press it again (unless there's no clock and they get notifications). The rules are in `src/engine/rating.ts`.

- Everyone starts at 200 (`START_RATING`), and no rating goes below 100. K is 40 for a player's first 20 rated games (their rating shows as provisional, with a `?`), then 20.
- **1v1:** ordinary Elo.
- **2v2:** each side plays as the average of its two ratings, and both players move as their side did.
- **Free-for-all and 3 players:** players are placed by the result (winners first, then by score, then by who stayed in longest), and every pair counts as a game between them. A player's change is K ÷ (players − 1) × the sum of (result − expected), so a four-player game moves a rating about as much as one 1v1 game.
- When a rated game ends, the room saves the game and every player's new rating in one database batch. If the database is down, the room keeps the finished game and tries again, after 5 seconds and then less and less often, even once the players have gone on to a rematch. Profiles show the rating, the highest so far, won, drawn and lost, and a graph of the last 200 rated games. The top 100 are at `/leaderboard`.

### Levels

Winning against other people earns experience (XP), and every level from 2 to 20 unlocks a set of pieces or a board. They're all at `/levels`, where anyone can see how they look. The rules are in `src/levels.ts`.

- **A win is worth 100 XP for every person beaten**, shared between the winners: 100 in 1v1 and in 2v2, 300 in a free-for-all against three. Bots don't count, nor does anyone who left before they'd had five turns. Every mode counts, rated or not, and so does checkers.
- **Level 2 takes 100 XP**, and each level after it takes 50 more than the last, up to 1,000. Levels never reset, and go on after the last reward.
- The room adds the XP in the same database batch as the saved game. The `xp_gains` table says which game gave whom how much, so a game that has to be saved again isn't counted twice. Games from before there were levels were counted by the migration. What a win has brought stays with the room until the next game starts: anyone can go back to the lobby at once, and the winner still hears of a new level there.
- **Pieces** (`src/app/sets/`) are shapes filled with the player's color, so a set works for every army. Everyone at the board sees each player's own, unless they switch other players' off, and so does whoever opens a saved game. **Boards** (colors in `src/app/boards.css`, patterns in `src/app/boards.ts`) are only on the player's own screen. The server allows only what a player's level has unlocked.
- To add a reward, draw the set or the board, add its name to `PIECES` or `BOARDS`, and put it at the end of `REWARDS`. Then run `npm run deploy:server` before you push the page: the server has to know it too.

## Develop

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173. This runs the page (Vite) and the game server (`wrangler dev` on port 8787) together, with a local copy of the database in `.wrangler/` that it sets up on start.

To play all four seats on one computer, use a different name for each tab so each has its own storage: `red.localhost:5173`, `blue.localhost:5173`, `yellow.localhost:5173`, `green.localhost:5173`.

```bash
npm test
```

```bash
npm run test:e2e
```

`npm test` runs the rules unit tests. `npm run test:e2e` runs Playwright tests that play games in every mode, come back to them from the home page, lose their connection, try out accounts, get notifications and open every page while no other site answers, with a database of their own in `.wrangler/e2e` and a stand-in for the push services (`e2e/pushService.ts`). It needs Google Chrome installed. With `PORT_SHIFT=1000` they use other ports, for running them in two copies of the project at once.

## Deploy

You need to do the steps below once. After that, pushing to `main` redeploys the page. Run `npm run deploy:server` whenever `server/`, `src/engine/`, `src/levels.ts`, `src/alerts.ts` or `src/protocol.ts` changes, and `npm run db:migrate` before it whenever `migrations/` gains a file.

A new version of the page replaces the files of the one before. A page left open since then reloads itself when it needs a part it hadn't loaded yet (`src/app/update.ts`).

### 1. GitHub

The code is at https://github.com/jakub-hajny/chess (`origin`, branch `main`).

### 2. Game server on Cloudflare (free)

1. Create a free account at dash.cloudflare.com.
2. Log in from this folder. This opens a browser where you approve access:

   ```bash
   npx wrangler login
   ```

3. Create the database for accounts:

   ```bash
   npx wrangler d1 create crossboard
   ```

   Copy the `database_id` it prints into `wrangler.jsonc`, in place of the zeros. Then create the tables:

   ```bash
   npm run db:migrate
   ```

4. Deploy the server:

   ```bash
   npm run deploy:server
   ```

   The first deploy asks you to pick a `workers.dev` subdomain. At the end it prints the server's address, such as `https://crossboard.<your-subdomain>.workers.dev`. Opening that address should show "Crossboard game server is running."

To allow more sites to use the server, edit `ALLOWED_ORIGINS` in `wrangler.jsonc` and deploy again. Local development and this project's Vercel addresses (`chess-*`, `4chess-*` or `4-chess-*.vercel.app`) are always allowed.

### 3. Page on Vercel

1. In Vercel, go to **Add New → Project** and import `jakub-hajny/chess`. Vercel detects the Vite preset; keep its defaults.
2. Deploy. The page uses the live server, `wss://crossboard.jakubhajny.workers.dev`, by default. To point it at a different server, set the environment variable `VITE_SERVER_URL` in Vercel and redeploy.

### 4. chess.jakubhajny.cz

1. In the Vercel project, go to **Settings → Domains** and add `chess.jakubhajny.cz`. Vercel shows the CNAME target it wants.
2. At WEDOS, add a CNAME record: name `chess`, value the Vercel target (without a trailing dot). Then click **Apply Changes**.
3. Wait for Vercel to show the domain as valid. Then open https://chess.jakubhajny.cz, create a game and send the link.

## Not in this version

Chat.
