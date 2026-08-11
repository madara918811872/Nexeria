// sync.js — Cloud backup & restore between local IndexedDB and Supabase
//
// Design note: this is a manual full-replace backup/restore, not a live
// real-time sync. "Backup to Cloud" uploads your current local state and
// replaces whatever was in the cloud. "Restore from Cloud" downloads and
// replaces your current local state. This keeps the mental model simple
// and avoids merge-conflict bugs — it's the same idea as the existing
// Export/Import feature, just automated through Supabase instead of a
// JSON file. Real-time two-way sync is a bigger feature for later.

import { getSupabase } from './supabaseClient.js';
import * as db from './db.js';

const TABLES = ['subjects', 'chapters', 'sessions', 'exams', 'revision_cycles'];

export async function backupToCloud(state) {
  const supabase = await getSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not signed in');
  const userId = user.id;

  // Wipe existing cloud rows for this user, then re-insert current local state.
  for (const table of TABLES) {
    const { error } = await supabase.from(table).delete().eq('user_id', userId);
    if (error) throw error;
  }

  if (state.subjects.length) {
    const rows = state.subjects.map(s => ({
      user_id: userId, local_id: s.id, name: s.name, icon: s.icon, color: s.color,
      total_chapters: s.totalChapters || 0, study_time_ms: s.studyTimeMs || 0,
    }));
    const { error } = await supabase.from('subjects').insert(rows);
    if (error) throw error;
  }

  if (state.chapters.length) {
    const rows = state.chapters.map(c => ({
      user_id: userId, local_id: c.id, subject_local_id: c.subjectId, name: c.name,
      difficulty: c.difficulty, status: c.status, study_time_ms: c.studyTimeMs || 0,
    }));
    const { error } = await supabase.from('chapters').insert(rows);
    if (error) throw error;
  }

  if (state.sessions.length) {
    const rows = state.sessions.map(s => ({
      user_id: userId, local_id: s.id, subject_local_id: s.subjectId, chapter_local_id: s.chapterId,
      subject_name: s.subjectName, chapter_name: s.chapterName, duration_ms: s.durationMs,
      focus_rating: s.focusRating, session_date: s.date,
    }));
    const { error } = await supabase.from('sessions').insert(rows);
    if (error) throw error;
  }

  if (state.exams.length) {
    const rows = state.exams.map(e => ({
      user_id: userId, local_id: e.id, name: e.name, exam_date: e.date, exam_time: e.time || null,
    }));
    const { error } = await supabase.from('exams').insert(rows);
    if (error) throw error;
  }

  if (state.revisionCycles.length) {
    const rows = state.revisionCycles.map(r => ({
      user_id: userId, local_id: r.id, chapter_local_id: r.chapterId, studied_date: r.studiedDate,
      due_date: r.dueDate, completed_date: r.completedDate || null, confidence: r.confidence ?? null,
      notes: r.notes || null,
    }));
    const { error } = await supabase.from('revision_cycles').insert(rows);
    if (error) throw error;
  }

  // Settings / profile as a single upserted row
  const { error: settingsError } = await supabase.from('profile_settings').upsert({
    user_id: userId,
    name: state.settings.name,
    theme: state.settings.theme,
    daily_goal_minutes: state.settings.dailyGoalMinutes,
    current_streak: state.settings.currentStreak,
    longest_streak: state.settings.longestStreak,
    xp: state.settings.xp,
    last_qualifying_date: state.settings.lastQualifyingDate,
    unlocked_badges: state.settings.unlockedBadges || [],
    updated_at: new Date().toISOString(),
  });
  if (settingsError) throw settingsError;

  const now = new Date().toISOString();
  await db.setSetting('lastCloudSync', now);
  return now;
}

export async function restoreFromCloud() {
  const supabase = await getSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not signed in');
  const userId = user.id;

  const [subjectsRes, chaptersRes, sessionsRes, examsRes, cyclesRes, settingsRes] = await Promise.all([
    supabase.from('subjects').select('*').eq('user_id', userId),
    supabase.from('chapters').select('*').eq('user_id', userId),
    supabase.from('sessions').select('*').eq('user_id', userId),
    supabase.from('exams').select('*').eq('user_id', userId),
    supabase.from('revision_cycles').select('*').eq('user_id', userId),
    supabase.from('profile_settings').select('*').eq('user_id', userId).maybeSingle(),
  ]);

  for (const res of [subjectsRes, chaptersRes, sessionsRes, examsRes, cyclesRes, settingsRes]) {
    if (res.error) throw res.error;
  }

  // Wipe local stores, then rebuild from cloud data.
  // subject/chapter local_id values are preserved so relationships stay intact.
  await db.clearStore('subjects');
  await db.clearStore('chapters');
  await db.clearStore('sessions');
  await db.clearStore('exams');
  await db.clearStore('revisionCycles');

  const subjectIdMap = {};
  for (const row of subjectsRes.data || []) {
    const localRecord = {
      name: row.name, icon: row.icon, color: row.color,
      totalChapters: row.total_chapters || 0, studyTimeMs: row.study_time_ms || 0,
      createdAt: row.created_at,
    };
    const newId = await db.put('subjects', localRecord);
    subjectIdMap[row.local_id] = newId;
  }

  const chapterIdMap = {};
  for (const row of chaptersRes.data || []) {
    const localRecord = {
      subjectId: subjectIdMap[row.subject_local_id] ?? row.subject_local_id,
      name: row.name, difficulty: row.difficulty, status: row.status,
      studyTimeMs: row.study_time_ms || 0, createdAt: row.created_at,
    };
    const newId = await db.put('chapters', localRecord);
    chapterIdMap[row.local_id] = newId;
  }

  for (const row of sessionsRes.data || []) {
    await db.put('sessions', {
      subjectId: subjectIdMap[row.subject_local_id] ?? row.subject_local_id,
      chapterId: row.chapter_local_id ? (chapterIdMap[row.chapter_local_id] ?? row.chapter_local_id) : null,
      subjectName: row.subject_name, chapterName: row.chapter_name,
      durationMs: row.duration_ms, focusRating: row.focus_rating,
      date: row.session_date, createdAt: row.created_at,
    });
  }

  for (const row of examsRes.data || []) {
    await db.put('exams', { name: row.name, date: row.exam_date, time: row.exam_time, createdAt: row.created_at });
  }

  for (const row of cyclesRes.data || []) {
    await db.put('revisionCycles', {
      chapterId: chapterIdMap[row.chapter_local_id] ?? row.chapter_local_id,
      studiedDate: row.studied_date, dueDate: row.due_date, completedDate: row.completed_date,
      confidence: row.confidence, notes: row.notes, createdAt: row.created_at,
    });
  }

  if (settingsRes.data) {
    const s = settingsRes.data;
    await db.setSettings({
      name: s.name, theme: s.theme, dailyGoalMinutes: s.daily_goal_minutes,
      currentStreak: s.current_streak, longestStreak: s.longest_streak, xp: s.xp,
      lastQualifyingDate: s.last_qualifying_date, unlockedBadges: s.unlocked_badges || [],
    });
  }

  const now = new Date().toISOString();
  await db.setSetting('lastCloudSync', now);
  return now;
}
