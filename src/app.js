// ─── Firebase ────────────────────────────────
const FIREBASE_CONFIG = {
  apiKey:            "AIzaSyDIgEqhb5JFZc9CunYJJzPubQxOGwNlmEk",
  authDomain:        "aloud-599c2.firebaseapp.com",
  projectId:         "aloud-599c2",
  storageBucket:     "aloud-599c2.firebasestorage.app",
  messagingSenderId: "172270420954",
  appId:             "1:172270420954:web:92b0b7ec17183e65a8f6e3",
  measurementId:     "G-ZM0N5EC5T4"
};

firebase.initializeApp(FIREBASE_CONFIG);
const fbAuth      = firebase.auth();
const fbDb        = firebase.firestore();
let fbAnalytics = null;
try { fbAnalytics = firebase.analytics(); } catch (e) { fbAnalytics = { logEvent: () => {} }; }

let currentUser = null;

async function logUserToFirestore(user) {
  const ref  = fbDb.collection('users').doc(user.uid);
  const snap = await ref.get();
  const isFirst = !snap.exists;
  await ref.set({
    uid:       user.uid,
    name:      user.displayName,
    email:     user.email,
    photo:     user.photoURL,
    lastLogin: firebase.firestore.FieldValue.serverTimestamp(),
    ...(isFirst ? { firstLogin: firebase.firestore.FieldValue.serverTimestamp() } : {})
  }, { merge: true });
  return isFirst;
}

function showWelcome() {
  document.getElementById('welcome-screen').classList.remove('hidden');
  document.getElementById('app').style.display = 'none';
}

function showMainApp() {
  document.getElementById('welcome-screen').classList.add('hidden');
  document.getElementById('app').style.display = '';
}

function updateHeaderAvatar(user) {
  const av = document.getElementById('user-avatar');
  if (!av) return;
  if (user.photoURL) {
    av.style.backgroundImage = `url(${user.photoURL})`;
    av.style.backgroundSize  = 'cover';
    av.textContent = '';
  } else {
    av.style.backgroundImage = '';
    av.textContent = (user.displayName || '?')[0].toUpperCase();
  }
}

// Sign in via GIS OAuth popup → Firebase credential
document.getElementById('google-signin-btn').addEventListener('click', async () => {
  const btn = document.getElementById('google-signin-btn');
  btn.disabled = true; btn.textContent = 'Signing in…';
  try {
    await loadGIS();
    const client = google.accounts.oauth2.initTokenClient({
      client_id: gClientId,
      scope: 'openid email profile https://www.googleapis.com/auth/drive.appdata',
      callback: async resp => {
        if (resp.error) {
          btn.disabled = false; btn.textContent = 'Continue with Google';
          return;
        }
        try {
          // Use the access token to sign into Firebase
          const cred = firebase.auth.GoogleAuthProvider.credential(null, resp.access_token);
          await fbAuth.signInWithCredential(cred);
          // Store drive token so onboarding Drive step works immediately
          gToken = resp.access_token;
        } catch (e) {
          console.error('Firebase sign-in error:', e);
          btn.disabled = false; btn.textContent = 'Continue with Google';
        }
      }
    });
    client.requestAccessToken({ prompt: 'consent' });
  } catch (e) {
    btn.disabled = false; btn.textContent = 'Continue with Google';
    console.error('GIS error:', e);
  }
});

document.getElementById('user-avatar').addEventListener('click', async () => {
  if (confirm('Sign out of Aloud?')) {
    await fbAuth.signOut();
  }
});

fbAuth.onAuthStateChanged(async (user) => {
  if (user) {
    currentUser = user;
    updateHeaderAvatar(user);
    fbAnalytics.logEvent('login', { method: 'Google' });
    const isFirst = await logUserToFirestore(user);
    if (isFirst || !localStorage.getItem('aloud_onboarded')) {
      showMainApp();
      obStart(user);
    } else {
      showMainApp();
      checkEncryptedKeyOnDrive();
      if (gConnected) gSilentRefresh();
    }
  } else {
    currentUser = null;
    showWelcome();
  }
});

// Show welcome until auth resolves
showWelcome();

// ─── Encryption ───────────────────────────────
async function encryptApiKey(plaintext, pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv   = crypto.getRandomValues(new Uint8Array(12));
  const keyMat = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMat, { name: 'AES-GCM', length: 256 }, false, ['encrypt']
  );
  const ct  = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
  const b64 = a => btoa(String.fromCharCode(...new Uint8Array(a)));
  return { ct: b64(ct), salt: b64(salt.buffer), iv: b64(iv.buffer) };
}

async function decryptApiKey(enc, pin) {
  const f64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const keyMat = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: f64(enc.salt), iterations: 100000, hash: 'SHA-256' },
    keyMat, { name: 'AES-GCM', length: 256 }, false, ['decrypt']
  );
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: f64(enc.iv) }, key, f64(enc.ct));
  return new TextDecoder().decode(pt);
}

// ─── Onboarding ───────────────────────────────
let obElKey = '';
let obCurrentStep = 1;
let onDriveConnected = null; // hook called when Drive connects

function obStart(user) {
  const name = user.displayName?.split(' ')[0] || 'there';
  document.getElementById('ob-welcome-name').textContent = `Welcome, ${name}!`;
  document.getElementById('ob-done-name').textContent    = `You're all set, ${name}!`;
  if (user.photoURL) {
    const av = document.getElementById('ob-avatar');
    av.style.backgroundImage = `url(${user.photoURL})`;
  }
  document.getElementById('onboarding').classList.remove('hidden');
  obGoTo(1);
}

function obGoTo(step) {
  document.querySelectorAll('.ob-step').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.ob-dot').forEach((d, i) => d.classList.toggle('active', i < step));
  document.getElementById(`ob-step-${step}`)?.classList.add('active');
  obCurrentStep = step;
}

function obNext()      { obGoTo(obCurrentStep + 1); }
function obSkipEl()    { obGoTo(4); }
function obSkipPin()   { obGoTo(4); }
function obSkipDrive() { obGoTo(5); }

function obElNext() {
  const key = document.getElementById('ob-el-key').value.trim();
  if (key) { obElKey = key; elInit(key); obGoTo(3); }
  else obGoTo(4);
}

async function obPinNext() {
  const pin  = document.getElementById('ob-pin').value;
  const pin2 = document.getElementById('ob-pin-confirm').value;
  const err  = document.getElementById('ob-pin-error');
  if (!/^\d{4,8}$/.test(pin))  { err.textContent = 'PIN must be 4–8 digits'; return; }
  if (pin !== pin2)             { err.textContent = "PINs don't match"; return; }
  err.textContent = '';
  const encrypted = await encryptApiKey(obElKey, pin);
  localStorage.setItem('aloud_el_encrypted', JSON.stringify(encrypted));
  obGoTo(4);
}

async function obConnectDrive() {
  const btn    = document.getElementById('ob-drive-btn');
  const status = document.getElementById('ob-drive-status');
  btn.disabled = true; btn.textContent = 'Connecting…';

  onDriveConnected = async () => {
    status.textContent = '✓ Connected to Google Drive';
    status.className   = 'ob-drive-status ok';
    btn.style.display  = 'none';
    // Push encrypted key to Drive if we have one
    const enc = localStorage.getItem('aloud_el_encrypted');
    if (enc) await gdrivePush().catch(() => {});
    setTimeout(() => obGoTo(5), 1200);
  };

  gConnect();
}

function obFinish() {
  localStorage.setItem('aloud_onboarded', '1');
  document.getElementById('onboarding').classList.add('hidden');
  fbAnalytics.logEvent('onboarding_complete');
  if (gConnected) gSilentRefresh();
}

// Called on returning devices — check if Drive has an encrypted key we don't have locally
async function checkEncryptedKeyOnDrive() {
  if (!gToken || localStorage.getItem('aloud_el_key')) return;
  const saved = await gdrivePull().catch(() => null);
  const enc   = saved && JSON.parse(localStorage.getItem('aloud_sync_el') || 'null');
  if (enc) {
    document.getElementById('pin-unlock').classList.remove('hidden');
  }
}

async function obUnlockPin() {
  const pin = document.getElementById('unlock-pin-input').value;
  const err = document.getElementById('unlock-pin-error');
  const enc = JSON.parse(localStorage.getItem('aloud_el_encrypted') || 'null');
  if (!enc) { document.getElementById('pin-unlock').classList.add('hidden'); return; }
  try {
    const key = await decryptApiKey(enc, pin);
    elInit(key);
    err.textContent = '';
    document.getElementById('pin-unlock').classList.add('hidden');
    showToast('API key unlocked');
  } catch {
    err.textContent = 'Wrong PIN — try again';
  }
}

// ─── State ───────────────────────────────────
let words     = [];
let chunks    = [];
let curChunk  = 0;
let curWord   = 0;
let isPlaying = false;
let rate      = 1.0;
let voice     = null;
let uid       = 0;
let rawText   = '';

const SPEEDS   = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
let   speedIdx = 2;
const STORE    = 'aloud_v1';

const autoskip = { urls: false, citations: false, parens: false };
let rampEnabled     = false;
let rampBaseRate    = 1.0;
let rampWordsSpoken = 0;

// ─── DOM ─────────────────────────────────────
const $ = id => document.getElementById(id);
const importScreen  = $('import-screen');
const readerScreen  = $('reader-screen');
const readerContent = $('reader-content');
const textInput     = $('text-input');
const fileInput     = $('file-input');
const startBtn      = $('start-btn');
const player        = $('player');
const playpause     = $('playpause');
const icoPlay       = $('ico-play');
const icoPause      = $('ico-pause');
const speedBtn      = $('speed-btn');
const voiceSel      = $('voice-select');
const progressFill  = $('progress-fill');
const progressWrap  = $('progress-wrap');
const timeCur       = $('time-cur');
const timeTot       = $('time-tot');
const backBtn       = $('back-btn');
const btnBack       = $('btn-back');
const btnFwd        = $('btn-fwd');
const filePill      = $('file-pill');
const fileNameEl    = $('file-name');
const clearFile     = $('clear-file');
const loadingEl     = $('loading');
const headerEl      = $('header');
const resumeCard    = $('resume-card');
const resumeSub     = $('resume-sub');
const resumeBtn     = $('resume-btn');
const discardBtn    = $('discard-btn');
const dropZoneEl    = $('drop-zone');
const settingsPanel = $('settings-panel');
const settingsBtn   = $('settings-btn');
const rampBadge     = $('ramp-badge');
const themeBtn      = $('theme-btn');

// ─── ElevenLabs ──────────────────────────────
let elApiKey   = localStorage.getItem('aloud_el_key') || '';
let elVoiceId  = localStorage.getItem('aloud_el_voice') || '21m00Tcm4TlvDq8ikWAM'; // Rachel default
let currentAudio = null;
let elPrefetch   = null; // { chunkIdx, promise }
let hlTimers     = [];

const elKeyEl    = $('el-key');
const elStatusEl = $('el-status');
const elVoiceEl  = $('el-voice');
const elVoiceRow = $('el-voice-row');

// Curated built-in ElevenLabs voices — always available, no extra API permission needed
const EL_VOICES = [
  { id: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel — calm, narrator' },
  { id: 'AZnzlk1XvdvUeBnXmlld', name: 'Domi — confident' },
  { id: 'EXAVITQu4vr4xnSDxMaL', name: 'Bella — warm' },
  { id: 'ErXwobaYiN019PkySvjV', name: 'Antoni — well-rounded' },
  { id: 'MF3mGyEYCl7XYWbV9V6O', name: 'Elli — young, upbeat' },
  { id: 'TxGEqnHWrfWFTfGW9XjX', name: 'Josh — deep' },
  { id: 'VR6AewLTigWG4xSOukaG', name: 'Arnold — crisp' },
  { id: 'pNInz6obpgDQGcFmaJgB', name: 'Adam — neutral' },
  { id: 'yoZ06aMxZJJ28mfd3POQ', name: 'Sam — raspy' },
  { id: 'onwK4e9ZLuTAKqWW03F9', name: 'Daniel — British' },
];

const elVoicePlayer = $('el-voice-player');

function elUpdatePlayerBar() {
  const active = !!elApiKey;
  voiceSel.style.display       = active ? 'none'  : '';
  elVoicePlayer.style.display  = active ? ''      : 'none';
}

function elInit(key) {
  if (!key) {
    elApiKey = '';
    localStorage.removeItem('aloud_el_key');
    elStatusEl.textContent = ''; elStatusEl.className = '';
    elVoiceRow.style.display = 'none';
    elUpdatePlayerBar();
    return;
  }
  elApiKey = key;
  localStorage.setItem('aloud_el_key', key);
  const opts = EL_VOICES.map(v => `<option value="${v.id}"${v.id === elVoiceId ? ' selected' : ''}>${v.name}</option>`).join('');
  elVoiceEl.innerHTML = opts;
  elVoicePlayer.innerHTML = opts;
  elVoicePlayer.value = elVoiceId;
  elStatusEl.textContent = '✓ Saved';
  elStatusEl.className = 'ok';
  elVoiceRow.style.display = 'flex';
  elUpdatePlayerBar();
}

// Init on load if key saved
if (elApiKey) { elKeyEl.value = elApiKey; elInit(elApiKey); }

elKeyEl.addEventListener('change', e => elInit(e.target.value.trim()));
elKeyEl.addEventListener('input', e => { if (e.target.value.trim().length > 20) elInit(e.target.value.trim()); });
function elVoiceChange(id) {
  elVoiceId = id;
  localStorage.setItem('aloud_el_voice', id);
  elVoiceEl.value = id;
  elVoicePlayer.value = id;
  elPrefetch = null;
  if (isPlaying) { stopSpeech(); setTimeout(() => { if (isPlaying) speakChunk(); }, 80); }
}
elVoiceEl.addEventListener('change', e => elVoiceChange(e.target.value));
elVoicePlayer.addEventListener('change', e => elVoiceChange(e.target.value));

// Apply player bar state on load
elUpdatePlayerBar();

async function elFetchChunk(ch) {
  const text = applyAutoskip(ch.text);
  const res  = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${elVoiceId}/with-timestamps`, {
    method:  'POST',
    headers: { 'xi-api-key': elApiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text,
      model_id: 'eleven_turbo_v2_5',
      voice_settings: { stability: 0.45, similarity_boost: 0.75 }
    })
  });
  if (!res.ok) {
    const body = await res.text();
    const err  = new Error(body);
    err.status = res.status;
    throw err;
  }
  const data  = await res.json();
  const bytes = Uint8Array.from(atob(data.audio_base64), c => c.charCodeAt(0));
  const url   = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));

  // Convert char timestamps → word start times
  const { characters, character_start_times_seconds } = data.alignment;
  const wordTimings = [];
  let inWord = false, wt = 0;
  for (let i = 0; i < characters.length; i++) {
    if (!/\s/.test(characters[i])) {
      if (!inWord) { wt = character_start_times_seconds[i]; inWord = true; }
    } else if (inWord) {
      wordTimings.push(wt); inWord = false;
    }
  }
  if (inWord) wordTimings.push(wt);
  return { url, wordTimings };
}

async function speakChunkEL() {
  if (curChunk >= chunks.length) { finish(); return; }
  const ch = chunks[curChunk], myId = ++uid;

  let fetched;
  try {
    if (elPrefetch?.chunkIdx === curChunk) {
      fetched = await elPrefetch.promise;
    } else {
      fetched = await elFetchChunk(ch);
    }
  } catch (err) {
    // 429 = rate limit, 402 = quota exceeded — disable EL and fall back permanently
    if (err.status === 429 || err.status === 402) {
      elApiKey = '';
      elUpdatePlayerBar();
      elStatusEl.textContent = err.status === 402 ? 'Quota exceeded' : 'Rate limited';
      elStatusEl.className = 'err';
      showToast(err.status === 402 ? 'ElevenLabs quota reached — switching to system voice' : 'ElevenLabs rate limited — switching to system voice');
    } else {
      console.warn('ElevenLabs error:', err);
    }
    speakChunkWS();
    return;
  }

  if (myId !== uid) { URL.revokeObjectURL(fetched.url); return; }

  // Prefetch next chunk while this one plays
  if (curChunk + 1 < chunks.length) {
    elPrefetch = { chunkIdx: curChunk + 1, promise: elFetchChunk(chunks[curChunk + 1]) };
  } else {
    elPrefetch = null;
  }

  const audio = new Audio(fetched.url);
  currentAudio = audio;

  audio.addEventListener('play', () => {
    fetched.wordTimings.forEach((t, i) => {
      const tid = setTimeout(() => {
        if (myId !== uid) return;
        mark(ch.wordStart + i);
      }, t * 1000);
      hlTimers.push(tid);
    });
  }, { once: true });

  audio.addEventListener('ended', () => {
    URL.revokeObjectURL(fetched.url);
    if (myId !== uid || !isPlaying) return;
    if (rampEnabled) {
      rampWordsSpoken += ch.wordCount;
      const steps   = Math.floor(rampWordsSpoken / 500);
      const newRate = Math.min(3.0, rampBaseRate + steps * 0.1);
      if (newRate !== rate) { rate = newRate; speedBtn.textContent = Number(rate.toFixed(2)) + '×'; }
    }
    curChunk++;
    if (curChunk < chunks.length) curWord = chunks[curChunk].wordStart;
    speakChunkEL();
  }, { once: true });

  audio.addEventListener('error', () => {
    URL.revokeObjectURL(fetched.url);
    if (myId !== uid || !isPlaying) return;
    speakChunkWS(); // fall back on error
  }, { once: true });

  audio.play().catch(() => speakChunkWS());
}

// ─── Google Drive Sync ───────────────────────
const DRIVE_API    = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const GDRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';

let gToken      = null;
let gFileId     = null;
let gSyncTimer  = null;
const gClientId = '659014267003-qbvcfh438ft1ftnelpg6ptakttc8u4gn.apps.googleusercontent.com';
let gConnected  = localStorage.getItem('aloud_gconnected') === '1';
let tokenClient = null;

const gConnectBtn    = $('g-connect-btn');
const gStatusText    = $('g-status-text');
const gSyncRow       = $('g-sync-row');
const gSyncBtn       = $('g-sync-btn');
const gDisconnectBtn = $('g-disconnect-btn');

function gSetStatus(msg, cls = '') {
  gStatusText.textContent = msg;
  gStatusText.className   = cls;
}

function gSetConnected(on) {
  gConnected = on;
  localStorage.setItem('aloud_gconnected', on ? '1' : '0');
  gConnectBtn.style.display  = on ? 'none' : '';
  gSyncRow.style.display     = on ? 'flex'  : 'none';
  if (on && onDriveConnected) { onDriveConnected(); onDriveConnected = null; }
}

function loadGIS() {
  return new Promise((res, rej) => {
    if (window.google?.accounts) { res(); return; }
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = res; s.onerror = rej;
    document.head.appendChild(s);
  });
}

async function gInitTokenClient() {
  if (tokenClient) return;
  await loadGIS();
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: gClientId,
    scope: GDRIVE_SCOPE,
    callback: async resp => {
      if (resp.error) { gSetStatus('Auth failed', 'err'); return; }
      gToken = resp.access_token;
      gSetConnected(true);
      gSetStatus('Syncing…');
      await gdriveSync();
    }
  });
}

async function gConnect() {
  await gInitTokenClient();
  tokenClient.requestAccessToken({ prompt: 'consent' });
}

async function gSilentRefresh() {
  if (!gClientId || !gConnected) return;
  await gInitTokenClient();
  tokenClient.requestAccessToken({ prompt: '' }); // no popup if already consented
}

// Drive file helpers
async function gApiFetch(url, opts = {}) {
  if (!opts.headers) opts.headers = {};
  opts.headers['Authorization'] = `Bearer ${gToken}`;
  const res = await fetch(url, opts);
  if (res.status === 401) { gToken = null; gSetStatus('Session expired — reconnect', 'err'); gSetConnected(false); throw new Error('401'); }
  return res;
}

async function gFindFile() {
  const res  = await gApiFetch(`${DRIVE_API}/files?spaces=appDataFolder&q=name%3D'aloud_sync.json'&fields=files(id)`);
  const data = await res.json();
  return data.files?.[0]?.id || null;
}

async function gReadFile(id) {
  const res = await gApiFetch(`${DRIVE_API}/files/${id}?alt=media`);
  return res.json();
}

async function gWriteFile(content) {
  const body = JSON.stringify(content);
  if (gFileId) {
    await gApiFetch(`${DRIVE_UPLOAD}/files/${gFileId}?uploadType=media`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body
    });
  } else {
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify({ name: 'aloud_sync.json', parents: ['appDataFolder'] })], { type: 'application/json' }));
    form.append('media',    new Blob([body], { type: 'application/json' }));
    const res  = await gApiFetch(`${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', body: form });
    const data = await res.json();
    gFileId = data.id;
  }
}

function gBuildState() {
  return {
    ts:          Date.now(),
    rate,        speedIdx,
    elVoiceId,
    autoskip:    { ...autoskip },
    rampEnabled,
    theme:       document.documentElement.getAttribute('data-theme') || 'dark',
    fontSize:    localStorage.getItem('aloud_fs') || '20',
    reading:     rawText ? { text: rawText, word: curWord, chunk: curChunk } : null,
    elEncrypted: JSON.parse(localStorage.getItem('aloud_el_encrypted') || 'null')
  };
}

function gApplyState(s) {
  if (s.rate != null) {
    rate = s.rate; speedIdx = SPEEDS.indexOf(rate) >= 0 ? SPEEDS.indexOf(rate) : speedIdx;
    speedBtn.textContent = Number(rate.toFixed(2)) + '×';
  }
  if (s.autoskip) {
    Object.assign(autoskip, s.autoskip);
    $('skip-urls').checked = autoskip.urls;
    $('skip-citations').checked = autoskip.citations;
    $('skip-parens').checked = autoskip.parens;
  }
  if (s.rampEnabled != null) {
    rampEnabled = s.rampEnabled;
    $('ramp-toggle').checked = rampEnabled;
    rampBadge.classList.toggle('on', rampEnabled);
  }
  if (s.theme) {
    document.documentElement.setAttribute('data-theme', s.theme);
    localStorage.setItem('aloud_theme', s.theme);
  }
  if (s.fontSize) {
    document.documentElement.style.setProperty('--reader-fs', s.fontSize + 'px');
    localStorage.setItem('aloud_fs', s.fontSize);
    $('font-slider').value = s.fontSize;
    $('font-size-label').textContent = s.fontSize;
  }
  if (s.elVoiceId) { elVoiceId = s.elVoiceId; localStorage.setItem('aloud_el_voice', elVoiceId); }
  if (s.elEncrypted) { localStorage.setItem('aloud_el_encrypted', JSON.stringify(s.elEncrypted)); }
  if (s.reading?.text) {
    try { localStorage.setItem(STORE, JSON.stringify({ text: s.reading.text, word: s.reading.word, chunk: s.reading.chunk, rate })); } catch {}
  }
}

async function gdrivePull() {
  if (!gFileId) gFileId = await gFindFile();
  if (!gFileId) return false;
  const remote = await gReadFile(gFileId);
  const local  = getSaved();
  if (!local || remote.ts > (local.ts || 0)) { gApplyState(remote); return true; }
  return false;
}

async function gdrivePush() {
  if (!gFileId) gFileId = await gFindFile();
  await gWriteFile(gBuildState());
  const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  gSetStatus(`Synced ${t}`, 'ok');
}

async function gdriveSync() {
  if (!gToken) return;
  gSetStatus('Syncing…');
  try {
    const pulled = await gdrivePull();
    await gdrivePush();
    if (pulled) showToast('State synced from Drive');
  } catch (e) {
    if (e.message !== '401') { gSetStatus('Sync error', 'err'); console.warn('Drive:', e); }
  }
}

function gdriveDebouncedPush() {
  if (!gToken) return;
  clearTimeout(gSyncTimer);
  gSyncTimer = setTimeout(() => gdrivePush().catch(() => {}), 30000);
}

gConnectBtn.addEventListener('click', gConnect);
gSyncBtn.addEventListener('click',  () => gdriveSync());
gDisconnectBtn.addEventListener('click', () => {
  gToken = null; gFileId = null; tokenClient = null;
  gSetConnected(false);
  gSetStatus('Not connected');
  showToast('Disconnected from Google Drive');
});
// Drive auto-reconnect is handled by fbAuth.onAuthStateChanged above

// ─── Toast ───────────────────────────────────
const toastEl = $('toast');
let toastTimer;
function showToast(msg, duration = 4000) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), duration);
}

// ─── Font size ───────────────────────────────
(function initFontSize() {
  const saved = localStorage.getItem('aloud_fs') || '20';
  document.documentElement.style.setProperty('--reader-fs', saved + 'px');
  const slider = $('font-slider');
  slider.value = saved;
  $('font-size-label').textContent = saved;
  slider.addEventListener('input', e => {
    const v = e.target.value;
    document.documentElement.style.setProperty('--reader-fs', v + 'px');
    $('font-size-label').textContent = v;
    localStorage.setItem('aloud_fs', v);
  });
})();

// ─── Theme ───────────────────────────────────
(function initTheme() {
  const saved = localStorage.getItem('aloud_theme') || 'dark';
  document.documentElement.setAttribute('data-theme', saved);
})();
themeBtn.addEventListener('click', () => {
  const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('aloud_theme', next);
});

// ─── Persistence ─────────────────────────────
function saveState() {
  if (!rawText) return;
  try { localStorage.setItem(STORE, JSON.stringify({ text: rawText, word: curWord, chunk: curChunk, rate, ts: Date.now() })); } catch {}
  gdriveDebouncedPush();
}

function getSaved() {
  try { return JSON.parse(localStorage.getItem(STORE)); } catch { return null; }
}

function clearSaved() {
  localStorage.removeItem(STORE);
  resumeCard.classList.remove('show');
}

let lastSaved = -1;
function maybeSave(idx) {
  if (idx - lastSaved >= 10) { lastSaved = idx; saveState(); }
}

(function checkResume() {
  const s = getSaved();
  if (!s?.text || s.text.length < 10) return;
  const pct     = s.word ? Math.round((s.word / (s.text.match(/\S+/g)?.length || 1)) * 100) : 0;
  const preview = s.text.trim().substring(0, 55).replace(/\s+/g, ' ') + '…';
  resumeSub.textContent = `${preview} · ${pct}% done`;
  resumeCard.classList.add('show');
})();

resumeBtn.addEventListener('click', () => {
  const s = getSaved();
  if (!s) return;
  textInput.value = s.text;
  checkReady();
  const si = SPEEDS.indexOf(s.rate);
  if (si >= 0) { speedIdx = si; rate = s.rate; speedBtn.textContent = Number(rate.toFixed(2)) + '×'; }
  startReading(s.word ?? 0, s.text);
});

discardBtn.addEventListener('click', clearSaved);

// ─── Autoskip ────────────────────────────────
function applyAutoskip(text) {
  let t = text;
  if (autoskip.urls)      t = t.replace(/https?:\/\/\S+/gi, '');
  if (autoskip.citations) t = t.replace(/\[\s*\d+(?:[,–\-]\s*\d+)*\s*\]/g, '')
                                .replace(/\([A-Z][a-z]+(?:\s+et\s+al\.?)?,\s*\d{4}[a-z]?\)/g, '');
  if (autoskip.parens)    t = t.replace(/\([^)]{0,120}\)/g, '');
  return t.replace(/\s+/g, ' ').trim() || text;
}

settingsBtn.addEventListener('click', () => {
  settingsPanel.classList.toggle('open');
  settingsBtn.classList.toggle('active', settingsPanel.classList.contains('open'));
});

$('skip-urls').addEventListener('change', e => { autoskip.urls = e.target.checked; if (isPlaying) restart(); });
$('skip-citations').addEventListener('change', e => { autoskip.citations = e.target.checked; if (isPlaying) restart(); });
$('skip-parens').addEventListener('change', e => { autoskip.parens = e.target.checked; if (isPlaying) restart(); });

$('ramp-toggle').addEventListener('change', e => {
  rampEnabled = e.target.checked;
  rampBadge.classList.toggle('on', rampEnabled);
  if (rampEnabled) { rampBaseRate = rate; rampWordsSpoken = 0; }
  else { rate = rampBaseRate; speedBtn.textContent = Number(rate.toFixed(2)) + '×'; }
});

// ─── Text parsing ─────────────────────────────
function stripHtml(s) {
  return s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n').replace(/<[^>]*>/g, '')
          .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function parseBlocks(raw) {
  raw = stripHtml(raw).replace(/\r\n?/g, '\n').replace(/\t/g, '  ');
  const blocks = [], lines = raw.split('\n');
  let buf = [];
  const flush = () => { const t = buf.join(' ').trim(); if (t) blocks.push({ tag: 'p', text: t }); buf = []; };
  for (const line of lines) {
    const hm = line.match(/^(#{1,3})\s+(.+)/);
    if (hm)             { flush(); blocks.push({ tag: 'h' + hm[1].length, text: hm[2].trim() }); }
    else if (!line.trim()) flush();
    else                   buf.push(line.trim());
  }
  flush();
  return blocks.filter(b => b.text.trim());
}

function esc(s) { return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

function prepareText(raw) {
  rawText = raw;
  const blocks = parseBlocks(raw);
  words = [];
  let wi = 0;
  readerContent.innerHTML = blocks.map(block => {
    const bw = block.text.match(/\S+/g) || [];
    const html = bw.map(w => { const s = `<span class="word" id="w${wi}" data-i="${wi}">${esc(w)}</span>`; words.push(w); wi++; return s; }).join(' ');
    return `<${block.tag}>${html}</${block.tag}>`;
  }).join('');

  const flat  = blocks.map(b => b.text).join(' ');
  const sents = flat.match(/[^.!?\n]+[.!?]*/g) || [flat];
  let off = 0;
  chunks = sents.flatMap(s => {
    const ws = s.trim().match(/\S+/g) || [];
    if (!ws.length) return [];
    const c = { text: s.trim(), wordStart: off, wordCount: ws.length };
    off += ws.length;
    return [c];
  });
  curChunk = 0; curWord = 0;
  updateProgress();
}

// ─── Voices ───────────────────────────────────
let voiceMap = {}; // option value → voice object, populated at load time

function loadVoices() {
  const all = speechSynthesis.getVoices();
  if (!all.length) return;

  const BLOCKLIST = /bubbles|cellos|jester|junior|organ|superstar|trinoids|whisper|wobble|zarvox|good news|rocko|boing|bad news|hysterical|bells|pipe/i;
  const rank = v => {
    if (/siri/i.test(v.name)) return -1;
    if (/enhanced|neural|premium/i.test(v.name)) return 2;
    return 1;
  };
  const label = v => v.name.split('(')[0].trim();

  const pool = all
    .map((v, i) => ({ v, i, label: label(v), rank: rank(v) }))
    .filter(({ v, label }) => v.lang.startsWith('en') && rank(v) >= 0 && !BLOCKLIST.test(label))
    .sort((a, b) => b.rank - a.rank);

  const seen = new Set();
  const unique = pool.filter(({ label }) => seen.has(label) ? false : seen.add(label));

  voiceMap = {};
  voiceSel.innerHTML = '';
  unique.forEach(({ i, v, label }) => {
    const o = document.createElement('option');
    o.value = i;
    o.textContent = label.substring(0, 22);
    voiceSel.appendChild(o);
    voiceMap[i] = v; // store voice object directly — avoids re-calling getVoices()
  });

  const pref = [...voiceSel.options].find(o =>
    /^(zoe|ava|tom|nicky|samantha|alex|kate|serena|oliver|karen|daniel)$/i.test(voiceMap[o.value]?.name.split('(')[0].trim())
  );
  if (pref) voiceSel.value = pref.value;
  voice = voiceMap[+voiceSel.value] || null;
  voicesReady = true;
}
let voicesReady = false;
function loadVoicesOnce() {
  if (voicesReady) return;
  loadVoices();
}
speechSynthesis.addEventListener('voiceschanged', loadVoicesOnce);
loadVoices();
voiceSel.addEventListener('change', () => {
  voice = voiceMap[+voiceSel.value] || null;
  if (isPlaying) {
    stopSpeech();
    // Android needs a brief gap between cancel() and speak()
    setTimeout(() => { if (isPlaying) speakChunk(); }, 120);
  }
});

// ─── Speech engine ────────────────────────────
function mark(idx) {
  document.querySelector('.word.hi')?.classList.remove('hi');
  const el = document.getElementById('w' + idx);
  if (el) { el.classList.add('hi'); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  curWord = idx;
  updateProgress();
  maybeSave(idx);
}

function speakChunk() {
  elApiKey ? speakChunkEL() : speakChunkWS();
}

function speakChunkWS() {
  if (curChunk >= chunks.length) { finish(); return; }
  const ch = chunks[curChunk], myId = ++uid;
  const spokenText = applyAutoskip(ch.text);
  const u  = new SpeechSynthesisUtterance(spokenText);
  u.rate = rate;
  if (voice) u.voice = voice;

  let boundaryWorking = false;
  let timerId = null;

  u.onstart = () => {
    if (myId !== uid) return;
    const startTime = Date.now();
    const msPerWord = 60000 / (150 * rate);
    timerId = setInterval(() => {
      if (myId !== uid) { clearInterval(timerId); return; }
      if (boundaryWorking) { clearInterval(timerId); return; }
      const wi = Math.min(ch.wordCount - 1, Math.floor((Date.now() - startTime) / msPerWord));
      mark(ch.wordStart + wi);
    }, 100);
  };

  u.onboundary = e => {
    if (myId !== uid || e.name !== 'word') return;
    if (!boundaryWorking) { boundaryWorking = true; clearInterval(timerId); }
    const before = ch.text.slice(0, e.charIndex).match(/\S+/g) || [];
    mark(ch.wordStart + before.length);
  };

  u.onend = () => {
    clearInterval(timerId);
    if (myId !== uid || !isPlaying) return;
    if (rampEnabled) {
      rampWordsSpoken += ch.wordCount;
      const steps   = Math.floor(rampWordsSpoken / 500);
      const newRate = Math.min(3.0, rampBaseRate + steps * 0.1);
      if (newRate !== rate) { rate = newRate; speedBtn.textContent = Number(rate.toFixed(2)) + '×'; }
    }
    curChunk++;
    if (curChunk < chunks.length) curWord = chunks[curChunk].wordStart;
    speakChunkWS();
  };

  u.onerror = e => { clearInterval(timerId); if (e.error !== 'interrupted') console.warn('TTS:', e.error); };
  speechSynthesis.speak(u);
}

function stopSpeech() {
  uid++;
  speechSynthesis.cancel();
  if (currentAudio) { currentAudio.pause(); currentAudio = null; }
  hlTimers.forEach(clearTimeout); hlTimers = [];
  elPrefetch = null;
}
function restart() { stopSpeech(); speakChunk(); }

function finish() {
  isPlaying = false; setPlay(false);
  document.querySelector('.word.hi')?.classList.remove('hi');
  progressFill.style.width = '100%';
  document.body.classList.remove('playing');
  clearSaved();
}

function seekTo(wordIdx) {
  const wasPlaying = isPlaying;
  stopSpeech(); isPlaying = false;
  document.querySelector('.word.hi')?.classList.remove('hi');
  curWord  = Math.max(0, Math.min(wordIdx, words.length - 1));
  curChunk = Math.max(0, chunks.findIndex(c => curWord >= c.wordStart && curWord < c.wordStart + c.wordCount));
  mark(curWord);
  if (wasPlaying) { isPlaying = true; setPlay(true); speakChunk(); }
}

// ─── UI helpers ───────────────────────────────
function setPlay(on) {
  icoPlay.style.display  = on ? 'none'  : 'block';
  icoPause.style.display = on ? 'block' : 'none';
  if (on) document.body.classList.add('playing');
  else    document.body.classList.remove('playing');
}

function fmt(s) { const m = Math.floor(s/60), sec = Math.floor(s%60); return `${m}:${String(sec).padStart(2,'0')}`; }

function updateProgress() {
  const pct = words.length ? curWord / words.length : 0;
  const tot = (words.length / (130 * rate)) * 60;
  progressFill.style.width = (pct * 100) + '%';
  timeCur.textContent = fmt(pct * tot);
  timeTot.textContent = fmt(tot);
}

// ─── Controls ─────────────────────────────────
playpause.addEventListener('click', () => {
  if (isPlaying) { isPlaying = false; stopSpeech(); setPlay(false); saveState(); }
  else           { isPlaying = true;  setPlay(true); speakChunk(); }
});

speedBtn.addEventListener('click', () => {
  speedIdx = (speedIdx + 1) % SPEEDS.length;
  rate = SPEEDS[speedIdx];
  speedBtn.textContent = Number(rate.toFixed(2)) + '×';
  if (isPlaying) restart();
});

const SKIP_WORDS = () => Math.round(15 * 2.5 * rate); // ~15s at current rate

btnBack.addEventListener('click', () => seekTo(Math.max(0, curWord - SKIP_WORDS())));
btnFwd.addEventListener('click',  () => seekTo(Math.min(words.length - 1, curWord + SKIP_WORDS())));

progressWrap.addEventListener('click', e => {
  const pct = (e.clientX - progressWrap.getBoundingClientRect().left) / progressWrap.offsetWidth;
  seekTo(Math.floor(pct * words.length));
});

readerContent.addEventListener('click', e => {
  const sp = e.target.closest('.word');
  if (sp) seekTo(parseInt(sp.dataset.i));
});

// ─── File handling ────────────────────────────
async function handleFile(file) {
  if (!file) return;
  if (file.name.toLowerCase().endsWith('.pdf')) {
    loadingEl.classList.add('show');
    try { textInput.value = await extractPDF(file); }
    catch { alert('Could not read this PDF. Try another file.'); return; }
    finally { loadingEl.classList.remove('show'); }
  } else {
    textInput.value = await file.text();
  }
  fileNameEl.textContent = file.name;
  filePill.classList.add('show');
  checkReady();
}

fileInput.addEventListener('change', async e => {
  await handleFile(e.target.files[0]);
});

clearFile.addEventListener('click', e => {
  e.preventDefault();
  fileInput.value = '';
  textInput.value = '';
  filePill.classList.remove('show');
  checkReady();
});

textInput.addEventListener('input', checkReady);
function checkReady() { startBtn.disabled = textInput.value.trim().length < 10; }

// ─── Drag & drop ──────────────────────────────
importScreen.addEventListener('dragenter', e => { e.preventDefault(); dropZoneEl.classList.add('drag-over'); });
importScreen.addEventListener('dragover',  e => { e.preventDefault(); });
importScreen.addEventListener('dragleave', e => { if (!importScreen.contains(e.relatedTarget)) dropZoneEl.classList.remove('drag-over'); });
importScreen.addEventListener('drop', async e => {
  e.preventDefault();
  dropZoneEl.classList.remove('drag-over');
  await handleFile(e.dataTransfer?.files[0]);
});

// ─── Import flow ──────────────────────────────
startBtn.addEventListener('click', () => {
  const raw = textInput.value.trim();
  if (!raw) return;
  startReading(0, raw);
});

function startReading(startWord, raw) {
  const text = raw || textInput.value.trim();
  if (!text) return;
  prepareText(text);
  rampWordsSpoken = 0; rampBaseRate = rate;
  importScreen.classList.remove('active');
  readerScreen.classList.add('active');
  player.classList.add('on');
  headerEl.classList.add('line');
  backBtn.style.display = 'flex';
  if (startWord > 0) seekTo(startWord);
  isPlaying = true; setPlay(true); speakChunk();
  saveState();
}

backBtn.addEventListener('click', () => {
  stopSpeech(); isPlaying = false; setPlay(false);
  saveState();
  readerScreen.classList.remove('active');
  importScreen.classList.add('active');
  player.classList.remove('on');
  headerEl.classList.remove('line');
  backBtn.style.display = 'none';
  document.body.classList.remove('playing');
});

// ─── PDF extraction ───────────────────────────
async function extractPDF(file) {
  if (!window.pdfjsLib) {
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }
  const pdf   = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  const parts = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page    = await pdf.getPage(p);
    const content = await page.getTextContent();
    if (!content.items.length) continue;

    // group items into lines by y-position (3px tolerance)
    const lineMap = [];
    for (const item of content.items) {
      if (!item.str.trim()) continue;
      const y    = item.transform[5];
      const size = item.height || Math.abs(item.transform[3]) || 12;
      const x    = item.transform[4];
      const existing = lineMap.find(l => Math.abs(l.y - y) <= 3);
      if (existing) {
        existing.items.push({ x, str: item.str, size });
      } else {
        lineMap.push({ y, items: [{ x, str: item.str, size }] });
      }
    }
    lineMap.sort((a, b) => b.y - a.y);

    // find modal (body) font size
    const sizeCounts = {};
    for (const line of lineMap) {
      for (const it of line.items) {
        const s = Math.round(it.size);
        sizeCounts[s] = (sizeCounts[s] || 0) + 1;
      }
    }
    const bodySize = +Object.entries(sizeCounts).sort((a,b) => b[1]-a[1])[0][0];

    const pageLines = [];
    let prevY = null;
    let prevSize = bodySize;
    for (const line of lineMap) {
      // sort items left-to-right within the line
      line.items.sort((a, b) => a.x - b.x);
      const text = line.items.map(it => it.str).join(' ').trim();
      if (!text) continue;
      const avgSize = line.items.reduce((s, it) => s + it.size, 0) / line.items.length;
      const ratio   = avgSize / bodySize;

      // insert blank line on large vertical gap (paragraph break)
      if (prevY !== null) {
        const gap = prevY - line.y;
        const lineH = Math.max(prevSize, avgSize);
        if (gap > lineH * 1.5) pageLines.push('');
      }

      // prefix headers
      let prefix = '';
      if (ratio >= 1.6)      prefix = '# ';
      else if (ratio >= 1.3) prefix = '## ';
      else if (ratio >= 1.1) prefix = '### ';

      pageLines.push(prefix + text);
      prevY    = line.y;
      prevSize = avgSize;
    }
    parts.push(pageLines.join('\n'));
  }
  return parts.join('\n\n');
}

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = rej;
    document.head.appendChild(s);
  });
}

// ─── Keyboard ─────────────────────────────────
document.addEventListener('keydown', e => {
  if (e.target === textInput) return;
  if (e.code === 'Space')       { e.preventDefault(); playpause.click(); }
  else if (e.code === 'ArrowLeft')  btnBack.click();
  else if (e.code === 'ArrowRight') btnFwd.click();
});

// ─── PWA ──────────────────────────────────────
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
