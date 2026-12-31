# Keeper

Keeper is a daily focus tracker with a lighthouse. This plugin lets you use your Keeper account by talking to Claude. You can run focus sessions, plan today and tomorrow, keep to-dos and goals, and look back on your week.

You need a Keeper account. Create one at https://trylightkeeper.vercel.app.

## Install in the Claude app

1. Open **Plugins**, or **Customize > Plugins**.
2. Choose **Add**, then **Add marketplace**.
3. Enter `rudrapatel-1368/keeper`.
4. Choose **keeper**, then **Add**.
5. Under the plugin's **Connectors**, connect **Keeper** and allow it.

## Install in Claude Code

    /plugin marketplace add rudrapatel-1368/keeper
    /plugin install keeper@keeper

Then run `/mcp` and sign in to Keeper.

## What Claude can read and change

Claude can read your sessions, focus history, streaks, to-dos, goals, plans, settings and profile. If you joined Friends, it can also see your code, the leaderboard and friend requests.

Claude can start, pause, resume, stop, count and remove sessions, and set the session length. It can add, edit, tick and remove to-dos, goals and plans, and change your settings and profile. It can join or leave Friends, add or remove friends, and answer requests.

Claude cannot create an account, sign in or out for you, or change your password. It cannot see your screen, so it asks you whether you finished a session that ended out of sight.

## Disconnect

Open Keeper, go to your **Profile** page, and under **Connected apps** disconnect the app.

## Things to say

- "Start a focus session on my essay."
- "How am I doing today?"
- "Plan tomorrow with me."
- "I started late. What still fits today?"
- "Add 'email the landlord' to today's list."
- "How did my week go?"
- "Set my daily target to 2 hours."
