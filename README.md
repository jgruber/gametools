# Game Tools

Common game-play tools in a single tiny web app:

| Tool             | URL              | Notes                                                |
| ---------------- | ---------------- | ---------------------------------------------------- |
| Landing          | `/`              | Pick a tool                                          |
| Dice             | `/dice.html`     | 1–20 dice, d4–d100, animated, sum + hi/lo + history  |
| Timer            | `/timer.html`    | Countdown, sand-timer visual, tick / warn / bell     |
| Coin flip        | `/coin.html`     | Two configurable faces, 3D flip animation, tally     |
| Random picker    | `/picker.html`   | Pick N (with/without replacement), spinning reveal   |
| Team randomizer  | `/teams.html`    | Balanced split by team count or team size            |

All current tools run entirely in the browser. The Node server just
serves static files — it exists so later features (room-based buzzers
over Socket.IO, the way `wheeloffortune` works) can slot in without a
rewrite.

Sounds are synthesized with the Web Audio API — there are no audio
files to ship.

## Run

### Local (Node)

```bash
npm install
npm start           # http://localhost:3000
PORT=8080 npm start # different port
```

### Docker / Docker Compose

```bash
docker compose up -d --build   # http://localhost:3000
docker compose logs -f
docker compose down
```

## Coming next

- **Buzzers** — room-based multiplayer buzz-in, same `?room=NAME` +
  passphrase pattern as `wheeloffortune`.
