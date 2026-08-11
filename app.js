import * as db from './db.js';
import { signInWithGoogle, signOut, onAuthChange, getCurrentUser } from './supabaseClient.js';
import { backupToCloud, restoreFromCloud } from './sync.js';
import { drawShareCard, canvasToBlob } from './shareCard.js';

let wakeLockRef = null;

// ============ STATE ============
let state = {
  subjects: [],
  chapters: [],
  sessions: [],
  exams: [],
  revisionCycles: [],
  settings: {},
  currentView: 'dashboard',
  currentSubjectId: null,
  timerRunning: false,
  timerStartMs: 0,
  timerElapsedMs: 0,
  timerCurrentSession: null,
  editingChapterId: null,
  revisingChapterId: null,
  revisionConfidence: 3,
};

const ICONS = ['📚', '🔬', '⚗️', '🧬', '🧮', '✏️', '🌍', '🎭', '📖', '🎯'];
const COLORS = ['#5B9CFF', '#FF6B5B', '#4ECB71', '#FFB85C', '#A78BFA', '#EC4899', '#F43F5E', '#06B6D4', '#8B5CF6', '#D946EF'];

// ============ BADGES ============
const BADGE_DEFS = [
  { id: 'first_session', name: 'First Session', icon: '🎬', desc: 'Complete your first study session', check: s => s.sessions.length >= 1 },
  { id: 'first_subject', name: 'First Subject', icon: '📚', desc: 'Add your first subject', check: s => s.subjects.length >= 1 },
  { id: 'first_revision', name: 'First Revision', icon: '🔄', desc: 'Complete your first revision cycle', check: s => s.revisionCycles.some(r => r.completedDate) },
  { id: 'streak_7', name: '7 Day Streak', icon: '🔥', desc: 'Study 7 days in a row', check: s => (s.settings.longestStreak || 0) >= 7 },
  { id: 'streak_30', name: '30 Day Streak', icon: '⚡', desc: 'Study 30 days in a row', check: s => (s.settings.longestStreak || 0) >= 30 },
  { id: 'hours_10', name: '10 Hours', icon: '⏱️', desc: 'Study for 10 total hours', check: s => totalStudyHours(s) >= 10 },
  { id: 'hours_50', name: '50 Hours', icon: '🕐', desc: 'Study for 50 total hours', check: s => totalStudyHours(s) >= 50 },
  { id: 'hours_100', name: '100 Hours', icon: '💯', desc: 'Study for 100 total hours', check: s => totalStudyHours(s) >= 100 },
  { id: 'chapters_10', name: '10 Chapters', icon: '📖', desc: 'Create 10 chapters', check: s => s.chapters.length >= 10 },
  { id: 'confident_revision', name: 'Nailed It', icon: '🌟', desc: 'Complete a revision with full confidence (5 stars)', check: s => s.revisionCycles.some(r => r.confidence === 5) },
  { id: 'revision_regular', name: 'Revision Regular', icon: '🧠', desc: 'Complete 10 revision cycles', check: s => s.revisionCycles.filter(r => r.completedDate).length >= 10 },
  { id: 'revision_master', name: 'Revision Master', icon: '👑', desc: 'Complete 25 revision cycles', check: s => s.revisionCycles.filter(r => r.completedDate).length >= 25 },
];

function totalStudyHours(s) {
  return s.sessions.reduce((sum, sess) => sum + sess.durationMs, 0) / 3600000;
}

function checkBadges(silent) {
  const unlockedIds = state.settings.unlockedBadges || [];
  const newlyUnlocked = [];
  BADGE_DEFS.forEach(b => {
    if (!unlockedIds.includes(b.id) && b.check(state)) {
      unlockedIds.push(b.id);
      newlyUnlocked.push(b);
    }
  });
  if (newlyUnlocked.length) {
    state.settings.unlockedBadges = unlockedIds;
    db.setSetting('unlockedBadges', unlockedIds);
    if (!silent) showBadgeUnlock(newlyUnlocked[0]);
  }
  return newlyUnlocked;
}

function showBadgeUnlock(badge) {
  document.getElementById('badgeUnlockIcon').textContent = badge.icon;
  document.getElementById('badgeUnlockName').textContent = badge.name;
  document.getElementById('badgeUnlockDesc').textContent = badge.desc;
  openModal('badgeUnlockModal');
  fireConfetti();
}

// ============ INIT ============
async function init() {
  await db.openDB();
  state.settings = await db.getSettings();
  state.subjects = await db.getAll('subjects');
  state.chapters = await db.getAll('chapters');
  state.sessions = await db.getAll('sessions');
  state.exams = await db.getAll('exams');
  state.revisionCycles = await db.getAll('revisionCycles');
  
  document.documentElement.setAttribute('data-theme', state.settings.theme || 'dark');
  setupDOM();
  renderDashboard();
  checkBadges(true);
  registerServiceWorker();
  restoreActiveSession();
  initCloudSync();
}

// ============ DOM SETUP ============
function setupDOM() {
  // Nav
  document.querySelectorAll('[data-view]').forEach(el => {
    el.addEventListener('click', () => switchView(el.dataset.view));
    if (el.getAttribute('role') === 'button') {
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          switchView(el.dataset.view);
        }
      });
    }
  });

  // Hamburger
  document.getElementById('hamburgerBtn').addEventListener('click', () => {
    document.querySelector('.sidebar').classList.toggle('open');
    document.getElementById('drawerScrim').classList.toggle('open');
  });
  document.getElementById('drawerScrim').addEventListener('click', () => {
    document.querySelector('.sidebar').classList.remove('open');
    document.getElementById('drawerScrim').classList.remove('open');
  });

  // Theme
  document.getElementById('themeToggle').addEventListener('click', toggleTheme);

  // Dashboard
  document.getElementById('startSessionBtn').addEventListener('click', openStartModal);
  document.getElementById('addSubjectQuickBtn').addEventListener('click', openSubjectModal);
  document.getElementById('viewRevisionsBtn').addEventListener('click', () => switchView('revisions'));
  document.getElementById('bottomStartBtn').addEventListener('click', openStartModal);

  // Subjects
  document.getElementById('addSubjectBtn').addEventListener('click', openSubjectModal);
  setupIconPicker();
  setupColorPicker();
  document.getElementById('saveSubjectBtn').addEventListener('click', saveNewSubject);

  // Share progress card
  setupShareCard();

  // Profile avatar upload
  setupAvatarUpload();

  // Chapters
  document.getElementById('difficultyRow').addEventListener('click', (e) => {
    if (e.target.classList.contains('chip')) {
      document.querySelectorAll('#difficultyRow .chip').forEach(c => c.classList.remove('selected'));
      e.target.classList.add('selected');
    }
  });
  document.getElementById('saveChapterBtn').addEventListener('click', saveNewChapter);
  document.getElementById('deleteChapterBtn').addEventListener('click', () => {
    if (state.editingChapterId) deleteChapter(state.editingChapterId);
  });

  // Sessions
  document.getElementById('confirmStartBtn').addEventListener('click', startSession);
  document.getElementById('pauseResumeBtn').addEventListener('click', toggleTimerPause);
  document.getElementById('finishSessionBtn').addEventListener('click', finishSession);
  document.getElementById('cancelSessionBtn').addEventListener('click', cancelSession);
  setupStarRating();
  document.getElementById('saveSessionBtn').addEventListener('click', saveSession);

  // Revision complete modal
  setupRevisionStarRating();
  document.getElementById('saveRevisionCompleteBtn').addEventListener('click', saveRevisionComplete);

  // Exams
  document.getElementById('addExamBtn').addEventListener('click', openExamModal);
  document.getElementById('saveExamBtn').addEventListener('click', saveNewExam);

  // Calendar
  document.getElementById('prevMonth').addEventListener('click', () => renderCalendar(-1));
  document.getElementById('nextMonth').addEventListener('click', () => renderCalendar(1));

  // Profile — inline name editing
  document.getElementById('editNameBtn').addEventListener('click', () => {
    const nameEl = document.getElementById('profileName');
    const input = document.getElementById('profileNameInput');
    input.value = state.settings.name || 'Student';
    nameEl.style.display = 'none';
    document.getElementById('editNameBtn').style.display = 'none';
    input.style.display = 'block';
    input.focus();
    input.select();
  });
  const saveProfileName = async () => {
    const input = document.getElementById('profileNameInput');
    const newName = input.value.trim() || 'Student';
    await db.setSetting('name', newName);
    state.settings.name = newName;
    input.style.display = 'none';
    document.getElementById('profileName').style.display = '';
    document.getElementById('editNameBtn').style.display = '';
    renderProfileView();
    renderDashboard();
  };
  document.getElementById('profileNameInput').addEventListener('blur', saveProfileName);
  document.getElementById('profileNameInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); document.getElementById('profileNameInput').blur(); }
  });

  // Settings
  document.getElementById('goalChipRow').addEventListener('click', (e) => {
    if (e.target.classList.contains('chip')) {
      document.querySelectorAll('#goalChipRow .chip').forEach(c => c.classList.remove('selected'));
      e.target.classList.add('selected');
      const mins = parseInt(e.target.dataset.mins);
      db.setSetting('dailyGoalMinutes', mins);
      state.settings.dailyGoalMinutes = mins;
      renderDashboard();
    }
  });
  document.getElementById('themeChipRow').addEventListener('click', (e) => {
    if (e.target.classList.contains('chip')) {
      document.querySelectorAll('#themeChipRow .chip').forEach(c => c.classList.remove('selected'));
      e.target.classList.add('selected');
      toggleTheme(e.target.dataset.theme);
    }
  });
  document.getElementById('exportDataBtn').addEventListener('click', exportData);
  document.getElementById('resetDataBtn').addEventListener('click', resetAllData);
  document.getElementById('importDataBtn').addEventListener('click', () => document.getElementById('importFileInput').click());
  document.getElementById('importFileInput').addEventListener('change', importData);

  // Notification toggles
  document.getElementById('notifToggle').addEventListener('change', async (e) => {
    if (e.target.checked && 'Notification' in window) {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        e.target.checked = false;
        showToast('Notifications blocked by browser');
        return;
      }
    }
    await db.setSetting('notifEnabled', e.target.checked);
    state.settings.notifEnabled = e.target.checked;
  });
  ['notifRevisionToggle', 'notifGoalToggle', 'notifExamToggle', 'timerSoundToggle', 'wakeLockToggle'].forEach(id => {
    document.getElementById(id).addEventListener('change', async (e) => {
      await db.setSetting(id, e.target.checked);
      state.settings[id] = e.target.checked;
    });
  });

  // Modal close
  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', (e) => closeModal(e.target.dataset.close));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-scrim.open').forEach(m => m.classList.remove('open'));
    }
  });

  // ============ V3: FAQ ACCORDION ============
  document.querySelectorAll('.accordion-head').forEach(head => {
    head.addEventListener('click', () => {
      head.parentElement.classList.toggle('open');
    });
  });

  // ============ V3: CONTACT PAGE ============
  document.querySelectorAll('[data-copy]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const text = btn.dataset.copy;
      try {
        await navigator.clipboard.writeText(text);
        showToast(`✓ Copied "${text}"`);
      } catch (e) {
        showToast('Could not copy — please copy manually');
      }
    });
  });

  document.getElementById('sendContactBtn').addEventListener('click', () => {
    const name = document.getElementById('contactName').value.trim();
    const email = document.getElementById('contactEmailInput').value.trim();
    const subject = document.getElementById('contactSubject').value.trim();
    const message = document.getElementById('contactMessage').value.trim();

    if (!name || !email || !subject || !message) {
      showToast('Please fill in all fields');
      return;
    }
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailPattern.test(email)) {
      showToast('Please enter a valid email');
      return;
    }

    // No backend yet — validate and confirm locally, as specified.
    document.getElementById('contactName').value = '';
    document.getElementById('contactEmailInput').value = '';
    document.getElementById('contactSubject').value = '';
    document.getElementById('contactMessage').value = '';
    showToast('✓ Message sent! We\'ll get back to you soon.');
  });

  // ============ V3: FEEDBACK PAGE ============
  let feedbackRating = 0;
  document.getElementById('feedbackStars').querySelectorAll('span').forEach(star => {
    star.addEventListener('click', () => {
      feedbackRating = parseInt(star.dataset.v);
      document.getElementById('feedbackStars').querySelectorAll('span').forEach(s => {
        s.classList.toggle('on', parseInt(s.dataset.v) <= feedbackRating);
      });
    });
  });

  document.getElementById('feedbackCategoryRow').addEventListener('click', (e) => {
    if (e.target.classList.contains('chip')) {
      document.querySelectorAll('#feedbackCategoryRow .chip').forEach(c => c.classList.remove('selected'));
      e.target.classList.add('selected');
    }
  });

  document.getElementById('submitFeedbackBtn').addEventListener('click', async () => {
    const category = document.querySelector('#feedbackCategoryRow .selected')?.dataset.cat || 'Other';
    const message = document.getElementById('feedbackMessage').value.trim();

    if (!feedbackRating && !message) {
      showToast('Add a rating or a message first');
      return;
    }

    await db.put('feedback', {
      rating: feedbackRating || null,
      category,
      message,
      createdAt: new Date().toISOString(),
    });

    // Reset form
    feedbackRating = 0;
    document.getElementById('feedbackStars').querySelectorAll('span').forEach(s => s.classList.remove('on'));
    document.querySelectorAll('#feedbackCategoryRow .chip').forEach(c => c.classList.remove('selected'));
    document.getElementById('feedbackMessage').value = '';

    showToast('✓ Thanks for the feedback!');
  });
}

// ============ NAVIGATION ============
function switchView(view) {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.getElementById(`view-${view}`).classList.add('active');

  document.querySelectorAll('[data-view]').forEach(el => { el.classList.remove('active'); el.removeAttribute('aria-current'); });
  document.querySelectorAll(`[data-view="${view}"]`).forEach(el => { el.classList.add('active'); el.setAttribute('aria-current', 'page'); });

  document.querySelector('.sidebar').classList.remove('open');
  document.getElementById('drawerScrim').classList.remove('open');

  const titles = {
    dashboard: 'Dashboard', subjects: 'Subjects & Chapters', revisions: 'Revisions Due',
    exams: 'Exams', calendar: 'Calendar', analytics: 'Analytics', profile: 'Profile', settings: 'Settings',
    about: 'About', contact: 'Contact', privacy: 'Privacy Policy', terms: 'Terms & Conditions',
    faq: 'FAQ', feedback: 'Feedback', whatsnew: "What's New", appinfo: 'App Information',
  };
  document.getElementById('topbarTitle').textContent = titles[view] || 'Nexeria';

  state.currentView = view;
  
  if (view !== 'dashboard' && examCountdownInterval) {
    clearInterval(examCountdownInterval);
    examCountdownInterval = null;
  }

  if (view === 'dashboard') renderDashboard();
  else if (view === 'subjects') renderSubjectsView();
  else if (view === 'revisions') renderRevisionsView();
  else if (view === 'exams') renderExamsView();
  else if (view === 'calendar') renderCalendar(0);
  else if (view === 'analytics') renderAnalyticsView();
  else if (view === 'profile') renderProfileView();
  else if (view === 'settings') renderSettingsView();
}

// ============ THEME ============
async function toggleTheme(theme) {
  if (typeof theme === 'string') {
    state.settings.theme = theme;
  } else {
    state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
  }
  document.documentElement.setAttribute('data-theme', state.settings.theme);
  await db.setSetting('theme', state.settings.theme);
}

// ============ DASHBOARD ============
function renderDashboard() {
  renderExamBanner();
  updateGreeting();
  updateDatePill();
  updateProgressRing();
  updateDueRevisions();
  updateStreakXp();
  updateOverview();
  renderRecentSessions();
}

// ============ EXAM COUNTDOWN BANNER (dashboard top) ============
let examCountdownInterval = null;

function renderExamBanner() {
  const banner = document.getElementById('examBanner');
  const now = new Date();

  const upcoming = state.exams
    .filter(e => new Date(`${e.date}T${e.time || '23:59'}`) > now)
    .sort((a, b) => new Date(`${a.date}T${a.time || '23:59'}`) - new Date(`${b.date}T${b.time || '23:59'}`));

  if (examCountdownInterval) clearInterval(examCountdownInterval);

  if (!upcoming.length) {
    banner.style.display = 'none';
    return;
  }

  const exam = upcoming[0];
  const examTime = new Date(`${exam.date}T${exam.time || '23:59'}`);

  banner.style.display = 'flex';
  document.getElementById('examBannerName').textContent = exam.name;
  document.getElementById('examBannerDate').textContent = examTime.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) + (exam.time ? ` at ${exam.time}` : '');

  function tick() {
    const diff = examTime - Date.now();
    if (diff <= 0) {
      clearInterval(examCountdownInterval);
      renderExamBanner();
      return;
    }
    const days = Math.floor(diff / 86400000);
    const hours = Math.floor((diff % 86400000) / 3600000);
    const mins = Math.floor((diff % 3600000) / 60000);
    const secs = Math.floor((diff % 60000) / 1000);

    document.getElementById('ecDays').textContent = days;
    document.getElementById('ecHours').textContent = String(hours).padStart(2, '0');
    document.getElementById('ecMins').textContent = String(mins).padStart(2, '0');
    document.getElementById('ecSecs').textContent = String(secs).padStart(2, '0');

    banner.classList.toggle('urgent', days < 3);
  }

  tick();
  examCountdownInterval = setInterval(tick, 1000);
}

function updateGreeting() {
  const hour = new Date().getHours();
  let text = 'Good night';
  if (hour >= 5 && hour < 12) text = 'Good morning';
  else if (hour >= 12 && hour < 17) text = 'Good afternoon';
  else if (hour >= 17 && hour < 21) text = 'Good evening';
  // else (21:00–4:59) stays 'Good night' — covers late-night study sessions correctly

  const name = state.settings.name || 'there';
  document.getElementById('greetText').textContent = `${text}, ${name}! 👋`;
}

function updateDatePill() {
  const opts = { weekday: 'short', month: 'short', day: 'numeric' };
  document.getElementById('dateToday').textContent = new Date().toLocaleDateString('en-US', opts);
}

function updateProgressRing() {
  const goal = state.settings.dailyGoalMinutes || 60;
  const todayMs = getTodayStudyMs();
  const todayMins = Math.floor(todayMs / 60000);
  const pct = Math.min(100, Math.round((todayMins / goal) * 100));
  const circumference = 2 * Math.PI * 52;
  const offset = circumference * (1 - pct / 100);

  document.getElementById('goalRing').style.strokeDashoffset = offset;
  document.getElementById('goalPercent').textContent = `${pct}%`;
  document.getElementById('todayTime').textContent = formatMinutes(todayMins);
  document.getElementById('sessionsToday').textContent = countTodaySessions();

  if (pct >= 100) {
    const today = new Date().toISOString().split('T')[0];
    if (state.settings.dailyGoalCelebratedDate !== today) {
      state.settings.dailyGoalCelebratedDate = today;
      db.setSetting('dailyGoalCelebratedDate', today);
      state.settings.xp = (state.settings.xp || 0) + 50;
      db.setSetting('xp', state.settings.xp);
      fireConfetti();
      showToast('🎉 Daily goal complete! +50 XP');
    }
  }
}

function updateStreakXp() {
  const xp = state.settings.xp || 0;
  const level = getLevel(xp);
  const xpForLevel = getXpForLevel(level);
  const xpForNext = getXpForLevel(level + 1);
  const progress = xp - xpForLevel;
  const needed = xpForNext - xpForLevel;
  const pct = (progress / needed) * 100;

  document.getElementById('curStreak').textContent = state.settings.currentStreak || 0;
  document.getElementById('totalXp').textContent = xp;
  document.getElementById('xpFill').style.width = `${pct}%`;
  document.getElementById('levelName').textContent = `${getLevelName(level)} · Lv ${level}`;
  document.getElementById('xpToNext').textContent = `${progress}/${needed}`;
  document.getElementById('sbLevelNum').textContent = `Lv ${level}`;
  document.getElementById('sbLevelFill').style.width = `${pct}%`;
}

function updateOverview() {
  document.getElementById('totalSubjects').textContent = state.subjects.length;
  document.getElementById('totalChapters').textContent = state.chapters.length;
  
  const today = new Date().toISOString().split('T')[0];
  const due = state.revisionCycles.filter(r => r.dueDate === today).length;
  document.getElementById('dueRevisions').textContent = due;
}

function updateDueRevisions() {
  const today = new Date().toISOString().split('T')[0];
  const due = state.revisionCycles.filter(r => r.dueDate <= today && !r.completedDate);
  
  const list = document.getElementById('dueRevisionsList');
  if (!due.length) {
    list.innerHTML = '<div class="list-empty">All caught up!</div>';
    return;
  }

  list.innerHTML = due.slice(0, 5).map(r => {
    const ch = state.chapters.find(c => c.id === r.chapterId);
    const subj = state.subjects.find(s => s.id === ch?.subjectId);
    return `
      <div class="session-row" style="cursor:pointer;" onclick="reviseChapter(${r.chapterId})">
        <div class="session-ic" style="background:${subj?.color || '#4F8EFF'}44;">${subj?.icon || '📚'}</div>
        <div class="session-mid">
          <b>${ch?.name}</b>
          <small>${subj?.name} · Due ${r.daysUntilDue === 0 ? 'Today' : r.daysUntilDue === -1 ? 'Overdue' : 'in ' + -r.daysUntilDue + 'd'}</small>
        </div>
        <div class="session-right" style="color:var(--warning);">🔄</div>
      </div>
    `;
  }).join('');
}

function renderRecentSessions() {
  const list = document.getElementById('recentSessionsList');
  const recent = state.sessions.slice(-5).reverse();
  if (!recent.length) {
    list.innerHTML = '<div class="list-empty">No sessions yet.</div>';
    return;
  }
  list.innerHTML = recent.map(s => `
    <div class="session-row">
      <div class="session-ic" style="background:${s.subjectColor || '#4F8EFF'}44;">${s.subjectIcon || '📚'}</div>
      <div class="session-mid">
        <b>${s.subjectName || 'Study'}</b>
        <small>${s.date} · ${formatMinutes(Math.round(s.durationMs / 60000))}</small>
      </div>
      <div class="session-right">★${s.focusRating}</div>
    </div>
  `).join('');
}

// ============ SUBJECTS ============
async function openSubjectModal() {
  document.getElementById('newSubjectName').value = '';
  resetIconPicker();
  resetColorPicker();
  openModal('subjectModal');
}

function setupIconPicker() {
  const picker = document.getElementById('iconPicker');
  picker.innerHTML = ICONS.map(ic => `<button class="icon-opt" data-ic="${ic}">${ic}</button>`).join('');
  picker.addEventListener('click', (e) => {
    if (e.target.classList.contains('icon-opt')) {
      picker.querySelectorAll('.icon-opt').forEach(o => o.classList.remove('selected'));
      e.target.classList.add('selected');
    }
  });
  resetIconPicker();
}

function resetIconPicker() {
  document.getElementById('iconPicker').querySelector('.icon-opt').classList.add('selected');
}

function setupColorPicker() {
  const picker = document.getElementById('colorPicker');
  picker.innerHTML = COLORS.map(col => `<button class="color-opt" data-col="${col}" style="background:${col};"></button>`).join('');
  picker.addEventListener('click', (e) => {
    if (e.target.classList.contains('color-opt')) {
      picker.querySelectorAll('.color-opt').forEach(o => o.classList.remove('selected'));
      e.target.classList.add('selected');
    }
  });
  resetColorPicker();
}

function resetColorPicker() {
  document.getElementById('colorPicker').querySelector('.color-opt').classList.add('selected');
}

async function saveNewSubject() {
  const name = document.getElementById('newSubjectName').value.trim();
  if (!name) {
    showToast('Enter subject name');
    return;
  }
  const icon = document.querySelector('#iconPicker .selected').dataset.ic;
  const color = document.querySelector('#colorPicker .selected').dataset.col;

  const subject = { name, icon, color, createdAt: new Date().toISOString(), totalChapters: 0, studyTimeMs: 0 };
  const id = await db.put('subjects', subject);
  subject.id = id;
  state.subjects.push(subject);
  showToast(`✓ ${name} added`);
  closeModal('subjectModal');
  renderSubjectsView();
}

function renderSubjectsView() {
  const rail = document.getElementById('subjectRail');
  const pane = document.getElementById('chapterPane');

  if (!state.subjects.length) {
    rail.innerHTML = '<div class="empty-state"><p>No subjects.</p></div>';
    pane.innerHTML = '<div class="empty-state"><div class="empty-emoji">📚</div><p>Create your first subject.</p></div>';
    return;
  }

  const activeId = state.currentSubjectId || state.subjects[0].id;
  state.currentSubjectId = activeId;

  rail.innerHTML = state.subjects.map(s => `
    <div class="subject-chip ${s.id === activeId ? 'active' : ''}" data-id="${s.id}">
      <div class="sc-ic" style="background:${s.color}44;">${s.icon}</div>
      <div>
        <b>${s.name}</b>
        <small>${s.totalChapters || 0} chapters</small>
      </div>
    </div>
  `).join('');

  rail.querySelectorAll('.subject-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      state.currentSubjectId = parseInt(chip.dataset.id);
      renderSubjectsView();
    });
  });

  const active = state.subjects.find(s => s.id === activeId);
  const subChaps = state.chapters.filter(c => c.subjectId === activeId);

  if (!subChaps.length) {
    pane.innerHTML = `
      <div class="chapter-head">
        <h2>${active.name}</h2>
        <button class="qa-btn primary sm" data-add-chapter><span>+</span>Add Chapter</button>
      </div>
      <div class="empty-state"><p>No chapters. Create your first one.</p></div>
    `;
  } else {
    pane.innerHTML = `
      <div class="chapter-head">
        <h2>${active.name}</h2>
        <button class="qa-btn primary sm" data-add-chapter><span>+</span>Add Chapter</button>
      </div>
      ${subChaps.map(c => {
        const mastery = calculateMastery(c);
        return `
          <div class="chapter-card">
            <div class="cc-ic" style="background:${active.color}22; cursor:pointer;" onclick="openRevisionCompleteModal(${c.id})">📖</div>
            <div class="chapter-mid" style="cursor:pointer;" onclick="openRevisionCompleteModal(${c.id})">
              <b>${c.name}</b>
              <small>${c.difficulty} · ${formatMinutes(Math.round((c.studyTimeMs || 0) / 60000))} studied</small>
            </div>
            <div class="chapter-info">
              <div class="mastery-bar"><div class="mastery-bar-fill" style="width:${mastery}%"></div></div>
              <span style="font-size:11px; color:var(--text-dim);">${Math.round(mastery)}%</span>
            </div>
            <div class="chapter-actions">
              <button class="icon-mini" aria-label="Edit chapter" onclick="event.stopPropagation(); openEditChapterModal(${c.id})">✎</button>
              <button class="icon-mini danger" aria-label="Delete chapter" onclick="event.stopPropagation(); deleteChapter(${c.id})">🗑</button>
            </div>
          </div>
        `;
      }).join('')}
    `;
  }

  pane.querySelectorAll('[data-add-chapter]').forEach(btn => {
    btn.addEventListener('click', openChapterModal);
  });
}

async function openChapterModal() {
  if (!state.currentSubjectId) {
    showToast('Select a subject first');
    return;
  }
  state.editingChapterId = null;
  document.getElementById('chapterModalTitle').textContent = 'New Chapter';
  document.getElementById('newChapterName').value = '';
  document.querySelectorAll('#difficultyRow .chip').forEach(c => c.classList.remove('selected'));
  document.querySelector('#difficultyRow .chip').classList.add('selected');
  document.getElementById('saveChapterBtn').textContent = 'Add Chapter';
  document.getElementById('deleteChapterBtn').style.display = 'none';
  openModal('chapterModal');
}

async function openEditChapterModal(chapterId) {
  const chapter = state.chapters.find(c => c.id === chapterId);
  if (!chapter) return;
  state.editingChapterId = chapterId;
  document.getElementById('chapterModalTitle').textContent = 'Edit Chapter';
  document.getElementById('newChapterName').value = chapter.name;
  document.querySelectorAll('#difficultyRow .chip').forEach(c => c.classList.toggle('selected', c.dataset.diff === chapter.difficulty));
  document.getElementById('saveChapterBtn').textContent = 'Save Changes';
  document.getElementById('deleteChapterBtn').style.display = 'block';
  openModal('chapterModal');
}

async function saveNewChapter() {
  const name = document.getElementById('newChapterName').value.trim();
  if (!name) {
    showToast('Enter chapter name');
    return;
  }
  const diff = document.querySelector('#difficultyRow .selected')?.dataset.diff || 'Medium';

  if (state.editingChapterId) {
    // Edit existing chapter
    const chapter = state.chapters.find(c => c.id === state.editingChapterId);
    if (chapter) {
      chapter.name = name;
      chapter.difficulty = diff;
      await db.put('chapters', chapter);
      showToast(`✓ ${name} updated`);
    }
    state.editingChapterId = null;
  } else {
    // Create new chapter
    const chapter = {
      subjectId: state.currentSubjectId,
      name, difficulty: diff, status: 'notstarted',
      studyTimeMs: 0, createdAt: new Date().toISOString(),
    };

    const id = await db.put('chapters', chapter);
    chapter.id = id;
    state.chapters.push(chapter);

    const subject = state.subjects.find(s => s.id === state.currentSubjectId);
    if (subject) {
      subject.totalChapters = (subject.totalChapters || 0) + 1;
      await db.put('subjects', subject);
    }
    showToast(`✓ ${name} added`);
  }

  closeModal('chapterModal');
  renderSubjectsView();
}

async function deleteChapter(chapterId) {
  const chapter = state.chapters.find(c => c.id === chapterId);
  if (!chapter) return;
  if (!confirm(`Delete "${chapter.name}"? This also removes its revision schedule.`)) return;

  await db.del('chapters', chapterId);
  state.chapters = state.chapters.filter(c => c.id !== chapterId);

  // Clean up related revision cycles
  const relatedCycles = state.revisionCycles.filter(r => r.chapterId === chapterId);
  for (const rc of relatedCycles) await db.del('revisionCycles', rc.id);
  state.revisionCycles = state.revisionCycles.filter(r => r.chapterId !== chapterId);

  // Update subject chapter count
  const subject = state.subjects.find(s => s.id === chapter.subjectId);
  if (subject) {
    subject.totalChapters = Math.max(0, (subject.totalChapters || 1) - 1);
    await db.put('subjects', subject);
  }

  closeModal('chapterModal');
  showToast(`✓ ${chapter.name} deleted`);
  renderSubjectsView();
}

// ============ SOUND ============
function playBeep() {
  if (state.settings.timerSoundToggle === false) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch (e) { /* audio unsupported, fail silently */ }
}

// ============ WAKE LOCK ============
async function requestWakeLock() {
  if (!state.settings.wakeLockToggle) return;
  if (!('wakeLock' in navigator)) return;
  try {
    wakeLockRef = await navigator.wakeLock.request('screen');
    wakeLockRef.addEventListener('release', () => { wakeLockRef = null; });
  } catch (err) {
    // Permission denied or unsupported — fail silently, timer still works via timestamps
    wakeLockRef = null;
  }
}

async function releaseWakeLock() {
  if (wakeLockRef) {
    try { await wakeLockRef.release(); } catch (e) { /* already released */ }
    wakeLockRef = null;
  }
}

// Re-acquire wake lock if tab becomes visible again mid-session (browsers auto-release on hide)
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && state.timerRunning && state.settings.wakeLockToggle && !wakeLockRef) {
    await requestWakeLock();
  }
});

// ============ ACTIVE SESSION PERSISTENCE (survives app close/kill) ============
// localStorage is disk-backed and survives the browser/PWA process being
// killed in the background — unlike plain JS variables, which are wiped
// the moment the tab/app process is terminated by the OS.
const ACTIVE_SESSION_KEY = 'revault_active_session';

function persistActiveSession() {
  const record = {
    session: state.timerCurrentSession,
    startMs: state.timerStartMs,
    elapsedMs: state.timerElapsedMs,
    running: state.timerRunning,
  };
  try {
    localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(record));
  } catch (e) { /* storage unavailable — timer still works for this tab session */ }
}

function clearActiveSession() {
  try { localStorage.removeItem(ACTIVE_SESSION_KEY); } catch (e) { /* ignore */ }
}

function restoreActiveSession() {
  let raw;
  try { raw = localStorage.getItem(ACTIVE_SESSION_KEY); } catch (e) { return false; }
  if (!raw) return false;

  let record;
  try { record = JSON.parse(raw); } catch (e) { clearActiveSession(); return false; }
  if (!record || !record.session) return false;

  state.timerCurrentSession = record.session;
  state.timerRunning = record.running;
  state.timerElapsedMs = record.elapsedMs;
  // If it was running when we lost focus, keep the same startMs so elapsed
  // time correctly includes every second that passed while the app was closed.
  state.timerStartMs = record.running ? record.startMs : Date.now();

  openModal('timerModal');
  updateTimerDisplay();
  document.getElementById('pauseResumeBtn').textContent = state.timerRunning ? 'Pause' : 'Resume';
  document.getElementById('timerStatus') && (document.getElementById('timerStatus').textContent = state.timerRunning ? 'Running' : 'Paused');
  if (state.timerRunning) requestWakeLock();

  const interval = setInterval(() => {
    if (state.timerRunning) updateTimerDisplay();
    if (!state.timerRunning) clearInterval(interval);
  }, 500);

  showToast('⏱ Resumed your session — it kept counting while you were away');
  return true;
}

// ============ SESSIONS ============
async function openStartModal() {
  const subjectSelect = document.getElementById('sessSubjectSelect');
  subjectSelect.innerHTML = '<option value="">— Select subject —</option>' +
    state.subjects.map(s => `<option value="${s.id}">${s.name}</option>`).join('');

  subjectSelect.addEventListener('change', () => {
    const subId = parseInt(subjectSelect.value);
    const chaps = state.chapters.filter(c => c.subjectId === subId);
    document.getElementById('sessChapterSelect').innerHTML =
      '<option value="">— No specific chapter —</option>' +
      chaps.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
  });

  document.getElementById('sessGoal').value = '';
  openModal('startModal');
}

async function startSession() {
  const subId = parseInt(document.getElementById('sessSubjectSelect').value);
  const chapId = document.getElementById('sessChapterSelect').value ? parseInt(document.getElementById('sessChapterSelect').value) : null;
  const goal = document.getElementById('sessGoal').value;

  if (!subId) {
    showToast('Select a subject');
    return;
  }

  const subject = state.subjects.find(s => s.id === subId);
  const chapter = chapId ? state.chapters.find(c => c.id === chapId) : null;

  state.timerCurrentSession = { subjectId: subId, subjectName: subject.name, subjectIcon: subject.icon, subjectColor: subject.color, chapterId: chapId, chapterName: chapter?.name || null, goal };
  state.timerRunning = true;
  state.timerStartMs = Date.now();
  state.timerElapsedMs = 0;
  persistActiveSession();

  closeModal('startModal');
  openModal('timerModal');
  updateTimerDisplay();
  requestWakeLock();
  const interval = setInterval(() => {
    if (state.timerRunning) updateTimerDisplay();
    if (!state.timerRunning) clearInterval(interval);
  }, 500);
}

function updateTimerDisplay() {
  const now = Date.now();
  const elapsed = now - state.timerStartMs + state.timerElapsedMs;
  const secs = Math.floor(elapsed / 1000);
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  document.getElementById('timerDisplay').textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  document.getElementById('timerSubjectLabel').textContent = `${state.timerCurrentSession.subjectName}${state.timerCurrentSession.chapterName ? ' · ' + state.timerCurrentSession.chapterName : ''}`;
}

function toggleTimerPause() {
  state.timerRunning = !state.timerRunning;
  if (state.timerRunning) {
    state.timerStartMs = Date.now();
    document.getElementById('pauseResumeBtn').textContent = 'Pause';
    requestWakeLock();
  } else {
    state.timerElapsedMs += Date.now() - state.timerStartMs;
    document.getElementById('pauseResumeBtn').textContent = 'Resume';
    releaseWakeLock();
  }
  persistActiveSession();
}

function cancelSession() {
  state.timerRunning = false;
  closeModal('timerModal');
  releaseWakeLock();
  clearActiveSession();
  showToast('Session cancelled');
}

async function finishSession() {
  const elapsed = state.timerElapsedMs + (Date.now() - state.timerStartMs);
  const mins = elapsed / 60000;

  if (mins < 1) {
    showToast('Session too short (≥1 minute)');
    return;
  }

  state.timerRunning = false;
  state.timerElapsedMs = elapsed;

  const baseXp = 20 + Math.round(mins / 5);
  document.getElementById('sumTime').textContent = formatMinutes(Math.round(mins));
  document.getElementById('sumXp').textContent = `+${baseXp}`;
  document.getElementById('focusStars').querySelectorAll('span').forEach(s => {
    s.classList.remove('on');
    if (parseInt(s.dataset.v) <= 3) s.classList.add('on');
  });

  closeModal('timerModal');
  openModal('summaryModal');
  releaseWakeLock();
  clearActiveSession();
  playBeep();
}

function setupStarRating() {
  const stars = document.getElementById('focusStars').querySelectorAll('span');
  stars.forEach((star) => {
    star.addEventListener('click', () => {
      const rating = parseInt(star.dataset.v);
      state.timerCurrentSession.focusRating = rating;
      stars.forEach((s, j) => {
        s.classList.toggle('on', parseInt(s.dataset.v) <= rating);
      });
    });
  });
}

async function saveSession() {
  const elapsed = state.timerElapsedMs;
  const mins = elapsed / 60000;
  const baseXp = 20 + Math.round(mins / 5);

  const session = {
    ...state.timerCurrentSession,
    durationMs: elapsed,
    focusRating: state.timerCurrentSession.focusRating || 3,
    date: new Date().toISOString().split('T')[0],
    createdAt: new Date().toISOString(),
  };

  const id = await db.put('sessions', session);
  session.id = id;
  state.sessions.push(session);

  // Update subject
  if (session.subjectId) {
    const subject = state.subjects.find(s => s.id === session.subjectId);
    if (subject) {
      subject.studyTimeMs = (subject.studyTimeMs || 0) + elapsed;
      await db.put('subjects', subject);
    }
  }

  // Update chapter & create 21-day cycle
  if (session.chapterId) {
    const chapter = state.chapters.find(c => c.id === session.chapterId);
    if (chapter) {
      chapter.studyTimeMs = (chapter.studyTimeMs || 0) + elapsed;
      if (!chapter.status || chapter.status === 'notstarted') chapter.status = 'studying';
      await db.put('chapters', chapter);

      // Create revision cycle if not exists
      const existing = state.revisionCycles.find(r => r.chapterId === chapter.id && !r.completedDate);
      if (!existing) {
        const studiedDate = new Date();
        const dueDate = new Date(studiedDate.getTime() + 21 * 86400000);
        const revCycle = {
          chapterId: chapter.id, studiedDate: studiedDate.toISOString().split('T')[0],
          dueDate: dueDate.toISOString().split('T')[0], daysUntilDue: 21, completedDate: null, createdAt: new Date().toISOString(),
        };
        const cycleId = await db.put('revisionCycles', revCycle);
        revCycle.id = cycleId;
        state.revisionCycles.push(revCycle);
      }
    }
  }

  // Award XP & update streaks
  state.settings.xp = (state.settings.xp || 0) + baseXp;
  await db.setSetting('xp', state.settings.xp);

  if (mins >= 15) {
    const today = new Date().toISOString().split('T')[0];
    const lastDate = state.settings.lastQualifyingDate;
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = yesterday.toISOString().split('T')[0];

    if (lastDate !== today) {
      if (lastDate === yesterdayStr) {
        state.settings.currentStreak = (state.settings.currentStreak || 0) + 1;
      } else {
        state.settings.currentStreak = 1;
      }
      state.settings.longestStreak = Math.max(state.settings.longestStreak || 0, state.settings.currentStreak);
      state.settings.lastQualifyingDate = today;

      await db.setSetting('currentStreak', state.settings.currentStreak);
      await db.setSetting('longestStreak', state.settings.longestStreak);
      await db.setSetting('lastQualifyingDate', today);
    }
  }

  closeModal('summaryModal');
  state.timerCurrentSession = null;
  renderDashboard();
  checkBadges();
  showToast(`✓ Session saved (+${baseXp} XP)`);
}

// ============ REVISIONS (21-DAY CYCLE) ============
function renderRevisionsView() {
  const today = new Date().toISOString().split('T')[0];
  const due = state.revisionCycles.filter(r => r.dueDate <= today && !r.completedDate);

  const list = document.getElementById('revisionsList');
  if (!due.length) {
    list.innerHTML = '<div class="list-empty">No revisions due.</div>';
    return;
  }

  list.innerHTML = due.map(r => {
    const ch = state.chapters.find(c => c.id === r.chapterId);
    const subj = state.subjects.find(s => s.id === ch?.subjectId);
    return `
      <div class="chapter-card" onclick="openRevisionCompleteModal(${r.chapterId})">
        <div class="cc-ic" style="background:${subj?.color || '#4F8EFF'}22;">🔄</div>
        <div class="chapter-mid">
          <b>${ch?.name}</b>
          <small>${subj?.name} · Due ${r.daysUntilDue === 0 ? 'Today' : r.daysUntilDue < 0 ? 'Overdue' : 'in ' + r.daysUntilDue + 'd'}</small>
        </div>
      </div>
    `;
  }).join('');
}

function reviseChapter(chapterId) {
  openRevisionCompleteModal(chapterId);
}

function openRevisionCompleteModal(chapterId) {
  const chapter = state.chapters.find(c => c.id === chapterId);
  if (!chapter) return;
  const subject = state.subjects.find(s => s.id === chapter.subjectId);

  state.revisingChapterId = chapterId;
  document.getElementById('revisionChapterLabel').textContent = `${chapter.name}${subject ? ' · ' + subject.name : ''}`;
  document.getElementById('revStruggleNotes').value = '';
  document.getElementById('revConfidenceStars').querySelectorAll('span').forEach(s => {
    s.classList.remove('on');
    if (parseInt(s.dataset.v) <= 3) s.classList.add('on');
  });
  state.revisionConfidence = 3;

  openModal('revisionCompleteModal');
}

function setupRevisionStarRating() {
  const stars = document.getElementById('revConfidenceStars').querySelectorAll('span');
  stars.forEach((star) => {
    star.addEventListener('click', () => {
      const rating = parseInt(star.dataset.v);
      state.revisionConfidence = rating;
      stars.forEach((s) => s.classList.toggle('on', parseInt(s.dataset.v) <= rating));
    });
  });
}

async function saveRevisionComplete() {
  const chapterId = state.revisingChapterId;
  const chapter = state.chapters.find(c => c.id === chapterId);
  if (!chapter) return;

  const confidence = state.revisionConfidence || 3;
  const notes = document.getElementById('revStruggleNotes').value;
  const today = new Date().toISOString().split('T')[0];

  // Close out the current open cycle (if any)
  const cycle = state.revisionCycles.find(r => r.chapterId === chapterId && !r.completedDate);
  if (cycle) {
    cycle.completedDate = today;
    cycle.confidence = confidence;
    cycle.notes = notes;
    await db.put('revisionCycles', cycle);
  }

  // Start the next 21-day cycle — this repeats forever
  const dueDate = new Date(Date.now() + 21 * 86400000);
  const nextCycle = {
    chapterId, studiedDate: today, dueDate: dueDate.toISOString().split('T')[0],
    daysUntilDue: 21, completedDate: null, createdAt: new Date().toISOString(),
  };
  const id = await db.put('revisionCycles', nextCycle);
  nextCycle.id = id;
  state.revisionCycles.push(nextCycle);

  // Update chapter status based on self-reported confidence
  chapter.status = confidence >= 4 ? 'mastered' : 'revised';
  await db.put('chapters', chapter);

  // Award XP for showing up to revise, regardless of confidence
  const xpAward = 30 + confidence * 2;
  state.settings.xp = (state.settings.xp || 0) + xpAward;
  await db.setSetting('xp', state.settings.xp);

  closeModal('revisionCompleteModal');
  showToast(`✓ Revision complete (+${xpAward} XP) — next cycle in 21 days`);
  state.revisingChapterId = null;
  renderDashboard();
  checkBadges();
}

// ============ EXAMS ============
function renderExamsView() {
  const list = document.getElementById('examsList');
  if (!state.exams.length) {
    list.innerHTML = '<div class="list-empty">No exams yet.</div>';
    return;
  }

  const sorted = [...state.exams].sort((a, b) => new Date(a.date) - new Date(b.date));
  list.innerHTML = sorted.map(e => {
    const daysUntil = Math.ceil((new Date(e.date) - new Date()) / 86400000);
    return `
      <div class="chapter-card">
        <div class="cc-ic" style="background:rgba(245,158,11,0.2);">📝</div>
        <div class="chapter-mid">
          <b>${e.name}</b>
          <small>${e.date}${e.time ? ' at ' + e.time : ''}</small>
        </div>
        <div class="session-right" style="color:${daysUntil < 0 ? 'var(--danger)' : daysUntil < 7 ? 'var(--warning)' : 'var(--success)'};">
          ${daysUntil < 0 ? 'Passed' : daysUntil + 'd'}
        </div>
      </div>
    `;
  }).join('');
}

async function openExamModal() {
  document.getElementById('newExamName').value = '';
  document.getElementById('newExamDate').value = '';
  document.getElementById('newExamTime').value = '';
  openModal('examModal');
}

async function saveNewExam() {
  const name = document.getElementById('newExamName').value.trim();
  const date = document.getElementById('newExamDate').value;
  const time = document.getElementById('newExamTime').value;

  if (!name || !date) {
    showToast('Enter exam name and date');
    return;
  }

  const exam = { name, date, time, createdAt: new Date().toISOString() };
  const id = await db.put('exams', exam);
  exam.id = id;
  state.exams.push(exam);

  showToast(`✓ ${name} added`);
  closeModal('examModal');
  renderExamsView();
}

// ============ CALENDAR ============
let calendarMonth = new Date();
function renderCalendar(offset) {
  calendarMonth.setMonth(calendarMonth.getMonth() + offset);
  
  const year = calendarMonth.getFullYear();
  const month = calendarMonth.getMonth();
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const daysInMonth = lastDay.getDate();
  const startingDayOfWeek = firstDay.getDay();

  document.getElementById('calTitle').textContent = calendarMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  const grid = document.getElementById('calendarGrid');
  grid.innerHTML = '';

  for (let i = 0; i < startingDayOfWeek; i++) {
    const day = document.createElement('div');
    day.className = 'cal-day other-month';
    grid.appendChild(day);
  }

  const today = new Date().toISOString().split('T')[0];
  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dayEl = document.createElement('div');
    dayEl.className = 'cal-day';
    if (dateStr === today) dayEl.classList.add('today');
    
    const sessionsOnDay = state.sessions.filter(s => s.date === dateStr).length;
    if (sessionsOnDay > 0) dayEl.classList.add('has-session');

    dayEl.textContent = day;
    dayEl.addEventListener('click', () => showCalendarHistory(dateStr));
    grid.appendChild(dayEl);
  }
}

function showCalendarHistory(date) {
  const sessions = state.sessions.filter(s => s.date === date);
  const html = sessions.length ? sessions.map(s => `
    <div style="padding:8px 0; border-bottom:1px solid var(--border);">
      <b>${s.subjectName}</b> · ${formatMinutes(Math.round(s.durationMs / 60000))} · ★${s.focusRating}
    </div>
  `).join('') : `<div class="list-empty">No sessions on ${date}</div>`;
  document.getElementById('historyList').innerHTML = html;
}

// ============ ANALYTICS ============
function renderAnalyticsView() {
  // Study time
  const now = new Date();
  const weekStart = new Date(now.getTime() - 7 * 86400000);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const weekMs = state.sessions.filter(s => new Date(s.date) >= weekStart).reduce((sum, s) => sum + s.durationMs, 0);
  const monthMs = state.sessions.filter(s => new Date(s.date) >= monthStart).reduce((sum, s) => sum + s.durationMs, 0);
  const totalMs = state.sessions.reduce((sum, s) => sum + s.durationMs, 0);

  document.getElementById('weekHours').textContent = formatHours(weekMs);
  document.getElementById('monthHours').textContent = formatHours(monthMs);
  document.getElementById('totalHours').textContent = formatHours(totalMs);

  // Subject stats
  const subjectStats = state.subjects.map(s => {
    const chaptersInSubj = state.chapters.filter(c => c.subjectId === s.id);
    const sessionsInSubj = state.sessions.filter(ss => ss.subjectId === s.id);
    const subjectMs = sessionsInSubj.reduce((sum, ss) => sum + ss.durationMs, 0);
    return { name: s.name, hours: subjectMs / 3600000, chapters: chaptersInSubj.length };
  });

  document.getElementById('subjectStats').innerHTML = subjectStats.map(s => `
    <div style="display:flex; justify-content:space-between; padding:8px 0; border-bottom:1px solid var(--border); font-size:13px;">
      <span>${s.name}</span>
      <span>${s.hours.toFixed(1)}h · ${s.chapters} ch</span>
    </div>
  `).join('');

  // Mastery
  const masteryList = state.chapters.map(c => {
    const mastery = calculateMastery(c);
    return { name: c.name, mastery, status: c.status };
  }).sort((a, b) => b.mastery - a.mastery);

  document.getElementById('masteryList').innerHTML = masteryList.map(m => `
    <div style="display:flex; align-items:center; gap:10px; padding:8px 0; border-bottom:1px solid var(--border); font-size:13px;">
      <span>${m.name}</span>
      <div class="mastery-bar"><div class="mastery-bar-fill" style="width:${m.mastery}%"></div></div>
      <span>${Math.round(m.mastery)}%</span>
    </div>
  `).join('');
}

// ============ PROFILE ============

// ---- Avatar: custom upload > Google profile picture > initials fallback ----
function getAvatarSource() {
  if (state.settings.avatarImage) return state.settings.avatarImage;
  if (cloudUser && cloudUser.user_metadata && cloudUser.user_metadata.avatar_url) {
    return cloudUser.user_metadata.avatar_url;
  }
  return null;
}

function applyAvatar(el, fallbackLetter) {
  const src = getAvatarSource();
  if (src) {
    el.innerHTML = `<img src="${src}" alt="" />`;
  } else {
    el.textContent = fallbackLetter;
  }
}

function refreshAllAvatars() {
  const profileEl = document.getElementById('profileAvatar');
  if (profileEl) {
    const name = state.settings.name || 'Student';
    applyAvatar(profileEl, name.charAt(0).toUpperCase());
  }
  const cloudEl = document.getElementById('cloudAvatar');
  if (cloudEl && cloudUser) {
    applyAvatar(cloudEl, (cloudUser.email || '?').charAt(0).toUpperCase());
  }
}

function setupAvatarUpload() {
  document.getElementById('avatarUploadBtn').addEventListener('click', () => {
    document.getElementById('avatarFileInput').click();
  });

  document.getElementById('avatarFileInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Please choose an image file');
      e.target.value = '';
      return;
    }
    try {
      const dataUrl = await resizeImageToDataUrl(file, 320);
      state.settings.avatarImage = dataUrl;
      await db.setSetting('avatarImage', dataUrl);
      refreshAllAvatars();
      document.getElementById('removeAvatarBtn').style.display = 'inline-block';
      showToast('✓ Profile photo updated');
    } catch (err) {
      showToast('Could not use that image — try another');
    }
    e.target.value = '';
  });

  document.getElementById('removeAvatarBtn').addEventListener('click', async () => {
    state.settings.avatarImage = null;
    await db.setSetting('avatarImage', null);
    refreshAllAvatars();
    document.getElementById('removeAvatarBtn').style.display = 'none';
    showToast('✓ Photo removed');
  });
}

// Resizes/crops an uploaded image to a square data URL so avatars stay
// small in IndexedDB regardless of the original photo's resolution.
function resizeImageToDataUrl(file, targetSize) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = targetSize;
        canvas.height = targetSize;
        const ctx = canvas.getContext('2d');

        // Cover-crop: scale so the shorter side fills targetSize, center the rest
        const scale = Math.max(targetSize / img.width, targetSize / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        const x = (targetSize - w) / 2;
        const y = (targetSize - h) / 2;
        ctx.drawImage(img, x, y, w, h);

        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function renderProfileView() {
  const name = state.settings.name || 'Student';
  applyAvatar(document.getElementById('profileAvatar'), name.charAt(0).toUpperCase());
  document.getElementById('profileName').textContent = name;
  document.getElementById('removeAvatarBtn').style.display = state.settings.avatarImage ? 'inline-block' : 'none';

  const joinDate = state.settings.joinDate || new Date().toISOString();
  if (!state.settings.joinDate) {
    db.setSetting('joinDate', joinDate);
    state.settings.joinDate = joinDate;
  }
  document.getElementById('profileJoinDate').textContent = `Joined ${new Date(joinDate).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}`;

  const xp = state.settings.xp || 0;
  const level = getLevel(xp);
  const xpForLevel = getXpForLevel(level);
  const xpForNext = getXpForLevel(level + 1);
  const progress = xp - xpForLevel;
  const needed = xpForNext - xpForLevel;
  document.getElementById('profileLevelName').textContent = `${getLevelName(level)} · Lv ${level}`;
  document.getElementById('profileXpFill').style.width = `${(progress / needed) * 100}%`;
  document.getElementById('profileXpText').textContent = `${progress} / ${needed} XP`;

  document.getElementById('profTotalHours').textContent = formatHours(state.sessions.reduce((s, x) => s + x.durationMs, 0));
  document.getElementById('profTotalSessions').textContent = state.sessions.length;
  const completedRevisions = state.revisionCycles.filter(r => r.completedDate);
  document.getElementById('profTotalRevisions').textContent = completedRevisions.length;
  document.getElementById('profCurStreak').textContent = state.settings.currentStreak || 0;
  document.getElementById('profLongStreak').textContent = state.settings.longestStreak || 0;
  document.getElementById('profStudyDays').textContent = new Set(state.sessions.map(s => s.date)).size;
  document.getElementById('profSubjects').textContent = state.subjects.length;
  document.getElementById('profChapters').textContent = state.chapters.length;
  const withConfidence = completedRevisions.filter(r => typeof r.confidence === 'number');
  const avgConfidence = withConfidence.length ? (withConfidence.reduce((s, r) => s + r.confidence, 0) / withConfidence.length) : 0;
  document.getElementById('profAvgQuiz').textContent = avgConfidence ? `${avgConfidence.toFixed(1)}★` : '—';

  // Badges
  const unlockedIds = state.settings.unlockedBadges || [];
  document.getElementById('badgeCount').textContent = `${unlockedIds.length} / ${BADGE_DEFS.length}`;
  document.getElementById('badgeGrid').innerHTML = BADGE_DEFS.map(b => {
    const unlocked = unlockedIds.includes(b.id);
    return `
      <div class="badge-item ${unlocked ? '' : 'locked'}">
        <div class="badge-icon">${b.icon}</div>
        <small>${b.name}</small>
      </div>
    `;
  }).join('');

  // Achievements (progress-based view of the same badges)
  document.getElementById('achievementList').innerHTML = BADGE_DEFS.map(b => {
    const unlocked = unlockedIds.includes(b.id);
    return `
      <div class="achievement-row ${unlocked ? 'done' : ''}">
        <div class="ach-ic">${unlocked ? '✓' : b.icon}</div>
        <div class="ach-mid">
          <b>${b.name}</b>
          <small class="muted">${b.desc}</small>
        </div>
      </div>
    `;
  }).join('');
}

// ============ CONFETTI ============
function fireConfetti() {
  const canvas = document.getElementById('confettiCanvas');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  canvas.style.display = 'block';
  const ctx = canvas.getContext('2d');

  const colors = ['#5B9CFF', '#1D4ED8', '#22C55E', '#F59E0B', '#EC4899'];
  const particles = Array.from({ length: 80 }, () => ({
    x: Math.random() * canvas.width,
    y: -20 - Math.random() * canvas.height * 0.3,
    r: 4 + Math.random() * 4,
    color: colors[Math.floor(Math.random() * colors.length)],
    vy: 2 + Math.random() * 3,
    vx: -1.5 + Math.random() * 3,
    rot: Math.random() * 360,
    vr: -6 + Math.random() * 12,
  }));

  let frame = 0;
  function animate() {
    frame++;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    particles.forEach(p => {
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate((p.rot * Math.PI) / 180);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.r / 2, -p.r / 2, p.r, p.r * 1.6);
      ctx.restore();
    });
    if (frame < 110) {
      requestAnimationFrame(animate);
    } else {
      canvas.style.display = 'none';
    }
  }
  animate();
}

// ============ IMPORT / EXPORT ============
async function importData(e) {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const data = JSON.parse(text);

    if (!confirm('Import will merge this backup with your current data. Continue?')) {
      e.target.value = '';
      return;
    }

    for (const s of data.subjects || []) { delete s.id; const id = await db.put('subjects', s); s.id = id; state.subjects.push(s); }
    for (const c of data.chapters || []) { delete c.id; const id = await db.put('chapters', c); c.id = id; state.chapters.push(c); }
    for (const s of data.sessions || []) { delete s.id; const id = await db.put('sessions', s); s.id = id; state.sessions.push(s); }
    for (const ex of data.exams || []) { delete ex.id; const id = await db.put('exams', ex); ex.id = id; state.exams.push(ex); }
    for (const r of data.revisionCycles || []) { delete r.id; const id = await db.put('revisionCycles', r); r.id = id; state.revisionCycles.push(r); }
    for (const q of data.quizAttempts || []) { /* legacy field from older backups — no longer used, skipped */ }

    if (data.settings) {
      state.settings.xp = Math.max(state.settings.xp || 0, data.settings.xp || 0);
      await db.setSetting('xp', state.settings.xp);
    }

    showToast('✓ Backup imported');
    renderDashboard();
  } catch (err) {
    showToast('✗ Invalid backup file');
  }
  e.target.value = '';
}

// ============ SETTINGS ============
// ============ SHARE PROGRESS CARD (V4) ============
let lastShareBlob = null;

function setupShareCard() {
  document.getElementById('shareProgressBtn').addEventListener('click', openShareCardModal);
  document.getElementById('downloadShareCardBtn').addEventListener('click', downloadShareCard);
  document.getElementById('nativeShareCardBtn').addEventListener('click', nativeShareCard);
}

async function openShareCardModal() {
  openModal('shareCardModal');
  const loadingEl = document.getElementById('shareCardLoading');
  loadingEl.classList.remove('hidden');

  const canvas = document.getElementById('shareCanvas');
  const xp = state.settings.xp || 0;
  const level = getLevel(xp);
  const xpForLevel = getXpForLevel(level);
  const xpForNext = getXpForLevel(level + 1);
  const xpProgress = (xp - xpForLevel) / Math.max(1, xpForNext - xpForLevel);
  const totalMs = state.sessions.reduce((sum, s) => sum + s.durationMs, 0);
  const unlockedBadges = state.settings.unlockedBadges || [];

  const data = {
    name: state.settings.name || 'Student',
    streak: state.settings.currentStreak || 0,
    level, levelName: getLevelName(level), xpProgress,
    totalHours: (totalMs / 3600000).toFixed(1),
    totalSessions: state.sessions.length,
    totalSubjects: state.subjects.length,
    badgesEarned: unlockedBadges.length,
    badgesTotal: BADGE_DEFS.length,
    dateStr: new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
    logoSrc: 'icons/icon-192.png',
  };

  try {
    await drawShareCard(canvas, data);
    lastShareBlob = await canvasToBlob(canvas);

    // Prefer native share sheet on mobile if it can handle image files;
    // otherwise fall back to a plain download link.
    const shareBtn = document.getElementById('nativeShareCardBtn');
    if (navigator.canShare && lastShareBlob) {
      const testFile = new File([lastShareBlob], 'nexeria-progress.png', { type: 'image/png' });
      if (navigator.canShare({ files: [testFile] })) {
        shareBtn.style.display = 'block';
      } else {
        shareBtn.style.display = 'none';
      }
    } else {
      shareBtn.style.display = 'none';
    }
  } catch (e) {
    showToast('Could not generate card — please try again');
  }
  loadingEl.classList.add('hidden');
}

function downloadShareCard() {
  if (!lastShareBlob) {
    showToast('Still generating — try again in a second');
    return;
  }
  const url = URL.createObjectURL(lastShareBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `nexeria-progress-${new Date().toISOString().split('T')[0]}.png`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('✓ Image downloaded');
}

async function nativeShareCard() {
  if (!lastShareBlob) return;
  try {
    const file = new File([lastShareBlob], 'nexeria-progress.png', { type: 'image/png' });
    await navigator.share({
      files: [file],
      title: 'My Nexeria Progress',
      text: 'Check out my study progress on Nexeria!',
    });
  } catch (e) {
    // User cancelled the share sheet — not an error worth surfacing
  }
}

// ============ CLOUD SYNC (Supabase, optional) ============
let cloudUser = null;

async function initCloudSync() {
  cloudUser = await getCurrentUser();
  updateCloudSyncUI();

  onAuthChange((user) => {
    cloudUser = user;
    updateCloudSyncUI();
    refreshAllAvatars();
    if (user) showToast(`✓ Signed in as ${user.email}`);
  });

  document.getElementById('googleSignInBtn').addEventListener('click', async () => {
    try {
      await signInWithGoogle();
    } catch (e) {
      showToast('Google sign-in failed — please try again');
    }
  });

  document.getElementById('signOutBtn').addEventListener('click', async () => {
    await signOut();
    cloudUser = null;
    updateCloudSyncUI();
    showToast('Signed out. Your local data is untouched.');
  });

  document.getElementById('backupNowBtn').addEventListener('click', async () => {
    const btn = document.getElementById('backupNowBtn');
    const originalText = btn.textContent;
    btn.textContent = 'Backing up…';
    btn.disabled = true;
    try {
      await backupToCloud(state);
      showToast('✓ Backed up to cloud');
      updateCloudSyncStatus();
    } catch (e) {
      console.error('Cloud backup failed:', e);
      showToast(`✗ Backup failed: ${e.message || 'unknown error'}`);
    }
    btn.textContent = originalText;
    btn.disabled = false;
  });

  document.getElementById('restoreNowBtn').addEventListener('click', async () => {
    if (!confirm('This replaces your current local data with your last cloud backup. Continue?')) return;
    const btn = document.getElementById('restoreNowBtn');
    const originalText = btn.textContent;
    btn.textContent = 'Restoring…';
    btn.disabled = true;
    try {
      await restoreFromCloud();
      // Reload local state from the freshly-restored IndexedDB
      state.settings = await db.getSettings();
      state.subjects = await db.getAll('subjects');
      state.chapters = await db.getAll('chapters');
      state.sessions = await db.getAll('sessions');
      state.exams = await db.getAll('exams');
      state.revisionCycles = await db.getAll('revisionCycles');
      renderDashboard();
      showToast('✓ Restored from cloud');
      updateCloudSyncStatus();
    } catch (e) {
      console.error('Cloud restore failed:', e);
      showToast(`✗ Restore failed: ${e.message || 'unknown error'}`);
    }
    btn.textContent = originalText;
    btn.disabled = false;
  });
}

function updateCloudSyncUI() {
  const signedOut = document.getElementById('signedOutView');
  const signedIn = document.getElementById('signedInView');
  if (!signedOut || !signedIn) return;

  if (cloudUser) {
    signedOut.style.display = 'none';
    signedIn.style.display = 'block';
    document.getElementById('cloudEmail').textContent = cloudUser.email || 'Signed in';
    applyAvatar(document.getElementById('cloudAvatar'), (cloudUser.email || '?').charAt(0).toUpperCase());
    updateCloudSyncStatus();
  } else {
    signedOut.style.display = 'block';
    signedIn.style.display = 'none';
  }
}

function updateCloudSyncStatus() {
  const statusEl = document.getElementById('cloudSyncStatus');
  if (!statusEl) return;
  const lastSync = state.settings.lastCloudSync;
  statusEl.textContent = lastSync
    ? `Last synced ${new Date(lastSync).toLocaleString()}`
    : 'Not synced yet';
}

function renderSettingsView() {
  const goal = state.settings.dailyGoalMinutes || 60;
  document.querySelectorAll('#goalChipRow .chip').forEach(c => {
    c.classList.toggle('selected', parseInt(c.dataset.mins) === goal);
  });

  const theme = state.settings.theme || 'dark';
  document.querySelectorAll('#themeChipRow .chip').forEach(c => {
    c.classList.toggle('selected', c.dataset.theme === theme);
  });

  document.getElementById('notifToggle').checked = !!state.settings.notifEnabled;
  document.getElementById('notifRevisionToggle').checked = state.settings.notifRevisionToggle !== false;
  document.getElementById('notifGoalToggle').checked = state.settings.notifGoalToggle !== false;
  document.getElementById('notifExamToggle').checked = state.settings.notifExamToggle !== false;
  document.getElementById('timerSoundToggle').checked = state.settings.timerSoundToggle !== false;
  document.getElementById('wakeLockToggle').checked = !!state.settings.wakeLockToggle;
}

// ============ HELPERS ============
function getLevel(xp) {
  const levels = [0, 200, 500, 900, 1400, 2000, 2700, 3500, 4400, 5400];
  for (let i = levels.length - 1; i >= 0; i--) {
    if (xp >= levels[i]) return i + 1;
  }
  return 1;
}

function getXpForLevel(level) {
  const levels = [0, 200, 500, 900, 1400, 2000, 2700, 3500, 4400, 5400];
  return levels[Math.min(level - 1, levels.length - 1)];
}

function getLevelName(level) {
  const names = ['', 'Beginner', 'Explorer', 'Learner', 'Scholar', 'Master', 'Sage', 'Expert', 'Prodigy', 'Legend'];
  return names[Math.min(level, names.length - 1)] || 'Legend';
}

function calculateMastery(chapter) {
  const completed = state.revisionCycles.filter(r => r.chapterId === chapter.id && r.completedDate);
  if (!completed.length) return 0;
  const withConfidence = completed.filter(r => typeof r.confidence === 'number');
  const avgConfidence = withConfidence.length
    ? withConfidence.reduce((sum, r) => sum + r.confidence, 0) / withConfidence.length
    : 3;
  // Blend self-reported confidence (out of 5) with how many times it's been revised —
  // more revision cycles completed = more durable mastery, capped at 100%.
  const confidenceScore = (avgConfidence / 5) * 70;
  const consistencyScore = Math.min(30, completed.length * 10);
  return Math.min(100, Math.round(confidenceScore + consistencyScore));
}

function getTodayStudyMs() {
  const today = new Date().toISOString().split('T')[0];
  return state.sessions.filter(s => s.date === today).reduce((sum, s) => sum + s.durationMs, 0);
}

function countTodaySessions() {
  const today = new Date().toISOString().split('T')[0];
  return state.sessions.filter(s => s.date === today).length;
}

function formatMinutes(mins) {
  if (mins < 60) return `${Math.round(mins)}m`;
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return `${h}h ${m}m`;
}

function formatHours(ms) {
  const hours = ms / 3600000;
  return hours.toFixed(1) + 'h';
}

// ============ MODALS ============
let lastFocusedEl = null;

function openModal(id) {
  lastFocusedEl = document.activeElement;
  const modal = document.getElementById(id);
  modal.classList.add('open');
  // Focus first focusable element inside for keyboard/screen-reader users
  const focusable = modal.querySelector('input, select, textarea, button');
  if (focusable) setTimeout(() => focusable.focus(), 50);
}

function closeModal(id) {
  document.getElementById(id).classList.remove('open');
  if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
    lastFocusedEl.focus();
  }
}

// ============ DATA ============
async function exportData() {
  const data = { settings: state.settings, subjects: state.subjects, chapters: state.chapters, sessions: state.sessions, exams: state.exams, revisionCycles: state.revisionCycles, unlockedBadges: state.settings.unlockedBadges || [], exportedAt: new Date().toISOString() };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `vault-backup-${new Date().toISOString().split('T')[0]}.json`;
  a.click();
  showToast('✓ Data exported');
}

async function resetAllData() {
  if (!confirm('Reset ALL data?')) return;
  await db.clearStore('subjects');
  await db.clearStore('chapters');
  await db.clearStore('sessions');
  await db.clearStore('exams');
  await db.clearStore('revisionCycles');
  await db.clearStore('quizAttempts'); // clears legacy data from older versions, harmless if empty
  state.subjects = [];
  state.chapters = [];
  state.sessions = [];
  state.exams = [];
  state.revisionCycles = [];
  renderDashboard();
  showToast('✓ Data reset');
}

// ============ TOAST ============
function showToast(msg) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2500);
}

// ============ PWA ============
async function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('sw.js');
    } catch (e) {
      console.log('SW registration skipped');
    }
  }
}

// ============ GLOBAL EXPOSURE (for inline onclick handlers) ============
window.reviseChapter = reviseChapter;
window.openRevisionCompleteModal = openRevisionCompleteModal;
window.openEditChapterModal = openEditChapterModal;
window.deleteChapter = deleteChapter;

// ============ STARTUP ============
document.addEventListener('DOMContentLoaded', init);
