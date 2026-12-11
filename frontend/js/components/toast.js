import { sound } from '../audio.js';

export function showToast(message, type = 'info', duration = 3500) {
  const root = document.getElementById('toast-root');
  if (!root) return;

  if (type === 'error') {
    sound.playError();
  }

  const toast = document.createElement('div');
  toast.className = `ds-toast ds-toast--${type}`;
  toast.textContent = message;
  root.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('ds-toast--leaving');
    setTimeout(() => toast.remove(), 260);
  }, duration);
}
