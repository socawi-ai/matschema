# Matschema

A self-hosted dinner planner for a household. Add your own meals and a few rules, and Matschema plans dinners for this week and the next two. If you like, it plans around what's on offer at your local stores.

- **Automatic plan** with variety: you choose how often fish and vegetarian, and which days are special.
- **Your choices stay**: days you set yourself aren't overwritten unless you ask for it.
- **Grocery offers** (optional) from Willys, ICA, Coop and Lidl stores in Sweden, with a shopping list.
- **Public page** for the family, and a compact view for Home Assistant.

It runs as one Docker container with a SQLite database. The interface is in Swedish.

## Install

You need Docker with the Compose plugin.

1. Create `docker-compose.yml` in a new folder:

   ```yaml
   services:
     matschema:
       image: ghcr.io/socawi-ai/matschema:latest
       container_name: matschema
       restart: unless-stopped
       ports:
         - "3000:3000"
       env_file: .env
       volumes:
         - ./data:/app/data
   ```

2. Create `.env` next to it, with your own secret (`openssl rand -hex 32`) and password:

   ```env
   SESSION_SECRET=replace-with-a-long-random-secret
   TZ=Europe/Stockholm
   AUTO_BOOTSTRAP_ADMIN=true
   DEFAULT_ADMIN_USERNAME=admin
   DEFAULT_ADMIN_PASSWORD=choose-a-password
   ```

3. Run `docker compose up -d` and log in at `http://<your-server>:3000/auth/login`. You can change the password under *Konto*, and then remove it from `.env`.

## Get started

1. **Måltider**: add your meals, with type and ingredients.
2. **Inställningar**: set your planning rules. To use offers, search for your stores and add them.
3. **Schema**: press *Fyll tomma dagar*. Click a meal to change it, or 🎲 for another suggestion.

The plan is shown at `/frontend`, without login.

## Planning around offers

Once you've added a store, its offers are fetched automatically.

- **Matching**: a meal counts as on offer (🏷) when its main ingredient is on sale: meat, chicken, fish or vegetarian protein. Write ingredients the way stores name them.
- **Planning**: *Planera om med erbjudanden* plans for one store, either the one with offers for the most of your meals or one you pick.
- **Big shop**: under Inställningar, set your shopping day and how many days the food should last.
- **Every week**: *Planera om automatiskt varje vecka* plans when the week's new offers arrive, and locks the days you've shopped for (🛒).
- **Wrong category?** Correct a product with ✎ under Erbjudanden.

Offers are read from the chains' websites, which can change at any time. If one stops working, the admin shows the error. The data is for your own household; don't republish it. Note that the shopping list on the public page shows some of the offers.

## Update and back up

Everything is stored in `./data`. Stop the app and copy the folder before updating:

```bash
docker compose stop
cp -a data data-backup-$(date +%F)
docker compose pull
docker compose up -d
```

The database is upgraded automatically on startup, also from v0.4 and earlier. Upgrades are one-way: to go back, restore the backup and use the image version you had before, e.g. `ghcr.io/socawi-ai/matschema:v0.5.2`.

## Settings

Set these in `.env`, then run `docker compose up -d`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `SESSION_SECRET` | required | Long random value that signs login sessions |
| `TZ` | UTC | Your timezone; decides what "today" is |
| `AUTO_BOOTSTRAP_ADMIN` | `false` | Create the first admin account if there is none |
| `DEFAULT_ADMIN_USERNAME`, `DEFAULT_ADMIN_PASSWORD` | `admin`, – | Login for that account. Always set the password |
| `COOKIE_SECURE`, `FORCE_HTTPS` | `false` | Set both to `true` behind an HTTPS proxy |
| `TRUST_PROXY` | automatic | Number of proxies in front of the app. Only needed for a proxy without HTTPS (`1`) or several in a row |
| `EMBED_ALLOWED_ORIGINS` | none | Sites that may show the app in an iframe, comma-separated |
| `DEALS_AUTO_REFRESH` | `true` | Fetch offers automatically |

### HTTPS

Without HTTPS, passwords are sent unencrypted. To use a reverse proxy (Caddy, nginx, Traefik), point it at port 3000 and set `COOKIE_SECURE=true` and `FORCE_HTTPS=true`. If the proxy is on the same machine, publish the port as `"127.0.0.1:3000:3000"` so nobody can go around it.

### Home Assistant

Set `EMBED_ALLOWED_ORIGINS` to your Home Assistant address, e.g. `https://homeassistant.example.com`, and add an iframe card showing `/frontend/ha`.

## Development

Requires Node.js 22 or later.

```bash
npm install
cp .env.example .env   # set NODE_ENV=development, and COOKIE_SECURE and FORCE_HTTPS to false
npm run dev            # http://localhost:3000
npm test
```

`node scripts/seed-meals.js` adds 31 example meals. See [CLAUDE.md](CLAUDE.md) for the architecture and conventions.

## License

[AGPL-3.0](LICENSE). The Sora font is under the [SIL Open Font License 1.1](public/fonts/LICENSE.txt).
