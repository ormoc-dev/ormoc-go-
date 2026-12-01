import { getEnv } from './env.js';

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;

  const env = getEnv();
  const version = encodeURIComponent(env.APP_VERSION || '0.1.0');
  const register = () => {
    navigator.serviceWorker
      .register(`./sw.js?v=${version}`)
      .catch((err) => console.warn('[OrmocGo] SW register failed', err));
  };

  // boot() waits on env first, so `load` has often already fired.
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register);
}

export function applyPwaMeta() {
  const env = getEnv();
  const theme = document.querySelector('meta[name="theme-color"]');
  if (theme) theme.setAttribute('content', env.PWA_THEME_COLOR || '#ffffff');

  if (document.title === 'OrmocGo' || !document.title) {
    document.title = env.PWA_NAME || env.APP_NAME || 'OrmocGo';
  }
}
