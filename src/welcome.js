// The guide for new users: agree, get one key, start watching. Opens once after installing,
// and again from the menu or Settings for as long as no key is saved.
import { getSettings, saveSettings } from './lib/settings.js';
import { languageName } from './lib/languages.js';
import { BROWSER } from './lib/browser.js';
import { PROVIDERS, hasKey } from './lib/search.js';
import { cleanAddress, originOf } from './providers/bazarr.js';

const $ = (id) => document.getElementById(id);
const settings = await getSettings();

const SERVER = 'http://localhost:6767';
// Only this computer can reach the server, which has no login until step 4.
const INSTALL = 'docker run -d --name bazarr --restart unless-stopped -p 127.0.0.1:6767:6767 -v bazarr-config:/config ghcr.io/lavx/bazarr:latest';

// Each step is text, or [text before, link text, address, text after, command to copy].
// An address that starts with / is a page of the user's own server.
const SERVICES = [
  {
    id: 'subdl', note: 'Easiest', setting: 'subdlKey', steps: [
      ['', 'Create a free SubDL account', 'https://subdl.com/panel/register', ' and sign in.'],
      ['Open ', 'your SubDL key page', 'https://subdl.com/panel/api', '.'],
      'Click Copy API key, come back here and paste it below.'
    ]
  },
  {
    id: 'subsource', note: 'Most searches a day', setting: 'subsourceKey', steps: [
      ['Open ', 'SubSource', 'https://subsource.net/api-docs', ', then create a free account and sign in.'],
      'Go to your account and open API & Plans.',
      'Under Credentials, create a key if there is none yet. Copy it with the button next to it, come back here and paste it below.'
    ]
  },
  {
    id: 'opensubtitles', note: 'Few downloads a day', setting: 'opensubtitlesKey', steps: [
      ['Open ', 'OpenSubtitles.com', 'https://www.opensubtitles.com/', ', go to the log-in window and click Sign up. Confirm your free account in the email they send you, then log in.'],
      ['Open ', 'API consumers', 'https://www.opensubtitles.com/en/consumers', ' and click New consumer.'],
      'Type any name, such as SuperSubs. Keep “Allow anonymous downloads” on and click Save.',
      'Copy the API key from the list, come back here and paste it below.'
    ]
  },
  {
    id: 'bazarr', note: 'Advanced: runs on your own computer and searches many subtitle sites at once', setting: 'bazarrKey', steps: [
      ['Install ', 'Docker Desktop', 'https://www.docker.com/products/docker-desktop/', ' and start it. It is a free program for personal use that runs servers such as Bazarr+.'],
      ['Open a terminal (PowerShell on Windows), paste this command once and press Enter:', '', '', '', INSTALL],
      ['Wait a minute, then open ', 'your Bazarr+', '/', '. In its setup choose “Find subtitles for anything, on demand”, pick your languages and turn on subtitle providers that have them. Skip the rest.'],
      ['Open ', 'Settings > General', '/settings/general', '. Under Security, set Authentication to Form, choose a user name and password, and save.'],
      ['Open ', 'Distribution Hub', '/distribution-hub', ' and click “Enable now” in the yellow box.'],
      ['Restart Bazarr+ with this command, then wait a minute:', '', '', '', 'docker restart bazarr'],
      ['Open ', 'Distribution Hub', '/distribution-hub', ' again and click the API Keys tab, then New key on the right.'],
      'Type SuperSubs as the name and change the tier from Free to Unlimited. Leave the other boxes as they are and click Create key.',
      'Copy the key right away, because it is shown only once. Come back here and paste it below. The API key under Settings > General is a different one and does not work here.'
    ]
  }
];
// Real screenshots of the steps, by step number, in src/guide/<service>-<step>.webp. They must not
// show a key, an email address, an account name or a server address. A step without one shows only its text.
const PICTURES = {
  subdl: {
    1: 'The SubDL sign-up form, with the Create an account button at the bottom',
    2: 'The top of the SubDL account page, with the API tab open',
    3: 'The list of API keys on SubDL, with the Copy API key button'
  },
  subsource: {
    1: 'The SubSource form for a new account, with the Create Account button at the bottom',
    2: 'The menu of a SubSource account, with API & Plans chosen',
    3: 'The Credentials box on SubSource. The key is covered here, and the copy button is to the right of it'
  },
  opensubtitles: {
    1: 'The OpenSubtitles log-in window, with the Sign up button on the right',
    2: 'The API consumers page of OpenSubtitles, with the New consumer button below the list',
    3: 'The form for a new consumer, with “Allow anonymous downloads” on and the Save button below',
    4: 'The list of consumers, with the API key column in the middle. The key is covered here'
  },
  bazarr: {
    1: 'The Docker Desktop page, with the Download Docker Desktop button',
    3: 'The first question of the Bazarr+ setup. “Find subtitles for anything, on demand” is the second answer',
    4: 'The Security settings of Bazarr+. Authentication is set to Form, with the Username and Password boxes below it',
    7: 'The Distribution Hub page of Bazarr+, with the API Keys tab open',
    8: 'The Create API key window of Bazarr+ before it is filled in. Name and Tier are at the top, Create key is at the bottom'
  }
};
const providerOf = (service) => PROVIDERS.find((p) => p.id === service.id);
// Settings links straight to the Bazarr+ steps.
let service = SERVICES.find((s) => `#${s.id}` === location.hash) || SERVICES.find((s) => settings[s.setting]) || SERVICES[0];

function say(text, kind = '') { $('result').textContent = text; $('result').className = kind; }

function commandBox(command) {
  const box = Object.assign(document.createElement('span'), { className: 'command' });
  const copy = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Copy' });
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(command); copy.textContent = 'Copied'; } catch { copy.textContent = 'Select it and press Ctrl+C'; }
    setTimeout(() => { copy.textContent = 'Copy'; }, 2000);
  });
  box.append(Object.assign(document.createElement('code'), { textContent: command }), copy);
  return box;
}

function picture(number) {
  const alt = PICTURES[service.id]?.[number];
  if (!alt) return '';
  const src = `guide/${service.id}-${number}.webp`;
  const link = Object.assign(document.createElement('a'), { className: 'picture', href: src, title: 'Show larger' });
  link.addEventListener('click', (e) => {
    e.preventDefault();
    Object.assign($('largeImage'), { src, alt });
    $('large').showModal(); // Esc closes it, and the focus goes back to the small picture
  });
  link.append(Object.assign(document.createElement('img'), { src, alt }));
  return link;
}

function step(parts, index) {
  const li = document.createElement('li');
  const text = document.createElement('span');
  if (typeof parts === 'string') text.textContent = parts;
  else {
    const [before, name, address, after, command] = parts;
    text.append(before);
    if (name) text.append(Object.assign(document.createElement('a'), { textContent: name, href: address.startsWith('/') ? (cleanAddress(settings.bazarrUrl) || SERVER) + address : address, target: '_blank', rel: 'noreferrer' }), after);
    if (command) text.append(commandBox(command));
  }
  text.append(picture(index + 1));
  li.append(text);
  return li;
}

function choose(next) {
  service = next;
  for (const b of $('services').children) b.setAttribute('aria-pressed', String(b.dataset.id === service.id));
  $('how').replaceChildren(...service.steps.map(step));
  $('key').value = settings[service.setting];
  $('server').hidden = service.id !== 'bazarr';
  $('address').value = settings.bazarrUrl || SERVER;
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
  const values = { [now.setting]: key };
  let old;
  if (now.id === 'bazarr') {
    values.bazarrUrl = cleanAddress($('address').value);
    if (!values.bazarrUrl) return say(`Type the address of your server, such as ${SERVER}. On the internet, it must start with https.`, 'bad');
    old = originOf(settings.bazarrUrl);
    // Chrome asks the user. It only does so straight after a click, so nothing may be awaited before this.
    checking = true;
    const allowed = await chrome.permissions.request({ origins: [originOf(values.bazarrUrl)] }).catch(() => false);
    checking = false;
    if (!allowed) return say(`${BROWSER} needs your permission to reach that address. Click “Check and save” again and choose Allow.`, 'bad');
  }
  checking = true;
  $('save').disabled = true;
  say('Checking the key…');
  try {
    await providerOf(now).check({ ...settings, ...values, opensubtitlesUser: '', opensubtitlesPassword: '' });
    Object.assign(settings, values);
    await saveSettings(values);
    // Chrome should not keep allowing an address that is no longer used.
    if (old && old !== originOf(values.bazarrUrl)) chrome.permissions.remove({ origins: [old] }).catch(() => {});
    show();
    if (service === now) say('The key works and is saved. You are ready.', 'good');
    $('step-watch').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (e) { if (service === now) say(e.message, 'bad'); }
  checking = false;
  $('save').disabled = false;
}
$('save').addEventListener('click', check);
for (const id of ['key', 'address']) {
  $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
  $(id).addEventListener('input', () => { if (!checking) say(''); });
}
// A click anywhere closes it, the dark area around the picture included.
$('large').addEventListener('click', () => $('large').close());
$('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

// Settings may be open next to this page.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  for (const name of ['consent', 'languages', 'bazarrUrl', ...SERVICES.map((s) => s.setting)]) {
    if (changes[name]) settings[name] = changes[name].newValue ?? (name === 'languages' ? settings.languages : name === 'consent' ? false : '');
  }
  show();
});

for (const el of document.querySelectorAll('.browser')) el.textContent = BROWSER;
choose(service);
show();
if (location.hash) $('step-key').scrollIntoView();
