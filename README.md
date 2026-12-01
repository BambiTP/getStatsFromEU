# getStatsFromEU

## How to update

If you got the code with Git, open a terminal in the folder (PowerShell on Windows, Terminal on
macOS and Linux) and run:

    git pull
    cd ui
    npm install

If you downloaded the ZIP: download it again from https://github.com/BambiTP/getStatsFromEU
(**Code → Download ZIP**), unzip it, and move your old `cache` folder into the new folder so nothing
has to be downloaded again. Then run `npm install` in its `ui` folder.

`npm install` only matters for the desktop app, and it's quick when nothing changed. New installs
start at section 1 below.

CTF stats for TagPro matches from [tagpro.eu](https://tagpro.eu), worked out the same way the TagPro
League does (long holds, handoffs, regrabs, returns in base, saves, ...). See `STAT_DEFINITIONS.md`
for what every stat means.

Matches come either in **bulk** (many matches in one file: a file you already have, or downloaded
from tagpro.eu for you) or as **individual** matches downloaded one at a time. You can take every
match in a bulk file, a range of match ids, or a list of ids. The results are saved as CSV or JSON:
one row per player per match, and/or one row per player with everything added up. Players who used
several names can be combined.

Each per-match row has the match number, date, map, color (red/blue), team name, result (W/L/T), whether the
game went to overtime or clutch time, and all the stats; the combined rows add wins, losses, ties
and overtime wins/losses. GASP and NISH are the league's own formulas, and TagPro Reference's
key returns and saves are there too.

There are two ways to use it: the desktop app or the command line.

## 1. Install

You need **Node.js 18 or newer** and the code.

### Windows
1. Install Node.js: download the "LTS" installer from https://nodejs.org and run it (keep the defaults).
2. Get the code: on https://github.com/BambiTP/getStatsFromEU click **Code → Download ZIP** and unzip it,
   or with Git: `git clone https://github.com/BambiTP/getStatsFromEU.git`
3. Open **PowerShell** in that folder (in File Explorer: click the address bar, type `powershell`, Enter).

### macOS
1. Install Node.js: download the "LTS" installer from https://nodejs.org, or with Homebrew: `brew install node`
2. Get the code: `git clone https://github.com/BambiTP/getStatsFromEU.git` (or Download ZIP as above)
3. Open **Terminal** and go to the folder: `cd getStatsFromEU`

### Linux
1. Install Node.js 18+: from your package manager (`sudo apt install nodejs npm` on Ubuntu/Debian 24.04+,
   `sudo dnf install nodejs` on Fedora), or from https://nodejs.org
2. Get the code: `git clone https://github.com/BambiTP/getStatsFromEU.git`
3. `cd getStatsFromEU`

Check Node works: `node --version` should print v18 or higher.

## 2. Bulk files (optional)

The app can download matches from tagpro.eu for you. If you'd rather use a bulk file you already
have, or download one yourself in a browser:

    https://tagpro.eu/data/?bulk=matches&first=FIRST_ID&last=LAST_ID

(replace FIRST_ID and LAST_ID with match ids; save it as a `.json` file; gzipped `.json.gz` works too).
Bulk files can be very large: the app reads them a piece at a time, so any size works.

The maps file (`maps.json`) is downloaded from tagpro.eu automatically the first time, and again
once it's more than a day old (new maps keep being added). If you chose your own maps file and some
matches are on maps newer than it, the log says how many were left out: download it again. Downloads are
kept in the `cache` folder so nothing is downloaded twice, except a range that reaches past
tagpro.eu's newest match: that is downloaded again next time, to pick up the games played since.

## 3. Use it

### Desktop window

In the `ui` folder, once:

    cd ui
    npm install

Then every time (from the `ui` folder):

    npm start

### Steps in the app

1. **Where the matches come from**: *match files on this computer*, or *download from tagpro.eu*.
   - Match files are tagpro.eu bulk files (.json or .json.gz) or single matches named after their id
     (`4078724.json`, the way tagpro.eu serves one match). Click "Choose files…" and pick one or several;
     choosing again adds to the list. ✕ removes a file from the list. A match in more than one file counts once.
   - **TagPro replays** (`.ndjson.gz`, the recordings from TagPro's replay page) work too, and you can mix
     them with tagpro.eu files: which is which is worked out from inside each file. You can also paste links
     (tagpro.eu match links, replay links or replay uuids, one per line); replays are downloaded from
     tagpro.koalabeast.com, which needs your `tagpro2` cookie for older ones ("TagPro login…" at the top).
     The cookie lets whoever has it act as you on TagPro; it stays on your computer and is only sent to
     tagpro.koalabeast.com. You don't need it: download replays yourself and choose the files.
   - **TagPro is very strict about request rates.** The "seconds between requests to TagPro" setting
     defaults to 5 (lowest allowed: 2). Too fast gets you blocked, often for an hour or more; the run stops
     at the first refusal instead of trying again.
   - Downloading is either *in big pieces* (fast) or *one match at a time* (one request every 2 seconds,
     so best for a few hundred matches at most); both keep what they download in the "cache" folder.
   - You can choose a maps file you already have, or click "Download…" to save tagpro.eu's maps file
     somewhere and reuse it.
2. **Which matches**: all the matches in the files added, a range of ids, or a list (ids, ranges like
   `4307000-4307100`, or tagpro.eu links).
   **Filters…** (optional) keeps only the rows you want. Each condition is a column, a comparison and a
   value, e.g. *Time limit is 8* or *Teammates include any of PlayerTwo*. Every condition in a box has
   to be true (and); "+ Or" adds another box, and a row is kept if any box is true. Conditions can use
   the match (mode CTF or neutral flag, group or public, time limit, players in the game, server, map,
   date, overtime, ...), the player (name, color, result, teammates, opponents, ...) or any stat.
   Names match exactly; if a name is in your "Combine names" list, a **Combine?** button appears next to
   it and adds that player's other names to the condition (× hides the button for that name).
   **Ranked games only** adds *Group game is no* and *Time limit is 8* to every box. tagpro.eu
   doesn't mark ranked games, but they are the public games with an 8 minute limit: normal public
   games are 6 minutes, and group games can be any length, 8 included, so both are needed. Ranked
   started on 27 March 2025 (around match 3934000); there are no public 8 minute games before that.
   Neutral flag ranked games are skipped like every other neutral flag game.
3. **Output**: CSV or JSON; per-match stats and/or combined stats, and where to save them.
4. **Combine names** (optional): "+ Add player", type the main name and their other names separated by
   commas. Or paste many at once, one player per line: `NewName: OldName, SmurfName`,
   `OldName, SmurfName -> NewName` or `NewName, OldName, SmurfName`; their stats all go under NewName. If a
   name is already in the list, the others are added to that player.
5. **Run**. The bar shows how far along it is and about how long is left. "Show log" shows what the
   script is printing, "Save log…" saves it to a file, and "Past runs' logs" opens the folder where every
   run's log is kept (the newest 50). The results table shows the first 200 rows and "Open file" opens
   the whole file.

### Command line

    node fetch-ctf-stats.js bulk --bulk FILE --all --out stats.csv --totals totals.csv
    node fetch-ctf-stats.js bulk --bulk FILE 4307000-4307100 --out stats.csv
    node fetch-ctf-stats.js bulk --bulk FILE --ids my_ids.txt --out stats.json
    node fetch-ctf-stats.js bulk --download 4307000-4307100 --out stats.csv   (downloads the bulk file)
    node fetch-ctf-stats.js site 4307332,4307346 --out stats.csv              (downloads each match)

| Option | What it does |
|---|---|
| `--bulk PATH` | a match file (a bulk file, or one match named `<id>.json`) or a folder of them, any depth; give it several times for several |
| `--bulk-list FILE` | more `--bulk` paths, one per line |
| `--all` | every match in the bulk file |
| `--ids FILE` | a text file of ids, ranges or links |
| `--download` | download the bulk matches from tagpro.eu instead of using `--bulk` |
| `--maps FILE` | the maps file (downloaded once if missing) |
| `--out FILE` | per-match stats, `.csv` or `.json` |
| `--totals FILE` | combined stats per player, `.csv` or `.json` |
| `--no-matches` | only write the combined stats |
| `--aliases FILE` | combine names: one player per line, `Main: alt, alt` or `alt, alt -> Main` |
| `--all-modes` | keep non-CTF matches |
| `--filter FILE` | keep only rows passing the conditions in FILE (below) |
| `--delay MS` | wait between tagpro.eu requests (default and minimum 2000) |
| `replay FILE...` | (instead of `bulk`/`site`) every match in TagPro replay files or folders of them; replay uuids or links are downloaded |
| `--replays FILE` | replay uuids or links (tagpro.eu match links too), one per line, downloaded from tagpro.koalabeast.com one at a time |
| `--replay-delay MS` | wait between requests to TagPro (default 5000, minimum 2000). **TagPro is very strict about rates**: too fast and you are blocked, often for an hour or more |
| `--cookie-file FILE` | a file holding your `tagpro2` cookie (or set `TAGPRO2_COOKIE`); it lets whoever has it act as you, so keep it private |
| `--threads N` | bulk mode: how many threads work out matches (default: CPU cores − 1, at most 4; `1` = no extra threads) |

### Filter files

One condition per line: a column, an operator and a value. All lines must be true; a line saying `or`
starts another set, and a row is kept if any set is true. Example: PlayerOne's ranked games (public,
8 minutes) with PlayerTwo on their team, or any game PlayerOne won by 3 or more:

    player = PlayerOne
    group = no
    time_limit = 8
    teammates has any PlayerTwo
    or
    player = PlayerOne
    cap_diff >= 3

Operators: `=`, `!=`, `<`, `<=`, `>`, `>=`, `contains`, `!contains`, `one of` (comma list); for the name
lists `teammates`, `opponents` and `in_game` (everyone in the match): `has any`, `has all`, `has none`.
Any per-match column works, including `mode` (ctf, nf, other), `group`, `team_name`, `server`,
`time_limit`, `game_minutes`, `players_in_game`, `finished`, `map_author` and `date` (YYYY-MM-DD).
Filtering on `mode` takes in every game mode, not only CTF.

## Files

- `fetch-ctf-stats.js`: the stats script
- `decoder.js`: reads tagpro.eu's match format (from BambiTP/tagpro.eu-data)
- `ui/`: the desktop app: the page (`index.html`, `style.css`, `app.js`), the Electron parts
  (`main.js`, `preload.js`) and `core.js`, which runs the script
- `STAT_DEFINITIONS.md`: what every stat means and how it was checked against the TagPro League
