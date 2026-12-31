# Keeper

A daily focus tracker with a lighthouse. Start a session and its beam lights up the counter; pause and everything goes dark. The beam reaches further as your sessions get longer.

## Try it on this computer

    python -m http.server 5173 -d public

Then open http://localhost:5173. Until sync is connected, records stay in that one browser.

## Connect sync (once)

1. Create a free project at https://supabase.com.
2. Open **SQL Editor**, paste all of `supabase/schema.sql`, and press **Run**.
   Then do the same with `supabase/friends.sql`, which adds the Friends page.
3. In the project's settings, copy the **Project URL** and the **publishable** (or "anon") key into `public/config.js`.
   Never use the "secret" or "service_role" key.

## Put it online

The website is the `public` folder. There is nothing to build.

- **Quickest:** drag the `public` folder onto https://app.netlify.com/drop.
- **Vercel:** push this folder to GitHub and import it with the framework preset "Other". Vercel serves `public` by itself.

Then:

1. In Supabase, open **Authentication > URL Configuration** and set **Site URL** to your new address, so the confirmation email links to it.
2. Open the site, choose **Sign in**, then **Create an account**. Confirm the email, then sign in on both devices.
3. On your phone, use the browser menu's **Add to Home Screen**.
4. Friends need their own accounts on your site, so leave new sign-ups on in Supabase until everyone has joined.

## The rules

- Sessions start at 15 minutes, or any length from 5 to 180 that you set above the Start button. Every three finished in a row add 5, up to 120.
- Stopping early sets the count of three back to zero. The length stays. Stopped sessions add no focus time.
- A session counts by itself only if Keeper is on screen when it ends. Otherwise Keeper asks whether you finished.
- To remove a wrong session, click its day in Study history.
- Pausing holds your time and keeps the count. Only stopping early resets it.
- A day runs from 4am to 4am, so a promise written after midnight still counts as tonight's.
- Late-start mode is on when your first session, or opening the page before one, comes more than 30 minutes after your day starts.

The rules are in `public/js/core.js`. To check them, run `python -m http.server 5174` in this folder and open http://localhost:5174/tests/.
