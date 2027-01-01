// The guide for new users: agree, get one key, start watching. Opens once after installing,
// and again from the menu or Settings for as long as no key is saved.
import { getSettings, saveSettings } from './lib/settings.js';
import { languageName } from './lib/languages.js';
import { PROVIDERS, hasKey } from './lib/search.js';

const $ = (id) => document.getElementById(id);
const settings = await getSettings();

// Each step is text, or [text before, link text, address, text after].
const SERVICES = [
  {
    id: 'subdl', note: 'Easiest', setting: 'subdlKey', steps: [
      ['', 'Create a free SubDL account', 'https://subdl.com/panel/register', ' and sign in.'],
      ['Open ', 'your SubDL key page', 'https://subdl.com/panel/api', '.'],
      'Copy the key it shows, come back here and paste it below.'
    ]
  },
  {
    id: 'subsource', note: 'Most searches a day', setting: 'subsourceKey', steps: [
      ['Open ', 'SubSource', 'https://subsource.net/api-docs', ', then create a free account and sign in.'],
      'Go to your account and open the API tab.',
      'Create a key, copy it, come back here and paste it below.'
    ]
  },
  {
    id: 'opensubtitles', note: 'Few downloads a day', setting: 'opensubtitlesKey', steps: [
      ['Create a free account on ', 'OpenSubtitles.com', 'https://www.opensubtitles.com/', '. Confirm it in the email they send you.'],
      ['Open ', 'API consumers', 'https://www.opensubtitles.com/en/consumers', ' and click New consumer.'],
      'Type any name, such as SuperSubs. Turn on “Allow anonymous” and save.',
      'Copy the API key, come back here and paste it below.'
    ]
  }
];
const providerOf = (service) => PROVIDERS.find((p) => p.id === service.id);
let service = SERVICES.find((s) => settings[s.setting]) || SERVICES[0];

function say(text, kind = '') { $('result').textContent = text; $('result').className = kind; }

function step(parts) {
  const li = document.createElement('li');
  const text = document.createElement('span');
  if (typeof parts === 'string') text.textContent = parts;
  else text.append(parts[0], Object.assign(document.createElement('a'), { textContent: parts[1], href: parts[2], target: '_blank', rel: 'noreferrer' }), parts[3]);
  li.append(text);
  return li;
}

function choose(next) {
  service = next;
  for (const b of $('services').children) b.setAttribute('aria-pressed', String(b.dataset.id === service.id));
  $('how').replaceChildren(...service.steps.map(step));
  $('key').value = settings[service.setting];
  say('');
}

function show() {
  const ready = settings.consent && hasKey(settings);
  $('agree').hidden = settings.consent;
  $('agreed').hidden = !settings.consent;
  $('keys').disabled = !settings.consent;
  $('keyFirst').hidden = settings.consent;
  $('watchFirst').hidden = ready;
  $('watch').hidden = !ready;
  $('step-agree').classList.toggle('finished', settings.consent);
  $('step-key').classList.toggle('finished', hasKey(settings));
  $('languages').textContent = settings.languages.map(languageName).join(', ');
  return ready;
}

$('services').replaceChildren(...SERVICES.map((s) => {
  const b = Object.assign(document.createElement('button'), { type: 'button', textContent: providerOf(s).name });
  b.dataset.id = s.id;
  b.append(Object.assign(document.createElement('small'), { textContent: s.note }));
  b.addEventListener('click', () => choose(s));
  return b;
}));

$('agree').addEventListener('click', async () => {
  settings.consent = true;
  await saveSettings({ consent: true });
  show();
  $('step-key').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

let checking = false;
async function check() {
  const key = $('key').value.trim();
  const now = service;
  if (!key) return say('Paste a key first.', 'bad');
  if (checking) return;
  checking = true;
  $('save').disabled = true;
  say('Checking the key…');
  try {
    await providerOf(now).check({ ...settings, [now.setting]: key, opensubtitlesUser: '', opensubtitlesPassword: '' });
    settings[now.setting] = key;
    await saveSettings({ [now.setting]: key });
    show();
    if (service === now) say('The key works and is saved. You are ready.', 'good');
    $('step-watch').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (e) { if (service === now) say(e.message, 'bad'); }
  checking = false;
  $('save').disabled = false;
}
$('save').addEventListener('click', check);
$('key').addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
$('key').addEventListener('input', () => { if (!checking) say(''); });
$('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

// Settings may be open next to this page.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  for (const name of ['consent', 'languages', ...SERVICES.map((s) => s.setting)]) {
    if (changes[name]) settings[name] = changes[name].newValue ?? (name === 'languages' ? settings.languages : name === 'consent' ? false : '');
  }
  show();
});

choose(service);
show();
