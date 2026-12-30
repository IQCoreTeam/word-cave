# Cave of Words

A dark tunnel you walk through with a lighter in your hand. The words people left for each other are cut into its walls, and each one is an inscription on Solana, written with [IQ code-in](https://iqlabs.dev). Nobody can edit or remove them.

- **Walk the cave.** Say how old you are (or that you are just passing) and walk in. The walls show the words left for your age and the words left for anyone.
- **Leave words for someone.** Pick who they are for, write up to 280 characters, and the server carves them on chain with its own wallet. No wallet, no sign-up, no fee.

## How it works

- `web/` is a static site with no build step. The tunnel is drawn with three.js at a low resolution, in the manner of an old console. It reads the carvings from the IQ gateway.
- `server/` is a small Node server holding one wallet. `POST /carve` writes one row `{to, from, words, at}` to the `words` table under the `word-cave-v1` db root. It keeps no words itself, only salted hashes of visitor addresses to hold each to three carvings a day.

## Run it locally

Needs Node 24.

```
cd server && npm install && node server.mjs      # port 8793, devnet
cd web && python3 -m http.server 8794            # then open http://localhost:8794
```

On first start the server makes its own wallet in `server/data/` and prints the address. Send it a little devnet SOL and it creates the table before the first carving. `server/data/` is never committed: it holds the wallet key, the salt for visitor address hashes and the rate limit database.

Settings are environment variables: `PORT`, `DATA_DIR`, `RPC`, `GATEWAY`, `CORS_ORIGIN`, `DAILY_MAX`, `MIN_BALANCE`.

```
cd server && node --test
```

## Credits

- Wall lettering: Nanum Pen Script, SIL Open Font License 1.1
- 3D: three.js, MIT
