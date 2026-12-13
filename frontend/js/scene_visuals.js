import {
  state,
  getActiveHero,
  saveActiveSession,
  saveCampaignCheckpoint,
  buildCheckpointPayload,
} from './state.js';
import { api } from './api.js';
import { t } from './i18n.js';
import {
  pushSceneImage,
  setImageLoading,
  updateSceneImageHost,
} from './image_display.js';

let sceneIllustrationInFlight = false;

export function extractCleanSceneNarrative(text) {
  return String(text || '')
    .replace(
      /^#{1,4}\s*(?:Часть\s+\S+(?:\s*[:\-–]\s*Сцен[а-я]*)?|Part\s+\S+(?:\s*[:\-–]\s*Scene)?|Сцена|Scene)[^\n]*\r?\n?/i,
      ''
    )
    .split(
      /(?:^|\n)(?:#{1,4}\s*(?:Часть\s+\S+|Part\s+\S+|Варианты\s+действий|Действия|Action\s+Options|Actions)|\*?Подсказки:\*?|\*?Actions:\*?|1\.\s)/i
    )[0]
    .replace(/«[^»]{8,}»|"[^"]{8,}"/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

export function buildHeroSceneVisualPayload(rawText, activeHero, explicitHeroInScene = null) {
  if (!activeHero) return {};
  const heroAppearance = String(activeHero.appearance || activeHero.description || '').trim();
  const heroAvatarUrl =
    activeHero.avatarUrl && String(activeHero.avatarUrl).startsWith('/data/images/')
      ? String(activeHero.avatarUrl).trim()
      : null;
  if (!heroAvatarUrl && !heroAppearance) return {};

  let heroInScene;
  if (typeof explicitHeroInScene === 'boolean') {
    heroInScene = explicitHeroInScene;
  } else {
    const heroNameLower = String(activeHero.name || '').trim().toLowerCase();
    const lowerScene = String(rawText || '').toLowerCase();
    const escapedHeroName = heroNameLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const heroNameRe =
      heroNameLower.length >= 2
        ? new RegExp(`(?:^|[^a-zа-яё0-9_])${escapedHeroName}(?:$|[^a-zа-яё0-9_])`, 'i')
        : null;
    const HERO_IN_SCENE_RE =
      /(?:^|[\s,.!?;:«"'(])(ты|тебя|тебе|тобой|твой|твоя|твоё|твое|твои|герой|героя|герою|персонаж|персонажа|путник|искатель|you|your|yourself|hero|character|adventurer|protagonist)(?:$|[\s,.!?;:»"')])/i;
    heroInScene = Boolean((heroNameRe && heroNameRe.test(lowerScene)) || HERO_IN_SCENE_RE.test(lowerScene));
  }

  if (!heroInScene) return {};
  const out = { hero_in_scene: true };
  if (heroAvatarUrl) out.hero_avatar_url = heroAvatarUrl;
  if (heroAppearance) out.hero_appearance = heroAppearance;
  return out;
}

function snapshotVisualContext() {
  return {
    userCode: state.user?.user_code || null,
    campaignId: state.currentCampaign?.id ? String(state.currentCampaign.id) : null,
    roomCode: state.currentRoom?.room_code || null,
  };
}

function isSameVisualContext(ctx) {
  if (!ctx) return true;
  const curUser = state.user?.user_code || null;
  const curCampaign = state.currentCampaign?.id ? String(state.currentCampaign.id) : null;
  const curRoom = state.currentRoom?.room_code || null;
  return curUser === ctx.userCode && curCampaign === ctx.campaignId && curRoom === ctx.roomCode;
}

function persistVisualCheckpointAndRoom(url, title, ctx = null) {
  if (ctx && !isSameVisualContext(ctx)) return;
  saveActiveSession();
  const isRoomOwner = !state.currentRoom || state.currentRoom.is_host !== false;
  const cp = saveCampaignCheckpoint();
  if (cp && state.user && state.currentCampaign?.id && isRoomOwner) {
    api.saveServerCheckpoint(state.currentCampaign.id, buildCheckpointPayload(cp)).catch(() => {});
  }
  if (state.user && state.currentRoom?.room_code) {
    api
      .syncRoomState(state.currentRoom.room_code, {
        scene_image: url,
        scene_caption: state.currentSceneCaption || title,
        location_name: state.currentLocationName || title,
        visited_locations: Array.isArray(state.visitedLocations) ? state.visitedLocations.slice(-20) : [],
      })
      .catch(() => {});
  }
}

export async function generateCurrentSceneIllustration({ randomize = false, onDone = null } = {}) {
  if (sceneIllustrationInFlight || state.isRolling || !state.user) return null;
  const lastAssistant = [...(state.sceneHistory || [])].reverse().find((h) => h.role === 'assistant' && h.content);
  const rawScene = extractCleanSceneNarrative(lastAssistant?.content);
  const title = (state.currentSceneCaption || state.currentLocationName || state.currentCampaign?.name || t('locationWord')).trim();
  const bodyPrompt = [title, rawScene].filter(Boolean).join('. ');
  if (!bodyPrompt) return null;

  const ctx = snapshotVisualContext();
  const activeHero = getActiveHero();
  const heroVisual = buildHeroSceneVisualPayload(rawScene, activeHero);

  sceneIllustrationInFlight = true;
  setImageLoading(true, t('drawingLocation'));
  updateSceneImageHost();
  try {
    const promptText = heroVisual.hero_in_scene
      ? bodyPrompt
      : `${bodyPrompt}, dark fantasy RPG environment illustration, atmospheric moody lighting, rich details`;
    const payload = {
      prompt: promptText,
      kind: 'location',
      title,
      width: 768,
      height: 432,
      ...heroVisual,
    };
    if (randomize) {
      payload.seed = Math.floor(Math.random() * 1_000_000_000) + 1;
    }
    const res = await api.generateSceneImage(payload);
    if (!isSameVisualContext(ctx)) {
      return null;
    }
    if (res?.url) {
      pushSceneImage({ src: res.url, type: 'location', title: res.title || title });
      state.currentSceneImage = res.url;
      persistVisualCheckpointAndRoom(res.url, title, ctx);
      if (typeof onDone === 'function') onDone(res);
      return res;
    }
    return null;
  } catch (err) {
    if (isSameVisualContext(ctx) && typeof onDone === 'function') onDone(null, err);
    return null;
  } finally {
    sceneIllustrationInFlight = false;
    setImageLoading(false);
    updateSceneImageHost();
  }
}

export function shouldAutoGenerateSceneLocation({
  mode = 'location',
  explicitLocPrompt = '',
  locationChanged = false,
  hadSceneImage = false,
  narrativeLength = 0,
} = {}) {
  if (mode === 'manual') return false;
  if (explicitLocPrompt) return true;
  if (mode === 'every_turn') {
    return locationChanged || !hadSceneImage || narrativeLength > 20;
  }
  return locationChanged || !hadSceneImage;
}

export async function triggerTurnSceneVisuals({ response, prevLocation, hadSceneImage, activeHero, campaignId = null }) {
  if (sceneIllustrationInFlight || !state.user || !response) return;
  if (campaignId && String(state.currentCampaign?.id || '') !== String(campaignId)) return;
  const autoGenMode = state.sceneAutoGenMode || 'location';
  if (autoGenMode === 'manual') return;

  const meta = response.meta && typeof response.meta === 'object' ? response.meta : {};
  if (meta.location_image) return;

  const explicitLocPrompt = String(meta.location_image_prompt || '').trim();
  const newLocation = String(meta.location || '').trim();
  const prevNorm = String(prevLocation || '').trim().toLowerCase();
  const locationChanged = Boolean(newLocation && newLocation.toLowerCase() !== prevNorm);
  const narrativeSnippet = extractCleanSceneNarrative(response.text);

  let locPromptToUse = '';
  if (
    shouldAutoGenerateSceneLocation({
      mode: autoGenMode,
      explicitLocPrompt,
      locationChanged,
      hadSceneImage,
      narrativeLength: narrativeSnippet.length,
    })
  ) {
    locPromptToUse = explicitLocPrompt
      ? explicitLocPrompt
      : [newLocation || state.currentSceneCaption || state.currentCampaign?.name || '', narrativeSnippet]
          .filter(Boolean)
          .join('. ');
  }

  const enemyPrompt = String(meta.enemy_image_prompt || '').trim();
  if (!locPromptToUse && !(enemyPrompt && !meta.enemy_image)) return;

  const ctx = snapshotVisualContext();
  const title = (newLocation || state.currentSceneCaption || state.currentLocationName || t('locationWord')).trim();
  const heroVisual = buildHeroSceneVisualPayload(
    `${locPromptToUse} ${narrativeSnippet}`,
    activeHero,
    typeof meta.hero_in_scene === 'boolean' ? meta.hero_in_scene : null
  );

  sceneIllustrationInFlight = true;
  setImageLoading(true, locPromptToUse ? t('drawingLocation') : t('drawingScene'));
  updateSceneImageHost();
  try {
    if (locPromptToUse) {
      const scenePrompt = heroVisual.hero_in_scene
        ? locPromptToUse
        : `${locPromptToUse}, dark fantasy RPG environment illustration, atmospheric moody lighting, rich details`;
      const res = await api.generateSceneImage({
        prompt: scenePrompt,
        kind: 'location',
        title,
        width: 768,
        height: 432,
        seed: 0,
        ...heroVisual,
      });
      if (!isSameVisualContext(ctx)) return;
      if (res?.url) {
        pushSceneImage({ src: res.url, type: 'location', title: res.title || title });
        state.currentSceneImage = res.url;
        persistVisualCheckpointAndRoom(res.url, title, ctx);
      }
    }
    if (enemyPrompt && !meta.enemy_image) {
      if (!isSameVisualContext(ctx)) return;
      const enemyTitle = String(meta.enemy_name || t('enemyWord')).trim();
      const enemyRes = await api.generateSceneImage({
        prompt: `${enemyPrompt}, dark fantasy character illustration, dramatic lighting, rich details`,
        kind: 'enemy',
        title: enemyTitle,
        width: 512,
        height: 512,
        seed: 0,
      });
      if (!isSameVisualContext(ctx)) return;
      if (enemyRes?.url) {
        pushSceneImage({ src: enemyRes.url, type: 'enemy', title: enemyRes.title || enemyTitle });
      }
    }
  } catch (err) {
    // Иллюстрация выполняется в фоне best-effort и не должна ломать ход
    console.warn('[SceneVisuals] background generation failed:', err);
  } finally {
    sceneIllustrationInFlight = false;
    setImageLoading(false);
    updateSceneImageHost();
  }
}
