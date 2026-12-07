# Host Investor Lens on GitHub (free)

The repository includes a GitHub Actions workflow (`.github/workflows/site.yml`) that:
- runs the tests on every push to `main`
- fetches every ticker in `watchlist.txt` from Yahoo Finance, SEC EDGAR and FRED, builds the site, and publishes it with GitHub Pages
- refreshes the site every weekday at 5 PM New York time, after the market closes
- can be run on demand from the **Actions** tab

On GitHub's free plan, Pages works from **public** repositories, so the code and the website are visible to anyone with the link.

## One-time setup (about 5 minutes)

### 1. Turn on GitHub Pages
1. In your repository, open **Settings** (the tab with the gear), then **Pages** in the left menu.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.

### 2. Add 10 years of history (recommended)
The SEC asks automated tools to identify themselves with a name and email.
1. **Settings → Secrets and variables → Actions → New repository secret**.
2. **Name:** `SEC_USER_AGENT`
3. **Secret:** your name and email, e.g. `Jane Smith jane@example.com`, then click **Add secret**. A secret is hidden even in a public repository.

### 3. Build the site the first time
1. Open the **Actions** tab. If GitHub asks to enable workflows, click the green button to enable them.
2. Select **Build and publish site** on the left, then **Run workflow → Run workflow** (branch `main`).
3. Wait 3 to 5 minutes until the run shows a green check. Its three jobs are `test`, `build` and `deploy`.
   - If a run failed before you did step 1 (Pages not turned on yet), simply run it again.

### 4. Open your website
**Settings → Pages** shows the address, normally `https://YOUR-USERNAME.github.io/investor-lens/`.
The last part of the link picks a tab: `…/investor-lens/#graham`, `…/#oneil` and so on.

## Day to day

| To... | Do this |
|---|---|
| Change the stocks | Open `watchlist.txt`, click the pencil icon, edit (one ticker per line), then **Commit changes**. The site rebuilds in a few minutes. |
| Refresh now | **Actions → Build and publish site → Run workflow**. |
| See why a refresh failed | **Actions**, then click the red run and the failed job to read its log. |

## Good to know

- **Schedule timing.** GitHub may start scheduled runs a few minutes late on busy days.
- **60-day pause.** In public repositories, GitHub turns off scheduled workflows after 60 days with no activity in the repository, and emails you first. To turn it back on, go to **Actions → Build and publish site → Enable workflow**. Any commit, such as a watchlist edit, also resets the 60 days.
- **When Yahoo fails.** If Yahoo briefly refuses GitHub's servers, a ticker keeps its last good data, marked "Not refreshed", or the whole refresh fails. The previous site stays online either way.
- **Data terms.** The data comes from Yahoo Finance through the unofficial `yfinance` library, which is intended for personal use. Keep that in mind before sharing the site widely.
