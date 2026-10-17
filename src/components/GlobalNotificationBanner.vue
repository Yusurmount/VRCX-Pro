<template>
    <div
        v-if="bannerStore.current"
        class="global-notification-banner flex w-full shrink-0 items-center gap-2 border-b px-3 py-1.5"
        :class="toneClasses"
        role="status">
        <component :is="typeIcon" class="size-4 shrink-0 opacity-80" />
        <Badge variant="outline" class="shrink-0 text-xs opacity-80">
            {{ typeLabel }}
        </Badge>
        <TooltipWrapper side="bottom" :content="messageText" :delay-duration="400">
            <span class="min-w-0 flex-1 truncate text-sm select-none">
                <template v-if="senderPrefix">{{ senderPrefix }} — </template>
                {{ messageText }}
            </span>
        </TooltipWrapper>
        <div class="flex shrink-0 items-center gap-1">
            <template v-if="showActions">
                <TooltipWrapper
                    v-if="currentRow.type === 'friendRequest'"
                    side="bottom"
                    :content="t('view.notification.actions.accept')">
                    <Button
                        size="icon-sm"
                        variant="ghost"
                        class="size-6 opacity-80 hover:opacity-100"
                        :ariaLabel="t('view.notification.actions.accept')"
                        @click="handleAction((row) => notificationStore.acceptFriendRequestNotification(row))">
                        <Check class="size-3.5" />
                    </Button>
                </TooltipWrapper>

                <TooltipWrapper
                    v-if="currentRow.type === 'invite'"
                    side="bottom"
                    :content="t('view.notification.actions.decline_with_message')">
                    <Button
                        size="icon-sm"
                        variant="ghost"
                        class="size-6 opacity-80 hover:opacity-100"
                        :ariaLabel="t('view.notification.actions.decline_with_message')"
                        @click="handleAction((row) => showSendInviteResponseDialog(row))">
                        <MessageCircle class="size-3.5" />
                    </Button>
                </TooltipWrapper>

                <template v-if="currentRow.type === 'requestInvite'">
                    <TooltipWrapper
                        v-if="canInvite"
                        side="bottom"
                        :content="t('view.notification.actions.invite')">
                        <Button
                            size="icon-sm"
                            variant="ghost"
                            class="size-6 opacity-80 hover:opacity-100"
                            :ariaLabel="t('view.notification.actions.invite')"
                            @click="handleAction((row) => notificationStore.acceptRequestInvite(row))">
                            <Check class="size-3.5" />
                        </Button>
                    </TooltipWrapper>
                    <TooltipWrapper
                        side="bottom"
                        :content="t('view.notification.actions.decline_with_message')">
                        <Button
                            size="icon-sm"
                            variant="ghost"
                            class="size-6 opacity-80 hover:opacity-100"
                            :ariaLabel="t('view.notification.actions.decline_with_message')"
                            @click="handleAction((row) => showSendInviteRequestResponseDialog(row))">
                            <MessageCircle class="size-3.5" />
                        </Button>
                    </TooltipWrapper>
                </template>

                <template v-if="hasResponses">
                    <TooltipWrapper
                        v-for="response in currentRow.responses"
                        :key="`${response.text}:${response.type}`"
                        side="bottom"
                        :content="response.text">
                        <Button
                            size="icon-sm"
                            variant="ghost"
                            class="size-6 opacity-80 hover:opacity-100"
                            :ariaLabel="response.text"
                            @click="handleAction((row) => handleResponse(row, response))">
                            <component :is="getResponseIcon(response, currentRow.type)" class="size-3.5" />
                        </Button>
                    </TooltipWrapper>
                </template>

                <TooltipWrapper v-if="showDecline" side="bottom" :content="t('view.notification.actions.decline')">
                    <Button
                        size="icon-sm"
                        variant="ghost"
                        class="size-6 opacity-80 hover:opacity-100"
                        :ariaLabel="t('view.notification.actions.decline')"
                        @click="
                            handleAction((row) =>
                                shiftHeld ? notificationStore.hideNotification(row) : notificationStore.hideNotificationPrompt(row)
                            )
                        ">
                        <X class="size-3.5" />
                    </Button>
                </TooltipWrapper>
            </template>

            <Button
                size="sm"
                variant="ghost"
                class="h-7 gap-1 px-2 text-xs opacity-80 hover:opacity-100"
                :ariaLabel="t('view.global_banner.ignore')"
                @click="handleIgnore">
                <X class="size-3.5" />
                {{ t('view.global_banner.ignore') }}
            </Button>
        </div>

        <SendInviteResponseDialog
            v-model:send-invite-response-dialog="sendInviteResponseDialog"
            v-model:sendInviteResponseDialogVisible="sendInviteResponseDialogVisible" />
        <SendInviteRequestResponseDialog
            v-model:send-invite-response-dialog="sendInviteResponseDialog"
            v-model:sendInviteRequestResponseDialogVisible="sendInviteRequestResponseDialogVisible" />
    </div>
</template>

<script setup>
    import { computed, ref } from 'vue';
    import { storeToRefs } from 'pinia';
    import { useI18n } from 'vue-i18n';
    import {
        Ban,
        Bell,
        BellOff,
        Check,
        Link,
        Mail,
        MessageCircle,
        Reply,
        Send,
        Tag,
        UserPlus,
        Users,
        X
    } from 'lucide-vue-next';

    import { Badge } from '@/components/ui/badge';
    import { Button } from '@/components/ui/button';
    import { TooltipWrapper } from '@/components/ui/tooltip';
    import {
        useGameStore,
        useGalleryStore,
        useGlobalBannerStore,
        useInviteStore,
        useLocationStore,
        useNotificationStore,
        useUiStore,
        useUserStore
    } from '@/stores';
    import { useInviteChecks } from '@/composables/useInviteChecks';

    import SendInviteRequestResponseDialog from '../views/Notifications/dialogs/SendInviteRequestResponseDialog.vue';
    import SendInviteResponseDialog from '../views/Notifications/dialogs/SendInviteResponseDialog.vue';

    const { t, te } = useI18n();
    const bannerStore = useGlobalBannerStore();
    const notificationStore = useNotificationStore();
    const userStore = useUserStore();
    const uiStore = useUiStore();
    const { refreshInviteMessageTableData } = useInviteStore();
    const { clearInviteImageUpload } = useGalleryStore();
    const { currentUser } = storeToRefs(userStore);
    const { shiftHeld } = storeToRefs(uiStore);
    const { lastLocation } = storeToRefs(useLocationStore());
    const { isGameRunning } = storeToRefs(useGameStore());
    const { checkCanInvite } = useInviteChecks();

    const currentRow = computed(() => bannerStore.current?.row ?? {});
    const kind = computed(() => bannerStore.current?.kind ?? 'notification');

    // --- Tone (背景随类型/重要度变化) ---
    const TONE_CLASSES = {
        gray: 'bg-gray-100 dark:bg-gray-500/15 border-gray-300/70 dark:border-gray-400/30 text-gray-800 dark:text-gray-200',
        blue: 'bg-blue-50 dark:bg-blue-500/15 border-blue-300/70 dark:border-blue-400/30 text-blue-800 dark:text-blue-200',
        green: 'bg-green-50 dark:bg-green-500/15 border-green-300/70 dark:border-green-400/30 text-green-800 dark:text-green-200',
        amber: 'bg-amber-50 dark:bg-amber-950/40 border-amber-500/50 text-amber-700 dark:text-amber-300',
        red: 'bg-red-50 dark:bg-red-500/15 border-red-300/70 dark:border-red-400/30 text-red-800 dark:text-red-200',
        purple: 'bg-purple-50 dark:bg-purple-500/15 border-purple-300/70 dark:border-purple-400/30 text-purple-800 dark:text-purple-200'
    };

    const ANNOUNCEMENT_TYPES = new Set(['event.announcement', 'group.announcement', 'group.informative']);
    const JOIN_TYPES = new Set([
        'invite',
        'requestInvite',
        'group.invite',
        'group.joinRequest',
        'group.queueReady'
    ]);
    const FRIEND_REQUEST_TYPES = new Set([
        'friendRequest',
        'ignoredFriendRequest',
        'inviteResponse',
        'requestInviteResponse'
    ]);
    const RED_TYPES = new Set(['instance.closed', 'economy.alert', 'group.transfer']);

    function toneFor(kindValue, type) {
        if (kindValue === 'friendLog') return 'purple';
        if (ANNOUNCEMENT_TYPES.has(type)) return 'gray';
        if (JOIN_TYPES.has(type)) return 'blue';
        if (FRIEND_REQUEST_TYPES.has(type)) return 'green';
        if (type?.startsWith('moderation.') || RED_TYPES.has(type)) return 'red';
        return 'amber';
    }

    const toneClasses = computed(() => TONE_CLASSES[toneFor(kind.value, currentRow.value.type)] ?? TONE_CLASSES.amber);

    // --- Labels / message ---
    const typeLabel = computed(() => {
        if (kind.value === 'friendLog') {
            const key = `view.friend_log.filters.${currentRow.value.type}`;
            return te(key) ? t(key) : currentRow.value.type;
        }
        const key = `view.notification.filters.${currentRow.value.type}`;
        return te(key) ? t(key) : currentRow.value.type;
    });

    const TYPE_ICON_MAP = {
        friendRequest: UserPlus,
        ignoredFriendRequest: UserPlus,
        invite: Send,
        requestInvite: Send,
        inviteResponse: Send,
        requestInviteResponse: Send,
        boop: MessageCircle,
        message: Mail
    };

    const typeIcon = computed(() => {
        if (kind.value === 'friendLog') return Users;
        const type = currentRow.value.type;
        if (TYPE_ICON_MAP[type]) return TYPE_ICON_MAP[type];
        if (type?.startsWith('group.') || type === 'groupChange') return Users;
        return Bell;
    });

    const senderPrefix = computed(() => {
        if (kind.value !== 'notification') return '';
        const n = currentRow.value;
        return n.title || n.senderUsername || n.details?.groupName || '';
    });

    const messageText = computed(() => {
        const row = currentRow.value;
        if (kind.value === 'friendLog') {
            if (row.type === 'DisplayName') {
                return `${row.previousDisplayName ?? ''} → ${row.displayName ?? ''}`;
            }
            if (row.type === 'TrustLevel') {
                return `${row.displayName ?? ''} (${row.previousTrustLevel ?? ''} → ${row.trustLevel ?? ''})`;
            }
            return row.displayName || row.userId || '';
        }
        return (
            row.message ||
            row.details?.inviteMessage ||
            row.details?.requestMessage ||
            row.details?.responseMessage ||
            row.details?.worldName ||
            ''
        );
    });

    // --- Action gating (同步表格 columns.jsx 的按钮条件，删除日志除外) ---
    const showActions = computed(() => {
        if (kind.value !== 'notification') return false;
        const n = currentRow.value;
        if (n.senderUserId === currentUser.value?.id) return false;
        if (notificationStore.isNotificationExpired(n)) return false;
        return true;
    });

    const showDecline = computed(() => {
        const n = currentRow.value;
        const type = n.type;
        return (
            type !== 'requestInviteResponse' &&
            type !== 'inviteResponse' &&
            type !== 'message' &&
            type !== 'boop' &&
            type !== 'groupChange' &&
            !type?.includes('group.') &&
            !type?.includes('moderation.') &&
            !type?.includes('instance.') &&
            !n.link?.startsWith('economy.')
        );
    });

    const hasResponses = computed(() => Array.isArray(currentRow.value.responses));

    const canInvite = computed(() => {
        const location = lastLocation.value?.location;
        return Boolean(location) && isGameRunning.value && checkCanInvite(location);
    });

    function getResponseIcon(response, notificationType) {
        if (response?.type === 'link') return Link;
        switch (response?.icon) {
            case 'check':
                return Check;
            case 'cancel':
                return X;
            case 'ban':
                return Ban;
            case 'bell-slash':
                return BellOff;
            case 'reply':
                return notificationType === 'boop' ? MessageCircle : Reply;
            default:
                return Tag;
        }
    }

    /**
     * Every action closes the banner first; preview items never reach the real
     * handlers.
     * @param {(row: object) => void} run
     */
    function handleAction(run) {
        const item = bannerStore.current;
        if (!item) return;
        bannerStore.dismissCurrent();
        if (item.preview) return;
        run(item.row);
    }

    function handleResponse(row, response) {
        if (response.type === 'link') {
            notificationStore.openNotificationLink(response.data);
            return;
        }
        if (response.icon === 'reply' && row.type === 'boop') {
            userStore.showSendBoopDialog(row.senderUserId);
            return;
        }
        notificationStore.sendNotificationResponse(row.id, row.responses, response.type);
    }

    function handleIgnore() {
        bannerStore.ignoreCurrent();
    }

    // --- Invite response dialogs (与通知页一致的接线) ---
    const sendInviteResponseDialog = ref({
        messageSlot: {},
        invite: {}
    });
    const sendInviteResponseDialogVisible = ref(false);
    const sendInviteRequestResponseDialogVisible = ref(false);

    function showSendInviteResponseDialog(invite) {
        sendInviteResponseDialog.value.invite = invite;
        sendInviteResponseDialog.value.messageSlot = {};
        refreshInviteMessageTableData('response');
        clearInviteImageUpload();
        sendInviteResponseDialogVisible.value = true;
    }

    function showSendInviteRequestResponseDialog(invite) {
        sendInviteResponseDialog.value.invite = invite;
        sendInviteResponseDialog.value.messageSlot = {};
        refreshInviteMessageTableData('requestResponse');
        clearInviteImageUpload();
        sendInviteRequestResponseDialogVisible.value = true;
    }
</script>
