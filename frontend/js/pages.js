// Точка сборки экранов SPA из модулей frontend/js/pages/
import { loginPage, registerPage } from './pages/auth.js';
import {
  landingPage,
  settingsPage,
  tutorialPage,
  TUTORIAL_NOTES,
  renderTutorialNotesMarkup,
} from './pages/landing.js';
import {
  profilePage,
  createCharacterPage,
  renderCharacterSlotsMarkup,
  renderProfileSheetMarkup,
  renderDraftAvatarMarkup,
  renderDraftTagsMarkup,
  renderDraftStatsMarkup,
  renderDraftListsMarkup,
} from './pages/profile.js';
import {
  newGamePage,
  joinRoomPage,
  savedCampaignsPage,
  lobbyPage,
  renderPublicRoomsMarkup,
  renderLobbyPlayersMarkup,
} from './pages/campaign.js';
import { gamePage } from './pages/game_page.js';

export {
  TUTORIAL_NOTES,
  renderTutorialNotesMarkup,
  renderCharacterSlotsMarkup,
  renderProfileSheetMarkup,
  renderDraftAvatarMarkup,
  renderDraftTagsMarkup,
  renderDraftStatsMarkup,
  renderDraftListsMarkup,
  renderPublicRoomsMarkup,
  renderLobbyPlayersMarkup,
};

export const pages = {
  landing: landingPage,
  login: loginPage,
  register: registerPage,
  'new-game': newGamePage,
  'join-room': joinRoomPage,
  'saved-campaigns': savedCampaignsPage,
  lobby: lobbyPage,
  game: gamePage,
  settings: settingsPage,
  profile: profilePage,
  'create-character': createCharacterPage,
  tutorial: tutorialPage,
};
