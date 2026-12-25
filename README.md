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
