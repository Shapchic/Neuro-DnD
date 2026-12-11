import { t } from '../i18n.js';
import { bonfireEffects, crestIcon } from './shared.js';

export function loginPage() {
  return `
    <div class="min-h-screen relative flex items-center justify-center p-6 overflow-hidden bg-[#0b0d10]">
      <img src="/assets/art/menu_campfire.webp" alt="" class="absolute inset-0 w-full h-full object-cover pixel-art opacity-75 vivid-art" />
      <div class="absolute inset-0 bg-gradient-to-b from-[#0b0d10]/55 via-[#0b0d10]/30 to-[#0b0d10]/75"></div>
      ${bonfireEffects('login')}

      <div class="relative z-10 w-full max-w-md page-enter">
        <button id="back" class="ds-nav-link mb-6 inline-flex items-center gap-2">&larr; ${t('back')}</button>

        <div class="grimoire-card p-8 sm:p-10 backdrop-blur-md !bg-[#0d1015]/82">
          <div class="text-center mb-8">
            <div class="w-12 h-12 mx-auto mb-4 flex items-center justify-center border border-[#c88b3a]/50 bg-[#0b0d10]/80 text-[#c88b3a]">
              ${crestIcon('w-6 h-6')}
            </div>
            <h2 class="font-display text-2xl sm:text-3xl text-[#efe7d6] uppercase tracking-widest">${t('login')}</h2>
            <p class="font-lore italic text-lg text-[#b4ab9c] mt-1">${t('welcomeBack')}</p>
            <div class="ornament-divider mt-4"><span class="ornament-diamond"></span></div>
          </div>

          <form id="loginForm" class="space-y-5">
            <div>
              <label class="block text-xs uppercase tracking-[0.14em] text-[#cfc6b6] mb-2">${t('email')}</label>
              <input type="email" name="email" placeholder="wanderer@lordran.org" class="ds-input" required />
            </div>
            <div>
              <label class="block text-xs uppercase tracking-[0.14em] text-[#cfc6b6] mb-2">${t('password')}</label>
              <input type="password" name="password" placeholder="••••••••" class="ds-input" required />
            </div>
            <div class="flex items-center justify-between text-xs text-[#a8a093]">
              <label class="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" class="accent-[#c88b3a]">
                <span>${t('rememberMe')}</span>
              </label>
              <span class="opacity-65">${t('forgotPassword')}</span>
            </div>
            <button type="submit" class="btn-ember w-full mt-2">${t('login')}</button>

            <div class="text-center text-sm text-[#a8a093] pt-4 border-t border-[#c88b3a]/15">
              ${t('needAccount')}
              <button type="button" id="goRegister" class="text-[#c88b3a] hover:text-[#e3a857] ml-1 underline underline-offset-4">${t('register')}</button>
            </div>
          </form>
        </div>
      </div>
    </div>`;
}

export function registerPage() {
  return `
    <div class="min-h-screen relative flex items-center justify-center p-6 overflow-hidden bg-[#0b0d10]">
      <img src="/assets/art/menu_adventure.webp" alt="" class="absolute inset-0 w-full h-full object-cover pixel-art opacity-70 vivid-art" />
      <div class="absolute inset-0 bg-gradient-to-b from-[#0b0d10]/55 via-[#0b0d10]/30 to-[#0b0d10]/75"></div>
      ${bonfireEffects('register')}

      <div class="relative z-10 w-full max-w-md page-enter">
        <button id="back" class="ds-nav-link mb-6 inline-flex items-center gap-2">&larr; ${t('back')}</button>

        <div class="grimoire-card p-8 sm:p-10 backdrop-blur-md !bg-[#0d1015]/82">
          <div class="text-center mb-7">
            <div class="w-12 h-12 mx-auto mb-4 flex items-center justify-center border border-[#c88b3a]/50 bg-[#0b0d10]/80 text-[#c88b3a]">
              ${crestIcon('w-6 h-6')}
            </div>
            <h2 class="font-display text-2xl sm:text-3xl text-[#efe7d6] uppercase tracking-widest">${t('register')}</h2>
            <p class="font-lore italic text-lg text-[#b4ab9c] mt-1">${t('createYourAccount')}</p>
            <div class="ornament-divider mt-4"><span class="ornament-diamond"></span></div>
          </div>

          <form id="registerForm" class="space-y-4" novalidate>
            <div>
              <label class="block text-xs uppercase tracking-[0.14em] text-[#cfc6b6] mb-1.5">Никнейм</label>
              <input id="regUsername" type="text" name="username" placeholder="Siegward_77" minlength="3" maxlength="24" class="ds-input" required />
              <div id="regUsernameHint" class="field-hint field-hint--muted">От 3 до 24 символов: буквы, цифры, «_» или «-»</div>
            </div>

            <div>
              <label class="block text-xs uppercase tracking-[0.14em] text-[#cfc6b6] mb-1.5">${t('email')}</label>
              <input id="regEmail" type="email" name="email" placeholder="wanderer@example.com" class="ds-input" required />
              <div id="regEmailHint" class="field-hint field-hint--muted">Укажи действующий адрес электронной почты</div>
            </div>

            <div>
              <label class="block text-xs uppercase tracking-[0.14em] text-[#cfc6b6] mb-1.5">${t('password')}</label>
              <input id="regPassword" type="password" name="password" placeholder="Минимум 6 символов" class="ds-input" required minlength="6" />
              <div class="mt-2 h-1 bg-white/10 overflow-hidden">
                <div id="regPassBar" class="h-full w-0 transition-all duration-300"></div>
              </div>
              <div id="regPassHint" class="field-hint field-hint--muted">Минимум 6 символов (лучше с цифрами и заглавными)</div>
            </div>

            <div>
              <label class="block text-xs uppercase tracking-[0.14em] text-[#cfc6b6] mb-1.5">${t('confirmPassword')}</label>
              <input id="regConfirm" type="password" name="confirmPassword" placeholder="Повторите пароль" class="ds-input" required minlength="6" />
              <div id="regConfirmHint" class="field-hint field-hint--muted"></div>
            </div>

            <button type="submit" class="btn-ember w-full mt-2">${t('createAccount')}</button>

            <div class="text-center text-sm text-[#a8a093] pt-4 border-t border-[#c88b3a]/15">
              ${t('alreadyHaveAccount')}
              <button type="button" id="goLogin" class="text-[#c88b3a] hover:text-[#e3a857] ml-1 underline underline-offset-4">${t('login')}</button>
            </div>
          </form>
        </div>
      </div>
    </div>`;
}
