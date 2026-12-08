// ============================================================================
// Project B59: The Vault · lightweight cookie / privacy consent banner
// ----------------------------------------------------------------------------
// One-time notice, remembers the choice in localStorage, links to privacy.html.
// Privacy-preserving by default. Nothing extra is loaded on dismiss.
// ============================================================================
(function () {
  var KEY = 'b59_vault_consent';
  try { if (localStorage.getItem(KEY)) return; } catch (e) { return; }

  var css = document.createElement('style');
  css.textContent =
    '@media(max-width:640px){' +
    '#b59-consent{left:8px!important;right:8px!important;width:auto!important;transform:none!important;' +
    'max-width:none!important;max-height:112px!important;padding:8px 10px!important;gap:8px!important;' +
    'flex-wrap:nowrap!important;align-items:center!important;border-radius:8px!important;' +
    'font-size:11px!important;line-height:1.35!important;justify-content:flex-start!important;}' +
    '#b59-consent .b59-consent-msg{flex:1 1 auto!important;min-width:0!important;max-height:92px!important;overflow-y:auto!important;}' +
    '#b59-consent button{padding:8px 12px!important;font-size:11px!important;letter-spacing:.04em!important;}' +
    '}';
  (document.head || document.documentElement).appendChild(css);

  var bar = document.createElement('div');
  bar.id = 'b59-consent';
  bar.setAttribute('role', 'dialog');
  bar.setAttribute('aria-label', 'Cookie & privacy notice');
  bar.style.cssText =
    'position:fixed;left:50%;transform:translateX(-50%);bottom:64px;z-index:100001;' +
    'width:calc(100% - 32px);max-width:640px;box-sizing:border-box;' +
    'background:linear-gradient(180deg,#101A2E,#0A0E1A);border:1px solid rgba(203,238,27,.35);' +
    'border-radius:12px;color:#EDEAE0;font-family:"IBM Plex Mono",monospace;font-size:13px;line-height:1.55;' +
    'padding:16px 18px;display:flex;flex-wrap:wrap;align-items:center;gap:12px;justify-content:center;' +
    'box-shadow:0 10px 40px rgba(0,0,0,.6);';

  var msg = document.createElement('div');
  msg.className = 'b59-consent-msg';
  msg.style.cssText = 'flex:1 1 320px;min-width:260px;';
  msg.innerHTML =
    '🔒 The Archive keeps only <b>essential local storage</b> for your preferences ' +
    '(radio, settings). Typefaces are files on this site, not a request to Google. ' +
    'Live IRC, if you open it, connects to our own server. ' +
    '<b>No tracking, no analytics, and we never sell your data.</b> ' +
    '<a href="privacy.html" style="color:#AEC44E;text-decoration:underline;">Privacy &amp; Cookie Policy</a>.';
  bar.appendChild(msg);

  function dismiss() {
    try { localStorage.setItem(KEY, new Date().toISOString()); } catch (e) {}
    if (bar.parentNode) bar.parentNode.removeChild(bar);
  }

  var btn = document.createElement('button');
  btn.textContent = 'Got it';
  btn.style.cssText =
    'flex:0 0 auto;background:#AEC44E;color:#0A0E1A;border:none;border-radius:6px;' +
    'font-family:"IBM Plex Mono",monospace;font-weight:600;font-size:12px;letter-spacing:1px;' +
    'padding:10px 22px;cursor:pointer;text-transform:uppercase;';
  btn.onclick = dismiss;
  bar.appendChild(btn);

  function mount() { document.body.appendChild(bar); }
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);
})();
