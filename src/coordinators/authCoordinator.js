import { i18n } from '../plugins/i18n';
import { toast } from 'vue-sonner';

import { closeWebSocket, initWebsocket } from '../services/websocket';
import { queryClient } from '../queries';
import { useAuthStore } from '../stores/auth';
import { useInstanceStore } from '../stores/instance';
import { useNotificationStore } from '../stores/notification';
import { useUpdateLoopStore } from '../stores/updateLoop';
import { useUserStore } from '../stores/user';
import { applyCurrentUser } from './userCoordinator';
import { watchState } from '../services/watchState';

import configRepository from '../services/config';
import webApiService from '../services/webapi';

/**
 * Runs the shared logout side effects (including goodbye notification).
 */
export async function runLogoutFlow() {
    const authStore = useAuthStore();
    const userStore = useUserStore();
    const notificationStore = useNotificationStore();
    const t = i18n.global.t;

    if (watchState.isLoggedIn) {
        toast.success(t('message.auth.logout_greeting', {
            name: userStore.currentUser.displayName
        }));
    }

    userStore.setUserDialogVisible(false);
    watchState.isAuthenticated = false;
    watchState.isLoggedIn = false;
    watchState.isFriendsLoaded = false;
    watchState.isFavoritesLoaded = false;
    notificationStore.setNotificationInitStatus(false);
    // Reset auto-login bookkeeping before any await so a slow snapshot or IPC
    // can't let a new auto-login start against the session being torn down.
    authStore.setAttemptingAutoLogin(false);
    authStore.autoLoginAttempts.clear();
    await authStore.updateStoredUser(userStore.currentUser);
    await webApiService.clearCookies('logout');
    authStore.loginForm.lastUserLoggedIn = '';
    await configRepository.remove('lastUserLoggedIn');
    closeWebSocket();
    queryClient.clear();
}

/**
 * Runs post-login side effects after a successful auth response.
 * @param {object} json Current user payload from auth API.
 */
export function runLoginSuccessFlow(json) {
    const updateLoopStore = useUpdateLoopStore();
    const authStore = useAuthStore();
    const instanceStore = useInstanceStore();

    updateLoopStore.setNextCurrentUserRefresh(420); // 7mins
    applyCurrentUser(json);
    watchState.isAuthenticated = true;
    initWebsocket();
    void authStore.getPermissions();
    void instanceStore.loadInstanceCategoriesAndVibes();
}
