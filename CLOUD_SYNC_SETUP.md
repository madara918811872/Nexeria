# Cloud Sync Setup (One-Time)

Nexeria works 100% offline with no account needed. Cloud Sync is optional — sign in with Google to back up your data and restore it on another device. Three one-time steps to turn it on:

## 1. Run the database schema

1. Go to your Supabase project → **SQL Editor** → **New query**
2. Open `supabase-schema.sql` (included in this project) and paste its full contents
3. Click **Run**

This creates the tables (`subjects`, `chapters`, `sessions`, `exams`, `revision_cycles`, `profile_settings`) and locks each one down with Row Level Security, so every user can only ever see their own data.

## 2. Enable Google sign-in

1. In Supabase: **Authentication** → **Providers** → find **Google** → toggle it on
2. You'll need a Google OAuth Client ID + Secret — get these from [Google Cloud Console](https://console.cloud.google.com/apis/credentials):
   - Create an OAuth 2.0 Client ID (Application type: **Web application**)
   - Under **Authorized redirect URIs**, add the callback URL Supabase shows you on that same Google provider screen (it looks like `https://klwyjnvkystkpvgbxrja.supabase.co/auth/v1/callback`)
   - Copy the generated **Client ID** and **Client Secret** back into the Supabase Google provider fields, then **Save**

## 3. Add your deployed site to allowed redirect URLs

1. In Supabase: **Authentication** → **URL Configuration**
2. Add your deployed site URL (e.g. `https://yoursite.netlify.app`) under **Redirect URLs**
3. Also set it as your **Site URL** if this is your main deployment

## Important: this only works once deployed

The "Sign in with Google" button needs a real `https://` URL to work — Google's OAuth flow rejects `file://` and won't complete correctly on a locally opened preview file. Deploy to Netlify/Cloudflare Pages first (same as always — no build step, just drag the folder in), then test Cloud Sync on the live URL.

## How it works day-to-day

- **Sign in with Google** — optional, from Settings → Cloud Sync
- **Backup to Cloud** — uploads your current subjects, chapters, sessions, exams, and revision history to Supabase, replacing whatever backup was there before
- **Restore from Cloud** — downloads your last cloud backup and replaces what's on this device (useful when setting up a new phone/browser)
- Signing out never touches your local data — everything keeps working offline exactly as before

This is a manual backup/restore, not live real-time sync across devices — if you edit on two devices before syncing, the last "Backup to Cloud" wins. That keeps things simple and predictable. Real-time sync is a bigger feature we can build later if you want it.
