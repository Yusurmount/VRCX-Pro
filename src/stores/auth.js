import { reactive, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import { toast } from 'vue-sonner';
import { useI18n } from 'vue-i18n';

import {
    runLoginSuccessFlow,
    runLogoutFlow
} from '../coordinators/authCoordinator';
import { AppDebug } from '../services/appConfig';
import { authRequest } from '../api';
import { database } from '../services/database';
import { initWebsocket } from '../services/websocket';
import { request } from '../services/request';
import { runHandleAutoLoginFlow } from '../coordinators/authAutoLoginCoordinator';
import { isOobeCompleted } from '../services/oobe';
import { getCurrentUser } from '../coordinators/userCoordinator';
import { useAdvancedSettingsStore } from './settings/advanced';
import { useGeneralSettingsStore } from './settings/general';
import { useManualRelationsStore } from './manualRelations';
import { useModalStore } from './modal';
import { useTrackedNonFriendsStore } from './trackedNonFriends';
import { useUpdateLoopStore } from './updateLoop';
import { useUserStore } from './user';
import { useVrcxStore } from './vrcx';
import { watchState } from '../services/watchState';
import { accountHub } from '../services/accountHub';

import configRepository from '../services/config';
import security from '../services/security';
import webApiService from '../services/webapi';

import * as workerTimers from 'worker-timers';
import { useActivityStore } from './activity';

export const useAuthStore = defineStore('Auth', () => {
    const advancedSettingsStore = useAdvancedSettingsStore();
    const generalSettingsStore = useGeneralSettingsStore();
    const trackedNonFriendsStore = useTrackedNonFriendsStore();
    const manualRelationsStore = useManualRelationsStore();
    const userStore = useUserStore();
    const updateLoopStore = useUpdateLoopStore();
    const modalStore = useModalStore();
    const vrcxStore = useVrcxStore();
    const activityStore = useActivityStore();

    const { t } = useI18n();
    const state = reactive({
        autoLoginAttempts: new Set()
    });

    const loginForm = ref({
        loading: false,
        username: '',
        password: '',
        endpoint: '',
        websocket: '',
        saveCredentials: true,
        lastUserLoggedIn: ''
    });

    const enablePrimaryPasswordDialog = ref({
        visible: false,
        password: '',
        rePassword: '',
        beforeClose(done) {
            // $app._data.enablePrimaryPassword = false;
            done();
        }
    });

    const credentialsToSave = ref(null);

    const twoFactorAuthDialogVisible = ref(false);

    const cachedConfig = ref({});

    // fallback defaults
    const cachedPermissions = ref({
        maxUserStickers: 18,
        maxUserEmoji: 18,
        maxUserGallery: 64,
        maxUserIcons: 18,
        maxUserPrints: 64
    });

    const enableCustomEndpoint = ref(false);

    const attemptingAutoLogin = ref(false);
    const loginNetworkIssueHintState = reactive({
        hinted: false,
        timestamps: [],
        lastAttemptFingerprint: ''
    });
    const loginNetworkIssueHintToastId = ref(null);
    const loginNetworkIssueHintWindowMs = 90000;
    const loginNetworkIssueHintThreshold = 3;

    watch(
        [() => watchState.isLoggedIn, () => userStore.currentUser],
        ([isLoggedIn, currentUser], [oldIsLoggedIn, oldCurrentUser]) => {
            twoFactorAuthDialogVisible.value = false;
            if (isLoggedIn) {
                // Ignore watcher if we are in a hot-swapped secondary account context.
                if (
                    accountHub.primaryId &&
                    currentUser.id &&
                    currentUser.id !== accountHub.primaryId
                ) {
                    return;
                }

                resetLoginNetworkIssueHintState();
                updateStoredUser(currentUser);

                // Only show greeting on actual login (transition from logged out, or initial hydration)
                if (!oldIsLoggedIn || !oldCurrentUser || !oldCurrentUser.id) {
                    toast.success(
                        t('message.auth.login_greeting', {
                            name: currentUser.displayName
                        })
                    );
                }
            }
        },
        { flush: 'sync' }
    );

    watch(
        [() => loginForm.value.username, () => loginForm.value.password],
        resetLoginNetworkIssueHintState
    );

    watch(
        () => watchState.isFriendsLoaded,
        (isFriendsLoaded) => {
            if (isFriendsLoaded) {
                initWebsocket();
                AppApi.IPCAnnounceStart();
            }
        },
        { flush: 'sync' }
    );

    /**
     *
     */
    async function init() {
        const [lastUserLoggedIn, savedEnableCustomEndpoint] = await Promise.all(
            [
                configRepository.getString('lastUserLoggedIn', ''),
                configRepository.getBool('VRCX_enableCustomEndpoint', false)
            ]
        );
        loginForm.value.lastUserLoggedIn = lastUserLoggedIn;
        enableCustomEndpoint.value = savedEnableCustomEndpoint;
    }

    init();

    /**
     *
     */
    async function getAllSavedCredentials() {
        let savedCredentials = {};
        try {
            savedCredentials = JSON.parse(
                await configRepository.getString('savedCredentials', '{}')
            );
            let edited = false;
            for (const userId in savedCredentials) {
                // fix goofy typo
                if (savedCredentials[userId].loginParmas) {
                    savedCredentials[userId].loginParams =
                        savedCredentials[userId].loginParmas;
                    delete savedCredentials[userId].loginParmas;
                    edited = true;
                }
                // fix missing fields
                if (!savedCredentials[userId].loginParams.endpoint) {
                    savedCredentials[userId].loginParams.endpoint = '';
                    edited = true;
                }
                if (!savedCredentials[userId].loginParams.websocket) {
                    savedCredentials[userId].loginParams.websocket = '';
                    edited = true;
                }
            }
            if (edited) {
                await configRepository.setString(
                    'savedCredentials',
                    JSON.stringify(savedCredentials)
                );
            }
        } catch (e) {
            console.error('Failed to get saved credentials:', e);
        }
        return savedCredentials;
    }

    /**
     *
     * @param userId
     */
    async function getSavedCredentials(userId) {
        const savedCredentials = await getAllSavedCredentials();
        return savedCredentials[userId];
    }

    /**
     *
     */
    async function handleLogoutEvent() {
        await runLogoutFlow();
    }

    /**
     * Automatically logs in the last user after the app is mounted.
     * @returns {Promise<void>}
     */
    async function autoLoginAfterMounted() {
        // Temporarily disable auto-login while the OOBE wizard has not been completed,
        // so it cannot interfere with the first-run flow.
        if (!(await isOobeCompleted())) {
            return;
        }
        const canAutoLogin = await vrcxStore.waitForDatabaseInit();
        if (!canAutoLogin) {
            console.warn(
                'Skipping auto-login after mount because database initialization did not complete successfully.'
            );
            return;
        }
        if (
            !advancedSettingsStore.enablePrimaryPassword &&
            (await configRepository.getString('lastUserLoggedIn')) !== null
        ) {
            const user = await getSavedCredentials(
                loginForm.value.lastUserLoggedIn
            );
            if (user?.loginParams?.endpoint) {
                AppDebug.endpointDomain = user.loginParams.endpoint;
                AppDebug.websocketDomain = user.loginParams.websocket;
            }
            await applyAutoLoginDelay();
            // login at startup
            loginForm.value.loading = true;
            try {
                await authRequest.getConfig();
                try {
                    await getCurrentUser();
                } catch (err) {
                    updateLoopStore.setNextCurrentUserRefresh(60); // 1min
                    console.error(err);
                }
            } finally {
                loginForm.value.loading = false;
            }
        }
    }

    /**
     *
     */
    async function clearCookiesTryLogin() {
        await webApiService.clearCookies('2fa-retry');
        if (loginForm.value.lastUserLoggedIn) {
            const user = await getSavedCredentials(
                loginForm.value.lastUserLoggedIn
            );
            if (user) {
                delete user.cookies;
                await relogin(user, {
                    shouldTrackLoginNetworkIssueHint: false
                });
            }
        }
    }

    /**
     *
     */
    async function resendEmail2fa() {
        if (loginForm.value.lastUserLoggedIn) {
            const user = await getSavedCredentials(
                loginForm.value.lastUserLoggedIn
            );
            if (user) {
                await webApiService.clearCookies('2fa-resend');
                delete user.cookies;
                relogin(user, {
                    shouldTrackLoginNetworkIssueHint: false
                }).then(() => {
                    toast.success(t('message.auth.email_2fa_resent'));
                });
                return;
            }
        }
        toast.error(t('message.auth.email_2fa_no_credentials'));
    }

    /**
     *
     */
    function resetLoginNetworkIssueHintState() {
        if (loginNetworkIssueHintToastId.value) {
            toast.dismiss(loginNetworkIssueHintToastId.value);
            loginNetworkIssueHintToastId.value = null;
        }
        loginNetworkIssueHintState.hinted = false;
        loginNetworkIssueHintState.timestamps = [];
        loginNetworkIssueHintState.lastAttemptFingerprint = '';
    }

    /**
     *
     * @param {{ username?: string, password?: string, endpoint?: string, websocket?: string }} [params]
     * @returns {string}
     */
    function buildLoginNetworkIssueAttemptFingerprint(params = {}) {
        return [
            params.username ?? '',
            params.password ?? '',
            params.endpoint ?? '',
            params.websocket ?? ''
        ].join('\u0000');
    }

    /**
     *
     * @param {{ username?: string, password?: string, endpoint?: string, websocket?: string }} params
     */
    function resetLoginNetworkIssueHintStateIfCredentialsChanged(params) {
        const fingerprint = buildLoginNetworkIssueAttemptFingerprint(params);
        if (
            loginNetworkIssueHintState.lastAttemptFingerprint &&
            loginNetworkIssueHintState.lastAttemptFingerprint !== fingerprint
        ) {
            resetLoginNetworkIssueHintState();
        }
        loginNetworkIssueHintState.lastAttemptFingerprint = fingerprint;
    }

    /**
     *
     * @param {Error & {status?: number, endpoint?: string}} err
     * @returns {boolean}
     */
    function shouldCountLoginFailureForNetworkHint(err) {
        if (!err || err.endpoint !== 'auth/user') {
            return false;
        }
        if (
            typeof err.message === 'string' &&
            err.message.includes('Invalid Username/Email or Password')
        ) {
            return false;
        }
        return [401].includes(err.status);
    }

    /**
     *
     */
    function maybeShowLoginNetworkIssueHint() {
        const now = Date.now();
        loginNetworkIssueHintState.timestamps =
            loginNetworkIssueHintState.timestamps.filter(
                (timestamp) => timestamp > now - loginNetworkIssueHintWindowMs
            );
        loginNetworkIssueHintState.timestamps.push(now);
        if (
            loginNetworkIssueHintState.hinted ||
            loginNetworkIssueHintState.timestamps.length <
                loginNetworkIssueHintThreshold
        ) {
            return;
        }
        loginNetworkIssueHintState.hinted = true;
        loginNetworkIssueHintToastId.value = toast.warning(
            t('message.auth.login_network_issue_hint_title'),
            {
                description: t(
                    'message.auth.login_network_issue_hint_description'
                ),
                duration: Infinity
            }
        );
    }

    /**
     *
     */
    function enablePrimaryPasswordChange() {
        advancedSettingsStore.setEnablePrimaryPassword(
            !advancedSettingsStore.enablePrimaryPassword
        );

        enablePrimaryPasswordDialog.value.password = '';
        enablePrimaryPasswordDialog.value.rePassword = '';
        if (advancedSettingsStore.enablePrimaryPassword) {
            enablePrimaryPasswordDialog.value.visible = true;
        } else {
            modalStore
                .prompt({
                    title: t('prompt.primary_password.header'),
                    description: t('prompt.primary_password.description'),
                    inputType: 'password',
                    pattern: /[\s\S]{1,32}/
                })
                .then(async ({ ok, value }) => {
                    if (!ok) {
                        advancedSettingsStore.setEnablePrimaryPassword(true);
                        advancedSettingsStore.setEnablePrimaryPasswordConfigRepository(
                            true
                        );
                        return;
                    }

                    const savedCredentials = JSON.parse(
                        await configRepository.getString(
                            'savedCredentials',
                            '{}'
                        )
                    );
                    for (const userId in savedCredentials) {
                        if (!savedCredentials[userId].loginParams.password) {
                            continue;
                        }
                        security
                            .decrypt(
                                savedCredentials[userId].loginParams.password,
                                value
                            )
                            .then(async (pt) => {
                                // Re-encrypt with machine key instead of storing plaintext
                                const { encrypted, type } =
                                    await encryptPasswordWithMachineKey(pt);
                                credentialsToSave.value = {
                                    username:
                                        savedCredentials[userId].loginParams
                                            .username,
                                    password: encrypted,
                                    encryptionType: type
                                };
                                await updateStoredUser(
                                    savedCredentials[userId].user
                                );
                                await configRepository.setBool(
                                    'enablePrimaryPassword',
                                    false
                                );
                            })
                            .catch(async () => {
                                advancedSettingsStore.setEnablePrimaryPassword(
                                    true
                                );
                                advancedSettingsStore.setEnablePrimaryPasswordConfigRepository(
                                    true
                                );
                            });
                    }
                })
                .catch((err) => {
                    console.error(err);
                    advancedSettingsStore.setEnablePrimaryPassword(true);
                    advancedSettingsStore.setEnablePrimaryPasswordConfigRepository(
                        true
                    );
                });
        }
    }
    /**
     *
     */
    async function setPrimaryPassword() {
        await configRepository.setBool(
            'enablePrimaryPassword',
            advancedSettingsStore.enablePrimaryPassword
        );
        enablePrimaryPasswordDialog.value.visible = false;
        if (advancedSettingsStore.enablePrimaryPassword) {
            const key = enablePrimaryPasswordDialog.value.password;
            const savedCredentials = await getAllSavedCredentials();
            for (const userId in savedCredentials) {
                if (!savedCredentials[userId].loginParams.password) {
                    continue;
                }
                const storedPassword =
                    savedCredentials[userId].loginParams.password;
                const encryptionType =
                    savedCredentials[userId].loginParams.encryptionType ||
                    'none';
                // Decrypt with machine key first if needed
                let plaintext = storedPassword;
                if (encryptionType === 'machineKey') {
                    try {
                        plaintext =
                            await window.platform.machineDecrypt(
                                storedPassword
                            );
                    } catch (e) {
                        console.error('Failed to decrypt with machine key:', e);
                        continue;
                    }
                }
                security.encrypt(plaintext, key).then((ct) => {
                    credentialsToSave.value = {
                        username: savedCredentials[userId].loginParams.username,
                        password: ct,
                        encryptionType: 'primary'
                    };
                    updateStoredUser(savedCredentials[userId].user);
                });
            }
        }
    }

    /**
     *
     * @param user
     */
    async function updateStoredUser(user) {
        const savedCredentials = await getAllSavedCredentials();
        if (credentialsToSave.value) {
            savedCredentials[user.id] = {
                user,
                loginParams: {
                    username: '',
                    password: '',
                    endpoint: '',
                    websocket: '',
                    ...savedCredentials[user.id]?.loginParams,
                    ...credentialsToSave.value
                }
            };
            credentialsToSave.value = null;
        } else if (typeof savedCredentials[user.id] !== 'undefined') {
            savedCredentials[user.id].user = user;
            savedCredentials[user.id].cookies =
                await webApiService.getCookies();
        }
        const jsonCredentialsArray = JSON.stringify(savedCredentials);
        await configRepository.setString(
            'savedCredentials',
            jsonCredentialsArray
        );
        loginForm.value.lastUserLoggedIn = user.id;
        await configRepository.setString('lastUserLoggedIn', user.id);
    }

    function queueSaveCredentials() {
        if (loginForm.value.saveCredentials) {
            credentialsToSave.value = {};
        }
    }

    /**
     *
     */
    async function migrateStoredUsers() {
        const savedCredentials = await getAllSavedCredentials();
        for (const name in savedCredentials) {
            const userId = savedCredentials[name]?.user?.id;
            if (userId && userId !== name) {
                savedCredentials[userId] = savedCredentials[name];
                delete savedCredentials[name];
            }
        }
        await configRepository.setString(
            'savedCredentials',
            JSON.stringify(savedCredentials)
        );
    }

    /**
     *
     * @param args
     */
    function checkPrimaryPassword(args) {
        return new Promise((resolve, reject) => {
            if (!advancedSettingsStore.enablePrimaryPassword) {
                resolve(args.password);
                return;
            }
            modalStore
                .prompt({
                    title: t('prompt.primary_password.header'),
                    description: t('prompt.primary_password.description'),
                    inputType: 'password',
                    pattern: /[\s\S]{1,32}/
                })
                .then(({ ok, value }) => {
                    if (!ok) {
                        reject(new Error('primary password prompt cancelled'));
                        return;
                    }
                    security
                        .decrypt(args.password, value)
                        .then(resolve)
                        .catch(reject);
                })
                .catch(reject);
        });
    }

    /**
     *
     */
    async function toggleCustomEndpoint() {
        await configRepository.setBool(
            'VRCX_enableCustomEndpoint',
            enableCustomEndpoint.value
        );
        loginForm.value.endpoint = '';
        loginForm.value.websocket = '';
    }

    /**
     *
     */
    function logout() {
        modalStore
            .confirm({
                description: t('confirm.logout'),
                title: 'Confirm'
            })
            .then(({ ok }) => {
                if (!ok) return;
                const existingStyle = document.getElementById(
                    'login-container-style'
                );
                if (existingStyle) {
                    existingStyle.parentNode.removeChild(existingStyle);
                }
                handleLogoutEvent();
            })
            .catch(() => {});
    }

    /**
     *
     * @param user
     */
    async function relogin(
        user,
        { shouldTrackLoginNetworkIssueHint = !attemptingAutoLogin.value } = {}
    ) {
        const { loginParams } = user;
        if (user.cookies) {
            await webApiService.setCookies(user.cookies);
            // Only validate when saved cookies exist; with an empty container the
            // live session cookie must survive so a passwordless relogin can
            // still recover (upstream behaviour: relogin never clears cookies).
            try {
                const checkUser = await request('auth/user');
                if (
                    checkUser &&
                    !checkUser.error &&
                    checkUser.id !== user.user.id
                ) {
                    console.warn(
                        `[auth] Corrupted cookie for ${user.user.id}, clearing.`
                    );
                    await webApiService.clearCookies('relogin-mismatch');
                }
            } catch (e) {
                // Assume expired or network issue, authLogin will handle it
            }
        }
        loginForm.value.lastUserLoggedIn = user.user.id; // for resend email 2fa
        if (loginParams.endpoint) {
            AppDebug.endpointDomain = loginParams.endpoint;
            AppDebug.websocketDomain = loginParams.websocket;
        } else {
            AppDebug.endpointDomain = AppDebug.endpointDomainVrchat;
            AppDebug.websocketDomain = AppDebug.websocketDomainVrchat;
        }

        loginForm.value.loading = true;
        try {
            let password = loginParams.password;
            const encryptionType = loginParams.encryptionType || 'none';
            if (shouldTrackLoginNetworkIssueHint) {
                resetLoginNetworkIssueHintStateIfCredentialsChanged({
                    username: loginParams.username,
                    password,
                    endpoint: loginParams.endpoint,
                    websocket: loginParams.websocket
                });
            }
            if (advancedSettingsStore.enablePrimaryPassword && password) {
                try {
                    password = await checkPrimaryPassword(loginParams);
                } catch (err) {
                    toast.error(t('message.auth.incorrect_primary_password'));
                    throw err;
                }
            } else if (encryptionType === 'machineKey') {
                try {
                    password = await window.platform.machineDecrypt(password);
                } catch (err) {
                    console.error(
                        'Machine key decrypt failed in relogin:',
                        err
                    );
                }
            }

            await authRequest.getConfig();
            try {
                if (password) {
                    await authLogin({
                        username: loginParams.username,
                        password,
                        endpoint: loginParams.endpoint,
                        websocket: loginParams.websocket
                    });
                } else {
                    // stops the 401 from starting a second auto login
                    attemptingAutoLogin.value = true;
                    try {
                        await getCurrentUser();
                    } finally {
                        attemptingAutoLogin.value = false;
                    }
                }
            } catch (err) {
                if (
                    shouldTrackLoginNetworkIssueHint &&
                    shouldCountLoginFailureForNetworkHint(err)
                ) {
                    maybeShowLoginNetworkIssueHint();
                }
                if (err.message.includes('Check your email')) {
                    toast.error(t('message.auth.check_your_email'));
                }
                await handleLogoutEvent();
                throw err;
            }
        } catch (err) {
            const sessionExpired = !loginParams.password && err.status === 401;
            if (
                sessionExpired ||
                err.message.includes('Invalid Username/Email or Password')
            ) {
                toast.error(t('message.auth.saved_credentials_invalid'));
                await deleteSavedLogin(user.user.id);
            }
            throw err;
        } finally {
            loginForm.value.loading = false;
        }
    }

    /**
     *
     * @param userId
     */
    async function deleteSavedLogin(userId) {
        const savedCredentials = await getAllSavedCredentials();
        delete savedCredentials[userId];
        // Disable primary password when no account is available.
        if (Object.keys(savedCredentials).length === 0) {
            advancedSettingsStore.setEnablePrimaryPassword(false);
            advancedSettingsStore.setEnablePrimaryPasswordConfigRepository(
                false
            );
        }
        await configRepository.setString(
            'savedCredentials',
            JSON.stringify(savedCredentials)
        );
        toast.success(t('message.auth.account_removed'));
    }

    /**
     * Encrypts password using machine-bound key when no primary password is set.
     * @param {string} password
     * @returns {Promise<{encrypted: string, type: string}>}
     */
    async function encryptPasswordWithMachineKey(password) {
        try {
            const encrypted = await window.platform.machineEncrypt(password);
            return { encrypted, type: 'machineKey' };
        } catch (e) {
            console.error('Machine key encryption failed, storing as-is:', e);
            return { encrypted: password, type: 'none' };
        }
    }

    /**
     * Decrypts a password based on its encryption type.
     * @param {string} password
     * @param {string} encryptionType
     * @param {string} [primaryPassword]
     * @returns {Promise<string>}
     */
    async function decryptPassword(password, encryptionType, primaryPassword) {
        if (encryptionType === 'machineKey') {
            try {
                return await window.platform.machineDecrypt(password);
            } catch (e) {
                console.error('Machine key decryption failed:', e);
                return password;
            }
        }
        if (encryptionType === 'primary' && primaryPassword) {
            return await security.decrypt(password, primaryPassword);
        }
        return password;
    }

    /**
     *
     */
    async function login() {
        // TODO: remove/refactor saveCredentials & primaryPassword (security)
        if (!loginForm.value.loading) {
            loginForm.value.loading = true;
            resetLoginNetworkIssueHintStateIfCredentialsChanged({
                username: loginForm.value.username,
                password: loginForm.value.password,
                endpoint: loginForm.value.endpoint,
                websocket: loginForm.value.websocket
            });
            if (loginForm.value.endpoint) {
                AppDebug.endpointDomain = loginForm.value.endpoint;
                AppDebug.websocketDomain = loginForm.value.websocket;
            } else {
                AppDebug.endpointDomain = AppDebug.endpointDomainVrchat;
                AppDebug.websocketDomain = AppDebug.websocketDomainVrchat;
            }
            try {
                // Clearing outside this guard let a duplicate submit wipe the
                // cookies of the login request that was already in flight.
                await webApiService.clearCookies('login');
                await authRequest.getConfig();
                if (
                    loginForm.value.saveCredentials &&
                    advancedSettingsStore.enablePrimaryPassword
                ) {
                    try {
                        const { ok, value } = await modalStore.prompt({
                            title: t('prompt.primary_password.header'),
                            description: t(
                                'prompt.primary_password.description'
                            ),
                            inputType: 'password',
                            pattern: /[\s\S]{1,32}/
                        });
                        if (ok) {
                            const savedCredentials = JSON.parse(
                                await configRepository.getString(
                                    'savedCredentials'
                                )
                            );
                            const saveCredential = Object.values(
                                savedCredentials
                            ).find(
                                (credential) =>
                                    credential.loginParams.password
                            );
                            if (saveCredential) {
                                await security.decrypt(
                                    saveCredential.loginParams.password,
                                    value
                                );
                            }
                            const pwd = await security.encrypt(
                                loginForm.value.password,
                                value
                            );
                            try {
                                await authLogin({
                                    username: loginForm.value.username,
                                    password: loginForm.value.password,
                                    endpoint: loginForm.value.endpoint,
                                    websocket: loginForm.value.websocket,
                                    saveCredentials:
                                        loginForm.value.saveCredentials,
                                    cipher: pwd,
                                    encryptionType: 'primary'
                                });
                            } catch (err) {
                                if (
                                    shouldCountLoginFailureForNetworkHint(err)
                                ) {
                                    maybeShowLoginNetworkIssueHint();
                                }
                                if (err.message.includes('Check your email')) {
                                    toast.error(t('message.auth.check_your_email'));
                                }
                                throw err;
                            }
                        }
                    } catch {
                        // prompt cancelled or crypto failed
                    }
                } else if (loginForm.value.saveCredentials) {
                    // Always encrypt credentials with machine key
                    const { encrypted: pwd, type: encType } =
                        await encryptPasswordWithMachineKey(
                            loginForm.value.password
                        );
                    try {
                        await authLogin({
                            username: loginForm.value.username,
                            password: loginForm.value.password,
                            endpoint: loginForm.value.endpoint,
                            websocket: loginForm.value.websocket,
                            saveCredentials: loginForm.value.saveCredentials,
                            cipher: pwd,
                            encryptionType: encType
                        });
                    } catch (err) {
                        if (shouldCountLoginFailureForNetworkHint(err)) {
                            maybeShowLoginNetworkIssueHint();
                        }
                        if (err.message.includes('Check your email')) {
                            toast.error(t('message.auth.check_your_email'));
                        }
                        throw err;
                    }
                } else {
                    try {
                        await authLogin({
                            username: loginForm.value.username,
                            password: loginForm.value.password,
                            endpoint: loginForm.value.endpoint,
                            websocket: loginForm.value.websocket,
                            saveCredentials: loginForm.value.saveCredentials
                        });
                    } catch (err) {
                        if (shouldCountLoginFailureForNetworkHint(err)) {
                            maybeShowLoginNetworkIssueHint();
                        }
                        if (err.message.includes('Check your email')) {
                            toast.error(t('message.auth.check_your_email'));
                        }
                        throw err;
                    }
                }
            } finally {
                loginForm.value.loading = false;
            }
        }
    }

    /**
     *
     */
    function promptTOTP() {
        if (twoFactorAuthDialogVisible.value) {
            return;
        }
        AppApi.FlashWindow();
        twoFactorAuthDialogVisible.value = true;
        modalStore
            .otpPrompt({
                title: t('prompt.totp.header'),
                description: t('prompt.totp.description'),
                mode: 'totp',
                cancelText: t('prompt.totp.use_otp'),
                confirmText: t('prompt.totp.verify')
            })
            .then(({ ok, reason, value }) => {
                twoFactorAuthDialogVisible.value = false;

                if (reason === 'cancel') {
                    promptOTP();
                    return;
                }
                if (!ok) return;

                authRequest
                    .verifyTOTP({
                        code: value.trim()
                    })
                    .catch((err) => {
                        console.error(err);
                        clearCookiesTryLogin();
                    })
                    .then(() => {
                        getCurrentUser();
                    });
            })
            .catch(() => {
                twoFactorAuthDialogVisible.value = false;
            });
    }

    /**
     *
     */
    function promptOTP() {
        if (twoFactorAuthDialogVisible.value) {
            return;
        }
        twoFactorAuthDialogVisible.value = true;
        modalStore
            .otpPrompt({
                title: t('prompt.otp.header'),
                description: t('prompt.otp.description'),
                mode: 'otp',
                cancelText: t('prompt.otp.use_totp'),
                confirmText: t('prompt.otp.verify')
            })
            .then(({ ok, reason, value }) => {
                twoFactorAuthDialogVisible.value = false;

                if (reason === 'cancel') {
                    promptTOTP();
                    return;
                }
                if (!ok) return;

                authRequest
                    .verifyOTP({
                        code: `${value.slice(0, 4)}-${value.slice(4)}`
                    })
                    .catch((err) => {
                        console.error(err);
                        clearCookiesTryLogin();
                    })
                    .then(() => {
                        getCurrentUser();
                    });
            })
            .catch(() => {
                twoFactorAuthDialogVisible.value = false;
            });
    }

    /**
     *
     */
    function promptEmailOTP() {
        if (twoFactorAuthDialogVisible.value) {
            return;
        }
        AppApi.FlashWindow();
        twoFactorAuthDialogVisible.value = true;
        modalStore
            .otpPrompt({
                title: t('prompt.email_otp.header'),
                description: t('prompt.email_otp.description'),
                mode: 'emailOtp',
                cancelText: t('prompt.email_otp.resend'),
                confirmText: t('prompt.email_otp.verify')
            })
            .then(({ ok, reason, value }) => {
                twoFactorAuthDialogVisible.value = false;

                if (reason === 'cancel') {
                    resendEmail2fa();
                    return;
                }
                if (!ok) return;

                authRequest
                    .verifyEmailOTP({
                        code: value.trim()
                    })
                    .catch((err) => {
                        console.error(err);
                        promptEmailOTP();
                    })
                    .then(() => {
                        getCurrentUser();
                    });
            })
            .catch(() => {
                twoFactorAuthDialogVisible.value = false;
            });
    }

    /**
     * @param {{ username: string, password: string, endpoint: string, websocket: string, saveCredentials?: any, cipher?: string }} params credential to login
     * @returns {Promise<{origin: boolean, json: any}>}
     */
    function authLogin(params) {
        let {
            username,
            password,
            endpoint,
            websocket,
            saveCredentials,
            cipher,
            encryptionType
        } = params;
        const auth = btoa(
            `${encodeURIComponent(username)}:${encodeURIComponent(password)}`
        );
        if (saveCredentials) {
            params.saveCredentials = false;
            if (cipher) {
                password = cipher;
            }
            credentialsToSave.value = {
                username,
                password,
                endpoint,
                websocket,
                encryptionType: encryptionType || 'none'
            };
        }
        return request('auth/user', {
            method: 'GET',
            headers: {
                Authorization: `Basic ${auth}`
            }
        }).then((json) => {
            const args = {
                json,
                origin: true
            };
            handleCurrentUserUpdate(json);
            return args;
        });
    }

    /**
     *
     * @param json
     */
    function handleCurrentUserUpdate(json) {
        if (
            json.requiresTwoFactorAuth &&
            json.requiresTwoFactorAuth.includes('emailOtp')
        ) {
            promptEmailOTP();
        } else if (json.requiresTwoFactorAuth) {
            promptTOTP();
        } else {
            runLoginSuccessFlow(json);
        }
    }

    /**
     *
     */
    async function handleAutoLogin() {
        const canAutoLogin = await vrcxStore.waitForDatabaseInit();
        if (!canAutoLogin) {
            console.warn(
                'Skipping auto-login because database initialization did not complete successfully.'
            );
            return;
        }
        if (watchState.isLoggedIn) {
            // A single 401 on a data endpoint while a session is established is
            // usually transient. Re-check the session instead of running the
            // destructive relogin (clears cookies, may drop the saved account).
            // attemptingAutoLogin doubles as the reentrancy guard: the check
            // itself issues auth/user, whose 401 must not start another round.
            attemptingAutoLogin.value = true;
            try {
                await getCurrentUser();
                return;
            } catch (err) {
                console.error('Session check after 401 failed', err);
            } finally {
                attemptingAutoLogin.value = false;
            }
        }
        await runHandleAutoLoginFlow();
    }

    /**
     *
     */
    async function applyAutoLoginDelay() {
        if (!generalSettingsStore.autoLoginDelayEnabled) {
            return;
        }
        const seconds = generalSettingsStore.autoLoginDelaySeconds;
        if (!seconds || seconds <= 0) {
            return;
        }
        let toastId = null;
        for (let remaining = seconds; remaining > 0; remaining--) {
            if (toastId) {
                toast.dismiss(toastId);
            }
            toastId = toast.info(
                t('message.auto_login_delay_countdown', {
                    seconds: remaining
                }),
                { duration: Infinity }
            );
            await new Promise((resolve) => {
                workerTimers.setTimeout(resolve, 1000);
            });
        }
        if (toastId) {
            toast.dismiss(toastId);
        }
    }

    /**
     *
     */
    async function loginComplete() {
        await database.initUserTables(userStore.currentUser.id);
        advancedSettingsStore.runAvatarAutoCleanup(userStore.currentUser.id);
        await Promise.all([
            trackedNonFriendsStore.loadTrackedNonFriends(),
            manualRelationsStore.loadManualRelations()
        ]);
        watchState.isLoggedIn = true;
        AppApi.CheckGameRunning(); // restore state from hot-reload

        activityStore.startFullCacheBuild(userStore.currentUser.id);
    }

    /**
     * @param {object} value Latest config payload.
     */
    function setCachedConfig(value) {
        cachedConfig.value = value;
    }

    /**
     * @param {boolean} value Auto-login attempt flag.
     */
    function setAttemptingAutoLogin(value) {
        attemptingAutoLogin.value = value;
    }

    async function getPermissions() {
        const permissions = await authRequest.getPermissions();
        if (permissions['permission-user-stickers']?.max) {
            cachedPermissions.value.maxUserStickers = permissions['permission-user-stickers'].max;
        }
        if (permissions['permission-user-emoji']?.max) {
            cachedPermissions.value.maxUserEmoji = permissions['permission-user-emoji'].max;
        }
        if (permissions['permission-user-gallery']?.max) {
            cachedPermissions.value.maxUserGallery = permissions['permission-user-gallery'].max;
        }
        if (permissions['permission-user-icons']?.max) {
            cachedPermissions.value.maxUserIcons = permissions['permission-user-icons'].max;
        }
        if (permissions['permission-user-prints']?.max) {
            cachedPermissions.value.maxUserPrints = permissions['permission-user-prints'].max;
        }
    }

    return {
        state,
        autoLoginAttempts: state.autoLoginAttempts,

        loginForm,
        enablePrimaryPasswordDialog,
        credentialsToSave,
        twoFactorAuthDialogVisible,
        cachedConfig,
        cachedPermissions,
        enableCustomEndpoint,
        attemptingAutoLogin,

        clearCookiesTryLogin,
        resendEmail2fa,
        enablePrimaryPasswordChange,
        setPrimaryPassword,
        updateStoredUser,
        queueSaveCredentials,
        migrateStoredUsers,
        checkPrimaryPassword,
        autoLoginAfterMounted,
        toggleCustomEndpoint,
        logout,
        relogin,
        deleteSavedLogin,
        login,
        handleAutoLogin,
        handleLogoutEvent,
        handleCurrentUserUpdate,
        loginComplete,
        getAllSavedCredentials,
        getSavedCredentials,
        setCachedConfig,
        setAttemptingAutoLogin,
        getPermissions
    };
});
