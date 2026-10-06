<template>
    <div class="flex flex-col gap-10 py-2">
        <SettingsGroup :title="t('view.settings.general.general.header')">
            <div class="flex flex-col gap-0.5 px-1 py-1">
                <div class="flex-1">
                    <span class="block truncate font-medium text-sm leading-[18px]">{{
                        t('view.settings.general.general.version')
                    }}</span>
                    <span class="block truncate text-xs text-muted-foreground" v-text="appVersion"></span>
                </div>
            </div>

            <div
                class="flex flex-col gap-0.5 px-1 py-1 cursor-pointer"
                @click="openExternalLink('https://github.com/Yusurmount/VRCX-Pro/releases')">
                <div class="flex-1">
                    <span class="block truncate font-medium text-sm leading-[18px]">{{
                        t('view.settings.general.general.latest_app_version')
                    }}</span>
                    <span
                        v-if="latestAppVersion"
                        class="block truncate text-xs text-muted-foreground"
                        v-text="latestAppVersion"></span>
                    <span v-else class="block truncate text-xs text-muted-foreground">Click to view releases</span>
                </div>
            </div>

            <div class="flex flex-col gap-0.5 px-1 py-1 cursor-pointer" @click="openExternalLink(links.github)">
                <div class="flex-1">
                    <span class="block truncate font-medium text-sm leading-[18px]">{{
                        t('view.settings.general.general.repository_url')
                    }}</span>
                    <span v-once class="block truncate text-xs text-muted-foreground">{{ links.github }}</span>
                </div>
            </div>
        </SettingsGroup>

        <SettingsGroup :title="t('view.settings.general.vrcx_updater.header')">
            <div class="flex gap-2">
                <Button size="sm" variant="outline" @click="showChangeLogDialog">{{
                    t('view.settings.general.vrcx_updater.change_log')
                }}</Button>
                <Button
                    v-if="!noUpdater"
                    size="sm"
                    variant="outline"
                    @click="openExternalLink('https://github.com/Yusurmount/VRCX-Pro/releases')"
                    >{{ t('view.settings.general.vrcx_updater.change_build') }}</Button
                >
            </div>

            <template v-if="!noUpdater">
                <SettingsItem :label="t('view.settings.general.vrcx_updater.update_action')">
                    <Select :model-value="autoUpdateVRCX" @update:model-value="setAutoUpdateVRCX">
                        <SelectTrigger size="sm">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="Off">{{
                                t('view.settings.general.vrcx_updater.auto_update_off')
                            }}</SelectItem>
                            <SelectItem value="Notify">{{
                                t('view.settings.general.vrcx_updater.auto_update_notify')
                            }}</SelectItem>
                            <SelectItem value="Auto Download">{{
                                t('view.settings.general.vrcx_updater.auto_update_download')
                            }}</SelectItem>
                        </SelectContent>
                    </Select>
                </SettingsItem>
            </template>
            <div v-else class="text-sm text-muted-foreground">
                {{ t('view.settings.general.vrcx_updater.updater_disabled') }}
            </div>
        </SettingsGroup>

        <SettingsGroup :title="t('view.settings.general.application.header')">
            <SettingsItem v-if="!isLinux" :label="t('view.settings.general.application.startup')">
                <Switch :model-value="isStartAtWindowsStartup" @update:modelValue="setIsStartAtWindowsStartup" />
            </SettingsItem>

            <SettingsItem v-if="!isLinux" :label="t('view.settings.general.application.minimized')">
                <Switch :model-value="isStartAsMinimizedState" @update:modelValue="setIsStartAsMinimizedState" />
            </SettingsItem>
            <SettingsItem
                v-else
                :label="t('view.settings.general.application.minimized')"
                :description="t('view.settings.general.application.startup_linux')">
                <Switch :model-value="isStartAsMinimizedState" @update:modelValue="setIsStartAsMinimizedState" />
            </SettingsItem>

            <SettingsItem v-if="!isMacOS" :label="t('view.settings.general.application.tray')">
                <Switch :model-value="isCloseToTray" @update:modelValue="setIsCloseToTray" />
            </SettingsItem>

            <SettingsItem
                v-if="!isLinux"
                :label="t('view.settings.general.application.disable_gpu_acceleration')"
                :description="t('view.settings.general.application.disable_gpu_acceleration_tooltip')">
                <Switch :model-value="disableGpuAcceleration" @update:modelValue="setDisableGpuAcceleration" />
            </SettingsItem>

            <SettingsItem
                v-if="!isLinux"
                :label="t('view.settings.general.application.disable_vr_overlay_gpu_acceleration')"
                :description="t('view.settings.general.application.disable_gpu_acceleration_tooltip')">
                <Switch
                    :model-value="disableVrOverlayGpuAcceleration"
                    @update:modelValue="setDisableVrOverlayGpuAcceleration" />
            </SettingsItem>

            <SettingsItem :label="t('view.settings.general.application.proxy')">
                <Button size="sm" variant="outline" @click="promptProxySettings">{{
                    t('view.settings.general.application.proxy')
                }}</Button>
            </SettingsItem>

            <SettingsItem :label="t('view.settings.general.application.restore_defaults')">
                <Button size="sm" variant="outline" @click="restoreDefaultPreferences">
                    <RotateCcw class="h-4 w-4 mr-1" />
                    {{ t('view.settings.general.application.restore_defaults') }}
                </Button>
            </SettingsItem>
        </SettingsGroup>

        <SettingsGroup :title="t('view.settings.general.logging.header')">
            <SettingsItem
                :label="t('view.settings.general.logging.max_file_size')"
                :description="t('view.settings.general.logging.max_file_size_description')">
                <NumberField
                    :model-value="logMaxFileSizeMb"
                    :min="1"
                    :max="100"
                    :step="1"
                    :format-options="{ maximumFractionDigits: 0 }"
                    class="w-32"
                    @update:modelValue="setLogMaxFileSizeMb">
                    <NumberFieldContent>
                        <NumberFieldDecrement />
                        <NumberFieldInput />
                        <NumberFieldIncrement />
                    </NumberFieldContent>
                </NumberField>
            </SettingsItem>

            <SettingsItem
                :label="t('view.settings.general.logging.retention_days')"
                :description="t('view.settings.general.logging.retention_days_description')">
                <NumberField
                    :model-value="logRetentionDays"
                    :min="1"
                    :max="90"
                    :step="1"
                    :format-options="{ maximumFractionDigits: 0 }"
                    class="w-32"
                    @update:modelValue="setLogRetentionDays">
                    <NumberFieldContent>
                        <NumberFieldDecrement />
                        <NumberFieldInput />
                        <NumberFieldIncrement />
                    </NumberFieldContent>
                </NumberField>
            </SettingsItem>
        </SettingsGroup>

        <SettingsGroup :title="t('view.settings.general.legal_notice.header')">
            <div class="flex flex-col gap-2 text-sm text-muted-foreground mb-2">
                <p class="m-0">
                    &copy; 2019-2026
                    <a class="cursor-pointer" @click="openExternalLink('https://github.com/pypy-vrc')">pypy</a> &amp;
                    <a class="cursor-pointer" @click="openExternalLink('https://github.com/Natsumi-sama')">Natsumi</a>
                    &amp;
                    <a class="cursor-pointer" @click="openExternalLink('https://github.com/Map1en')">Map1en</a>
                </p>
                <p class="m-0">
                    &copy; 2026
                    <a class="cursor-pointer" @click="openExternalLink('https://github.com/Yusurmount')">Yusurmount</a>
                </p>
                <p class="m-0">{{ t('view.settings.general.legal_notice.info') }}</p>
                <p class="m-0">{{ t('view.settings.general.legal_notice.disclaimer1') }}</p>
                <p class="m-0">{{ t('view.settings.general.legal_notice.disclaimer2') }}</p>
            </div>

            <SettingsItem :label="t('view.settings.general.legal_notice.open_source_software_notice')">
                <Button size="sm" variant="outline" @click="openOSSDialog">{{
                    t('view.settings.general.legal_notice.open_source_software_notice')
                }}</Button>
            </SettingsItem>
        </SettingsGroup>

        <OpenSourceSoftwareNoticeDialog v-if="ossDialog" v-model:ossDialog="ossDialog" />
    </div>
</template>

<script setup>
    import { computed, defineAsyncComponent, ref } from 'vue';
    import { Button } from '@/components/ui/button';
    import { Switch } from '@/components/ui/switch';
    import { RotateCcw } from 'lucide-vue-next';
    import { toast } from 'vue-sonner';
    import { storeToRefs } from 'pinia';
    import { useI18n } from 'vue-i18n';

    import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
    import {
        NumberField,
        NumberFieldContent,
        NumberFieldDecrement,
        NumberFieldIncrement,
        NumberFieldInput
    } from '@/components/ui/number-field';
    import { useGeneralSettingsStore, useModalStore, useVrcxStore, useVRCXUpdaterStore } from '@/stores';
    import { links } from '@/shared/constants';
    import { openExternalLink } from '@/shared/utils';

    import SettingsGroup from '../SettingsGroup.vue';
    import SettingsItem from '../SettingsItem.vue';

    const { t } = useI18n();

    const generalSettingsStore = useGeneralSettingsStore();
    const vrcxUpdaterStore = useVRCXUpdaterStore();
    const modalStore = useModalStore();
    const vrcxStore = useVrcxStore();

    const {
        isStartAtWindowsStartup,
        isStartAsMinimizedState,
        isCloseToTray,
        disableGpuAcceleration,
        disableVrOverlayGpuAcceleration,
        logMaxFileSizeMb,
        logRetentionDays
    } = storeToRefs(generalSettingsStore);

    const {
        setIsStartAtWindowsStartup,
        setIsStartAsMinimizedState,
        setIsCloseToTray,
        setDisableGpuAcceleration,
        setDisableVrOverlayGpuAcceleration,
        promptProxySettings,
        setLogMaxFileSizeMb,
        setLogRetentionDays
    } = generalSettingsStore;

    const { appVersion, autoUpdateVRCX, latestAppVersion, noUpdater } = storeToRefs(vrcxUpdaterStore);
    const { setAutoUpdateVRCX, checkForVRCXUpdate, showVRCXUpdateDialog, showChangeLogDialog } = vrcxUpdaterStore;

    const ossDialog = ref(false);
    const isLinux = computed(() => LINUX);
    const isMacOS = computed(() => {
        return navigator.platform.indexOf('Mac') > -1;
    });

    const OpenSourceSoftwareNoticeDialog = defineAsyncComponent(
        () => import('../../dialogs/OpenSourceSoftwareNoticeDialog.vue')
    );

    /**
     *
     */
    function openOSSDialog() {
        ossDialog.value = true;
    }

    /**
     * Restore all preference settings to their default values.
     * This only resets settings in the "首选项" (Application) section.
     */
    async function restoreDefaultPreferences() {
        const { ok } = await modalStore.confirm({
            title: t('view.settings.general.application.restore_defaults_confirm_title'),
            description: t('view.settings.general.application.restore_defaults_confirm_description'),
            confirmText: t('common.actions.reset'),
            cancelText: t('common.actions.cancel')
        });
        if (!ok) return;

        // Reset isStartAtWindowsStartup -> false
        if (isStartAtWindowsStartup.value) {
            generalSettingsStore.setIsStartAtWindowsStartup();
        }

        // Reset isStartAsMinimizedState -> false
        if (isStartAsMinimizedState.value) {
            generalSettingsStore.setIsStartAsMinimizedState();
        }

        // Reset isCloseToTray -> false
        if (isCloseToTray.value) {
            generalSettingsStore.setIsCloseToTray();
        }

        // Reset disableGpuAcceleration -> false
        if (disableGpuAcceleration.value) {
            generalSettingsStore.setDisableGpuAcceleration();
        }

        // Reset disableVrOverlayGpuAcceleration -> false
        if (disableVrOverlayGpuAcceleration.value) {
            generalSettingsStore.setDisableVrOverlayGpuAcceleration();
        }

        // Reset proxy server -> ''
        if (vrcxStore.proxyServer) {
            vrcxStore.setProxyServer('');
            await VRCXStorage.Set('VRCX_ProxyServer', '');
            await VRCXStorage.Save();
        }

        toast.success(t('view.settings.general.application.restore_defaults_success'));
        toast.info(t('view.settings.general.application.restore_defaults_restart_notice'), { duration: 5000 });
    }
</script>
