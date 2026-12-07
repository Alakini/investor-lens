# Host Investor Lens on GitLab (free)

This guide uses only the GitLab website: no command line. It takes about 20 minutes the first time.

When you're done you'll have a private website (for example `https://investor-lens-a1b2c3.gitlab.io`) that:
- shows all 19 investor tabs for every stock in `watchlist.txt`
- refreshes itself every weekday at 5 PM New York time, after the market closes
- warns you at the top of the page if a refresh ever fails

Before you start, unzip `investor-lens.zip` on your computer. You'll upload the files from that folder.

---

## 1. Create the project

1. Sign in at https://gitlab.com.
2. Select **New project** (the **+** button at the top of the left sidebar), then **Create blank project**.
3. **Project name:** `investor-lens`.
4. **Visibility Level:** choose **Private** (only you can see the code and the website).
5. Leave **Initialize repository with a README** checked.
6. Select **Create project**.

## 2. Upload the files

GitLab's web editor can upload many files at once, but not whole folders, so you'll create 4 folders and upload into each.

1. In your project, press the **.** (period) key on your keyboard. The **Web IDE** opens (it looks like VS Code).
2. **Top-level files.** In the left **Explorer** panel, right-click an empty area under the project name and select **Upload...**. Select these files from the unzipped `investor-lens` folder, all at once (hold Cmd to select several):
   - `.gitignore` and `.gitlab-ci.yml`. These names start with a dot, so macOS hides them; press **Cmd + Shift + .** in the file picker to show them. **`.gitlab-ci.yml` is essential: it's what builds and refreshes the website.**
   - `build_site.py`, `Dockerfile`, `GITLAB_SETUP.md`, `README.md`, `requirements.txt`, `requirements-dev.txt`, `server.py`, `watchlist.txt`
   - If asked about replacing `README.md`, choose to replace it.
3. **Create the folders.** At the top of the Explorer panel, select the **New Folder** icon and create `web`, `lens` and `tests`. Then right-click `tests`, select **New Folder**, and create `fixtures` inside it.
4. **Upload into each folder.** Right-click the folder, select **Upload...**, then pick the files from the folder with the same name on your computer:

   | Folder in GitLab | Files to upload |
   |---|---|
   | `web` | `api.js`, `app.js`, `demo.js`, `engine.js`, `index.html` |
   | `lens` | `__init__.py`, `data.py`, `normalize.py` |
   | `tests` | `__init__.py`, `engine.test.mjs`, `fake_yf.py`, `run_fake_server.py`, `test_build_site.py`, `test_normalize.py`, `test_pipeline.py` |
   | `tests/fixtures` | `splt.json` |

5. Check the Explorer shows 26 files (10 at the top level plus the 4 folders).
6. Save everything to GitLab: in the far-left bar, select the **Source Control** icon (it looks like a branch). Type a message such as `Add Investor Lens`, then select **Commit and push to 'main'**.

## 3. Let GitLab build the site

1. Go back to your project page and select **Build > Pipelines** in the left sidebar. A pipeline has started on its own.
2. **If GitLab asks you to verify your account** (with a phone number or a credit/debit card), complete it. GitLab requires this for its free build servers, and it doesn't charge you. Then go back to **Build > Pipelines**, select **New pipeline** (called **Run pipeline** in some versions), keep branch `main`, and start it.
3. Wait 3 to 5 minutes. The pipeline has 3 jobs: `python-tests`, `engine-tests` and `pages`. All three should turn green.
   - If one turns red, select it to read the log. The Troubleshooting section below covers the usual causes.

## 4. Open your website

1. In the left sidebar select **Deploy > Pages**.
2. Your site's address is shown there, something like `https://investor-lens-a1b2c3.gitlab.io`. Open it and bookmark it.
   - The very first deployment can take up to 10 minutes to appear.
   - Because the project is private, GitLab asks you to sign in the first time you open the site.
3. To make sure only you can see it, go to **Settings > General**, expand **Visibility, project features, permissions**, set **Pages** to **Only project members**, then select **Save changes**.

## 5. Add 10 years of history (recommended, 2 minutes)

Without this step the site uses about 4 years of financial statements from Yahoo. Graham's long-record tests need 10, which comes free from the SEC (the US Securities and Exchange Commission, which publishes company filings) once you identify yourself with an email address.

1. Go to **Settings > CI/CD**, expand **Variables**, then select **Add variable**.
2. **Key:** `SEC_USER_AGENT`
3. **Value:** your name and email, for example `Jane Smith jane@example.com`
4. **Visibility:** **Visible**. Don't choose Masked: masked values can't contain spaces.
5. Leave **Protect variable** checked, then select **Add variable**.
6. Rebuild now: **Build > Pipelines > New pipeline > New pipeline**. Or simply wait for tonight's refresh.

## 6. Refresh every weekday after the market closes

1. Go to **Build > Pipeline schedules**, then select **New schedule**.
2. **Description:** `Daily after market close`
3. **Interval Pattern:** choose **Custom** and enter `0 17 * * 1-5` (5:00 PM, Monday to Friday).
4. **Cron timezone:** choose **[UTC-5] Eastern Time (US & Canada)**. It follows daylight saving time automatically.
5. **Target branch:** `main`. Leave **Activated** checked.
6. Select **Create pipeline schedule** (or **Save**).

**Refresh right now, any time:** **Build > Pipeline schedules**, then select the **Run** button next to your schedule. The site updates about 3 minutes later.

Optional midday update: create a second schedule with `30 12 * * 1-5`. Each refresh uses a few minutes of GitLab's free monthly build time; you can check usage under **Settings > Usage quotas**.

## 7. Change the stocks on your watchlist

1. On your project page, select the file `watchlist.txt`, then **Edit > Edit single file**.
2. Add or remove tickers, one per line, using Yahoo's symbols: `BRK-B`, `SHEL.L` for London, `7203.T` for Tokyo. Keep it to about 25.
3. Select **Commit changes**. The site rebuilds with the new list in about 3 minutes.

On the website, typing a ticker that isn't on the watchlist shows a reminder to add it here.

---

## Troubleshooting

| What you see | What it means / what to do |
|---|---|
| No pipeline starts after uploading | `.gitlab-ci.yml` wasn't uploaded (it's a hidden file). Upload it as in step 2 (Cmd + Shift + . shows it), or verify your account as in step 3. |
| `pages` job failed: "No ticker could be fetched" | Yahoo briefly refused GitLab's servers. Your previous site stays online. Run the schedule again later. |
| A stock shows "Not refreshed in the latest update" | That one ticker failed today. The site kept its last good data and will retry at the next refresh. |
| Red "Heads up" banner on the site | The data is more than a trading day old because the scheduled refresh didn't succeed. Open **Build > Pipelines** to see why, then run the schedule again. |
| "Skipped XYZ ... check the symbol" | The ticker isn't in Yahoo's format. Look it up on finance.yahoo.com and copy the symbol exactly. |
| `python-tests` failed after you edited code | A change broke a test. Open the job log. The site is only rebuilt when the tests pass. |

## Prefer the command line?

If you're comfortable with Terminal, this replaces step 2. GitLab asks for your username and a **personal access token** as the password; create one under your avatar, then **Edit profile > Access tokens**, with the `write_repository` scope.

```bash
cd investor-lens
git init -b main
git add .
git commit -m "Add Investor Lens"
git remote add origin https://gitlab.com/<your-username>/investor-lens.git
git push -u origin main --force    # --force replaces the starter README commit
```
