# Side Pot

Private Texas Hold'em rooms for friends. Play money only.

## Run on an Ubuntu/Debian VM

    git clone https://github.com/drrksh/poker.git
    cd poker
    sudo bash setup.sh                  # http on port 80
    sudo bash setup.sh your.domain.com  # https

To update: `git pull`, then run `sudo bash setup.sh` again. Accounts and chips are kept.

Admin: `sudo side-pot users`

## Run locally

Needs Node 22.13 or newer.

    npm ci
    npm start   # http://localhost:3000
    npm test

## On the same VM as VANTA

VANTA's Caddy already holds ports 80 and 443, so use this instead of `setup.sh`:

    sudo bash setup-beside-vanta.sh

Run it again after updating Side Pot or rebuilding VANTA.
Admin: `sudo docker exec side-pot node scripts/admin.js users`

## Updating in Docker, with a backup

    git pull
    sudo bash scripts/docker.sh update ./setup-beside-vanta.sh

Bot chat is optional and needs a free key: `sudo bash scripts/docker.sh key groq` (or `key gemini`).
