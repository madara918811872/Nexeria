// supabaseClient.js — Supabase client for Nexeria
//
// IMPORTANT: the Supabase SDK is loaded lazily (only when a cloud-sync
// function is actually called), not as a top-level static import. Nexeria
// must keep working fully offline — if this file statically imported the
// SDK from a remote CDN at the top level, then the moment a user opened
// the app with no internet connection, that failed network fetch would
// break the entire app's module graph (since app.js imports this file).
// Lazy-loading means offline users simply never trigger the fetch, and
// the rest of the app boots normally regardless of network state.

const SUPABASE_URL = 'https://klwyjnvkystkpvgbxrja.supabase.co';
// The publishable/anon key is safe to ship in client code by design —
// Supabase protects your actual data with Row Level Security (RLS)
// policies on each table, not by hiding this key.
const SUPABASE_ANON_KEY = 'sb_publishable_7h8nxfTBVRxc15K4oJeZUw_varrbjGZ';

let _supabase = null;
let _loadPromise = null;

export async function getSupabase() {
  if (_supabase) return _supabase;
  if (!_loadPromise) {
    _loadPromise = import('https://esm.sh/@supabase/supabase-js@2').then(({ createClient }) => {
      _supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      });
      return _supabase;
    });
  }
  return _loadPromise;
}

export async function getCurrentUser() {
  try {
    const supabase = await getSupabase();
    const { data: { user } } = await supabase.auth.getUser();
    return user;
  } catch (e) {
    // Offline or CDN unreachable — Cloud Sync just isn't available right now.
    // The rest of the app keeps working locally regardless.
    return null;
  }
}

export async function signInWithGoogle() {
  const supabase = await getSupabase();
  return supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin + window.location.pathname },
  });
}

export async function signOut() {
  const supabase = await getSupabase();
  return supabase.auth.signOut();
}

export function onAuthChange(callback) {
  getSupabase()
    .then((supabase) => {
      supabase.auth.onAuthStateChange((_event, session) => callback(session?.user || null));
    })
    .catch(() => { /* offline at startup — no auth events to listen for yet, that's fine */ });
}
