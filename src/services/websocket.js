import { reactive } from 'vue';
import { toast } from 'vue-sonner';

import {
    useFriendStore,
    useGalleryStore,
    useGroupStore,
    useInstanceStore,
    useLocationStore,
    useNotificationStore,
    useSharedFeedStore,
    useUiStore,
    useUserStore
} from '../stores';
import { applyUser, applyCurrentUser } from '../coordinators/userCoordinator';
import {
    onGroupLeft,
    applyGroup,
    getGroupDialogGroup,
    handleGroupMember
} from '../coordinators/groupCoordinator';
import {
    handleFriendAdd,
    handleFriendDelete
} from '../coordinators/friendRelationshipCoordinator';
import { debounce, parseLocation } from '../shared/utils';
import { AppDebug } from './appConfig';
import { queryRequest } from '../api';
import { request } from './request';
import { runUpdateFriendFlow } from '../coordinators/friendPresenceCoordinator';
import { runSetCurrentUserLocationFlow } from '../coordinators/locationCoordinator';
import { watchState } from './watchState';
import { useNotificationRulesStore } from '../stores/notificationRules';

import * as workerTimers from 'worker-timers';

let webSocket = null;
let reconnectTimer = null;
let lastWebSocketMessage = '';
let webSocketClosedGracefully = true;

// Token cache to skip re-fetching /auth on every reconnect.
const _authTokenTtl = 30 * 1000; // reuse a token fetched within the last 30s
let _cachedAuthToken = null;
let _cachedAuthTokenAt = 0;
let _authTokenPromise = null; // in-flight /auth fetch shared by prewarm + connect

// Debounced owned-items refresh; the store is resolved lazily inside the callback.
const refreshOwnedItems = debounce(
    () => useUserStore().getAllProductPurchases(),
    5000
);

/**
 * Reactive WebSocket state for status bar telemetry.
 * - connected: whether the WS is currently open
 * - messageCount: total messages received (used for rate delta)
 */
export const wsState = reactive({
    connected: false,
    messageCount: 0,
    bytesReceived: 0
});

/**
 *
 */
export function initWebsocket() {
    if (
        (!watchState.isLoggedIn && !watchState.isAuthenticated) ||
        webSocket !== null
    ) {
        return;
    }

    // Reuse a recently fetched token to avoid the ~1s /auth round-trip
    // (which goes through the .NET sidecar) on every reconnect.
    if (_cachedAuthToken && Date.now() - _cachedAuthTokenAt < _authTokenTtl) {
        connectWebSocket(_cachedAuthToken);
        return;
    }

    return ensureAuthToken()
        .then((token) => {
            if (token) {
                connectWebSocket(token);
            }
        })
        .catch((err) => {
            console.error('WebSocket init error:', err);
        });
}

/**
 * Ensures a valid WS auth token is available, returning it. Reuses the cache
 * or a shared in-flight request so prewarm and the connect path never issue
 * two /auth calls.
 * @returns {Promise<string | null>}
 */
function ensureAuthToken() {
    if (_cachedAuthToken && Date.now() - _cachedAuthTokenAt < _authTokenTtl) {
        return Promise.resolve(_cachedAuthToken);
    }
    if (_authTokenPromise === null) {
        _authTokenPromise = request('auth', { method: 'GET' })
            .then((json) => {
                if (json?.ok) {
                    _cachedAuthToken = json.token;
                    _cachedAuthTokenAt = Date.now();
                    return json.token;
                }
                return null;
            })
            .finally(() => {
                _authTokenPromise = null;
            });
    }
    return _authTokenPromise;
}

/**
 * @param {string} token
 * @returns {void}
 */
function connectWebSocket(token) {
    const userStore = useUserStore();
    const notificationStore = useNotificationStore();
    const friendStore = useFriendStore();
    const notificationRulesStore = useNotificationRulesStore();
    if (webSocket !== null) {
        return;
    }
    const socket = new WebSocket(`${AppDebug.websocketDomain}/?auth=${token}`);
    socket.onopen = () => {
        wsState.connected = true;
        if (
            !webSocketClosedGracefully &&
            watchState.isLoggedIn &&
            watchState.isFriendsLoaded
        ) {
            console.warn('WebSocket reconnected after unexpected closure');
            webSocketClosedGracefully = true;
            notificationStore.refreshNotifications();
            friendStore.refreshFriends();
            notificationRulesStore.initRules();
        }
        if (AppDebug.debugWebSocket) {
            console.log('WebSocket connected');
        }
    };
    socket.onclose = ({ code, reason }) => {
        wsState.connected = false;
        const isCurrentSocket = webSocket === socket;
        if (isCurrentSocket) {
            webSocket = null;
        }
        try {
            socket.close();
        } catch (err) {
            console.error('Error closing WebSocket:', err);
        }
        webSocketClosedGracefully = code === 1000 || code === 1001; // Normal Closure or Going Away
        if (!webSocketClosedGracefully || AppDebug.debugWebSocket) {
            console.log('WebSocket closed', { code, reason });
        }
        reconnectTimer = workerTimers.setTimeout(() => {
            reconnectTimer = null;
            if (
                watchState.isLoggedIn &&
                watchState.isFriendsLoaded &&
                webSocket === null
            ) {
                initWebsocket();
            }
        }, 5000);
    };
    socket.onerror = () => {
        if (AppDebug.errorNoty) {
            toast.dismiss(AppDebug.errorNoty);
        }
        AppDebug.errorNoty = toast.error('WebSocket Error');
        socket.onclose(
            new CloseEvent('close', {
                code: 1006, // Abnormal Closure
                reason: 'WebSocket Error'
            })
        );
    };
    socket.onmessage = ({ data }) => {
        try {
            wsState.messageCount++;
            wsState.bytesReceived += data.length;
            if (lastWebSocketMessage === data) {
                // pls no spam
                return;
            }
            lastWebSocketMessage = data;
            let json;
            try {
                json = JSON.parse(data);
                json.content = JSON.parse(json.content);
            } catch {
                // ignore parse error
            }
            handlePipeline({
                json
            });
            if (AppDebug.debugWebSocket && json.content) {
                let displayName = '';
                const user = userStore.cachedUsers.get(json.content.userId);
                if (user) {
                    displayName = user.displayName;
                }
                console.log('WebSocket', json.type, displayName, json.content);
            }
        } catch (err) {
            console.error(err);
        }
    };
    webSocket = socket;
}

/**
 * @returns {void}
 */
export function closeWebSocket() {
    // Invalidate cached auth token after logout / manual close so we don't
    // reuse a token for a different auth session.
    _cachedAuthToken = null;
    _cachedAuthTokenAt = 0;
    if (reconnectTimer !== null) {
        workerTimers.clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }
    const socket = webSocket;
    if (socket === null) {
        return;
    }
    socket.onclose = null;
    webSocket = null;
    wsState.connected = false;
    try {
        socket.close();
    } catch (err) {
        console.error('Error closing WebSocket:', err);
    }
}

/**
 * @returns {void}
 */
export function reconnectWebSocket() {
    if (!watchState.isLoggedIn || !watchState.isFriendsLoaded) {
        return;
    }
    closeWebSocket();
    initWebsocket();
}

/**
 * Pre-fetches the WS auth token as early as possible (in parallel with
 * friend-list loading) and stores it in the cache, so that when friends are
 * ready and initWebsocket runs, it can open the WS immediately without the
 * ~1s /auth round-trip sitting on the critical path.
 * @returns {void}
 */
export function prewarmAuthToken() {
    if (!watchState.isLoggedIn) {
        return;
    }
    // best-effort: kick off (or await) the shared /auth fetch so the token is
    // cached by the time isFriendsLoaded flips and initWebsocket runs
    ensureAuthToken().catch(() => {
        // warmup is best-effort; initWebsocket will fetch if still absent
    });
}

/**
 * @param {object} args
 */
function handlePipeline(args) {
    const userStore = useUserStore();
    const locationStore = useLocationStore();
    const galleryStore = useGalleryStore();
    const notificationStore = useNotificationStore();
    const sharedFeedStore = useSharedFeedStore();
    const friendStore = useFriendStore();
    const groupStore = useGroupStore();
    const uiStore = useUiStore();
    const instanceStore = useInstanceStore();
    const notificationRulesStore = useNotificationRulesStore();
    const { type, content, err } = args.json;
    if (typeof err !== 'undefined') {
        console.error('PIPELINE: error', args);
        if (AppDebug.errorNoty) {
            toast.dismiss(AppDebug.errorNoty);
        }
        AppDebug.errorNoty = toast.error(`WebSocket Error: ${err}`);
        return;
    }
    if (typeof content === 'undefined') {
        console.error('PIPELINE: missing content', args);
        return;
    }
    if (typeof content.user !== 'undefined') {
        // I forgot about this...
        delete content.user.state;
    }
    switch (type) {
        case 'notification':
            notificationStore.handleNotification({
                json: content,
                params: {
                    notificationId: content.id
                }
            });
            notificationStore.handlePipelineNotification({
                json: content,
                params: {
                    notificationId: content.id
                }
            });
            break;

        case 'notification-v2':
            console.log('notification-v2', content);
            notificationStore.handleNotificationV2({
                json: content,
                params: {
                    notificationId: content.id
                }
            });
            break;

        case 'notification-v2-delete':
            console.log('notification-v2-delete', content);
            for (var id of content.ids) {
                notificationStore.handleNotificationV2Hide(id);
                notificationStore.handleNotificationSee(id);
            }
            break;

        case 'notification-v2-update':
            console.log('notification-v2-update', content);
            notificationStore.handleNotificationV2Update({
                json: content.updates,
                params: {
                    notificationId: content.id
                }
            });
            break;

        case 'see-notification':
            notificationStore.handleNotificationSee(content);
            break;

        case 'hide-notification':
            notificationStore.handleNotificationHide(content);
            notificationStore.handleNotificationSee(content);
            break;

        case 'response-notification':
            notificationStore.handleNotificationHide(content.notificationId);
            notificationStore.handleNotificationSee(content.notificationId);
            break;

        case 'friend-add':
            applyUser(content.user);
            handleFriendAdd({
                params: {
                    userId: content.userId
                }
            });
            break;

        case 'friend-delete':
            handleFriendDelete({
                params: {
                    userId: content.userId
                }
            });
            break;

        case 'friend-online':
            // Where is instanceId, travelingToWorld, travelingToInstance?
            // More JANK, what a mess
            const $location = parseLocation(content.location);
            const $travelingToLocation = parseLocation(
                content.travelingToLocation
            );
            if (content?.user?.id) {
                const onlineJson = {
                    id: content.userId,
                    platform: content.platform,
                    state: 'online',

                    location: content.location,
                    worldId: content.worldId,
                    instanceId: $location.instanceId,
                    travelingToLocation: content.travelingToLocation,
                    travelingToWorld: $travelingToLocation.worldId,
                    travelingToInstance: $travelingToLocation.instanceId,

                    ...content.user
                };
                applyUser(onlineJson);
            } else {
                console.error('friend-online missing user id', content);
                runUpdateFriendFlow(content.userId, 'online');
            }
            notificationRulesStore.evaluateRules('friend_online', { userId: content.userId, displayName: content.user?.displayName || '' });
            break;

        case 'friend-active':
            if (content?.user?.id) {
                const activeJson = {
                    id: content.userId,
                    platform: content.platform,
                    state: 'active',

                    location: 'offline',
                    worldId: 'offline',
                    instanceId: 'offline',
                    travelingToLocation: 'offline',
                    travelingToWorld: 'offline',
                    travelingToInstance: 'offline',

                    ...content.user
                };
                applyUser(activeJson);
            } else {
                console.error('friend-active missing user id', content);
                runUpdateFriendFlow(content.userId, 'active');
            }
            break;

        case 'friend-offline':
            // more JANK, hell yeah
            const offlineJson = {
                id: content.userId,
                platform: content.platform,
                state: 'offline',

                location: 'offline',
                worldId: 'offline',
                instanceId: 'offline',
                travelingToLocation: 'offline',
                travelingToWorld: 'offline',
                travelingToInstance: 'offline'
            };
            applyUser(offlineJson);
            notificationRulesStore.evaluateRules('friend_offline', { userId: content.userId, displayName: '' });
            break;

        case 'friend-update':
            applyUser(content.user);
            break;

        case 'friend-location':
            const $location1 = parseLocation(content.location);
            const $travelingToLocation1 = parseLocation(
                content.travelingToLocation
            );
            if (!content?.user?.id) {
                console.error('friend-location missing user id', content);
                const jankLocationJson = {
                    id: content.userId,
                    location: content.location,
                    worldId: content.worldId,
                    instanceId: $location1.instanceId,
                    travelingToLocation: content.travelingToLocation,
                    travelingToWorld: $travelingToLocation1.worldId,
                    travelingToInstance: $travelingToLocation1.instanceId
                };
                applyUser(jankLocationJson);
                break;
            }
            const locationJson = {
                location: content.location,
                worldId: content.worldId,
                instanceId: $location1.instanceId,
                travelingToLocation: content.travelingToLocation,
                travelingToWorld: $travelingToLocation1.worldId,
                travelingToInstance: $travelingToLocation1.instanceId,
                ...content.user,
                state: 'online' // JANK
            };
            applyUser(locationJson);

            break;

        case 'user-update':
            applyCurrentUser(content.user);
            break;

        case 'user-location':
            // update current user location
            if (content.userId !== userStore.currentUser.id) {
                console.error('user-location wrong userId', content);
                break;
            }

            // content.user: {} // we don't trust this
            // content.world: {} // this is long gone
            // content.worldId // where did worldId go?
            // content.instance // without worldId, this is useless

            runSetCurrentUserLocationFlow(
                content.location,
                content.travelingToLocation
            );
            break;

        case 'group-joined':
            // var groupId = content.groupId;
            // $app.onGroupJoined(groupId);
            break;

        case 'group-left':
            onGroupLeft(content.groupId);
            break;

        case 'group-role-updated':
            const groupId = content.role.groupId;
            queryRequest
                .fetch('group.force', { groupId, includeRoles: true })
                .then((args) => applyGroup(args.json));
            console.log('group-role-updated', content);

            // content {
            //   role: {
            //     createdAt: string,
            //     description: string,
            //     groupId: string,
            //     id: string,
            //     isManagementRole: boolean,
            //     isSelfAssignable: boolean,
            //     name: string,
            //     order: number,
            //     permissions: string[],
            //     requiresPurchase: boolean,
            //     requiresTwoFactor: boolean
            break;

        case 'group-member-updated':
            var member = content.member;
            if (!member) {
                console.error('group-member-updated missing member', content);
                break;
            }
            const groupId1 = member.groupId;
            if (
                groupStore.groupDialog.visible &&
                groupStore.groupDialog.id === groupId1
            ) {
                getGroupDialogGroup(groupId1);
            }
            handleGroupMember({
                json: member,
                params: {
                    groupId: groupId1
                }
            });
            console.log('group-member-updated', member);
            break;

        case 'instance-queue-joined':
        case 'instance-queue-position':
            var instanceId = content.instanceLocation;
            var position = content.position ?? 0;
            var queueSize = content.queueSize ?? 0;
            instanceStore.instanceQueueUpdate(instanceId, position, queueSize);
            break;

        case 'instance-queue-ready':
            // var expiry = Date.parse(content.expiry);
            instanceStore.instanceQueueReady(content.instanceLocation);
            break;

        case 'instance-queue-left':
            instanceStore.removeQueuedInstance(content.instanceLocation);
            // $app.instanceQueueClear();
            break;

        case 'content-refresh':
            var contentType = content.contentType;
            console.log('content-refresh', content);
            if (contentType === 'icon') {
                if (
                    galleryStore.galleryDialogVisible &&
                    !galleryStore.galleryDialogIconsLoading
                ) {
                    galleryStore.refreshVRCPlusIconsTable();
                }
            } else if (contentType === 'gallery') {
                if (
                    galleryStore.galleryDialogVisible &&
                    !galleryStore.galleryDialogGalleryLoading
                ) {
                    galleryStore.refreshGalleryTable();
                }
            } else if (contentType === 'emoji') {
                if (
                    galleryStore.galleryDialogVisible &&
                    !galleryStore.galleryDialogEmojisLoading
                ) {
                    galleryStore.refreshEmojiTable();
                }
            } else if (contentType === 'sticker') {
                // on sticker upload
            } else if (contentType === 'print') {
                if (content.actionType === 'created') {
                    galleryStore.tryDeleteOldPrints();
                } else if (
                    galleryStore.galleryDialogVisible &&
                    !galleryStore.galleryDialogPrintsLoading
                ) {
                    galleryStore.refreshPrintTable();
                }
            } else if (contentType === 'prints') {
                // lol
            } else if (contentType === 'avatar') {
                // hmm, utilizing this might be too spamy and cause UI to move around
            } else if (contentType === 'world') {
                // hmm
            } else if (contentType === 'created') {
                // on avatar upload, might be gone now
            } else if (contentType === 'avatargallery') {
                // on avatar gallery image upload
            } else if (contentType === 'invitePhoto') {
                // on uploading invite photo
            } else if (contentType === 'inventory') {
                if (
                    galleryStore.galleryDialogVisible &&
                    !galleryStore.galleryDialogInventoryLoading
                ) {
                    galleryStore.getInventory();
                }
                refreshOwnedItems();
                // on consuming a bundle
                // {contentType: 'inventory', itemId: 'inv_', itemType: 'prop', actionType: 'add'}
            } else if (!contentType) {
                console.log('content-refresh without contentType', content);
            } else {
                console.log(
                    'Unknown content-refresh type',
                    content.contentType
                );
            }
            break;

        case 'instance-closed':
            // TODO: get worldName, groupName, hardClose
            const noty = {
                type: 'instance.closed',
                location: content.instanceLocation,
                message: 'Instance Closed',
                created_at: new Date().toJSON()
            };
            if (
                notificationStore.notificationTable.filters[0].value.length ===
                    0 ||
                notificationStore.notificationTable.filters[0].value.includes(
                    noty.type
                )
            ) {
                uiStore.notifyMenu('notification');
            }
            notificationStore.queueNotificationNoty(noty);
            notificationStore.appendNotificationTableEntry(noty);
            sharedFeedStore.addEntry(noty);
            break;

        case 'economy-update':
            userStore.setCurrentUserCredits(content?.walletBalance);
            break;

        default:
            console.log('Unknown pipeline type', args.json);
    }
}
