<script setup>
    import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';
    import { useI18n } from 'vue-i18n';

    import { Alert, AlertDescription } from '@/components/ui/alert';
    import { Badge } from '@/components/ui/badge';
    import { Button } from '@/components/ui/button';
    import {
        Dialog,
        DialogContent,
        DialogDescription,
        DialogFooter,
        DialogHeader,
        DialogTitle
    } from '@/components/ui/dialog';
    import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
    import { InputGroupButton, InputGroupField } from '@/components/ui/input-group';
    import { Panel } from '@/components/ui/panel';
    import { Checkbox } from '@/components/ui/checkbox';
    import { Progress } from '@/components/ui/progress';
    import { Spinner } from '@/components/ui/spinner';

    import { invoke, onEvent } from './bridge.js';

    const { t } = useI18n();

    const open = ref(true);
    const step = ref('welcome');
    const busy = ref(false);
    const errorMessage = ref('');
    /** Mock install timer id when no host is attached. */
    let mockTimer = null;

    const state = reactive({
        product: 'VRCX-Pro',
        version: '',
        defaultInstallDir: '',
        installDir: '',
        desktopShortcut: true,
        startMenuShortcut: true,
        runAfterInstall: true,
        progress: 0,
        progressMessage: ''
    });

    const title = computed(() => {
        switch (step.value) {
            case 'directory':
                return t('installer.directory.title');
            case 'options':
                return t('installer.options.title');
            case 'progress':
                return t('installer.progress.title');
            case 'finish':
                return t('installer.finish.title');
            default:
                return t('installer.welcome.title');
        }
    });

    const description = computed(() => {
        switch (step.value) {
            case 'directory':
                return t('installer.directory.description');
            case 'options':
                return t('installer.options.description');
            case 'progress':
                return t('installer.progress.description');
            case 'finish':
                return t('installer.finish.description');
            default:
                return t('installer.welcome.subtitle');
        }
    });

    const canGoBack = computed(() => !busy.value && (step.value === 'directory' || step.value === 'options'));
    const canContinue = computed(() => {
        if (step.value === 'directory') {
            return !busy.value && state.installDir.trim().length > 0;
        }
        if (step.value === 'options') {
            return !busy.value;
        }
        return false;
    });

    let unsubscribe = null;

    onMounted(async () => {
        try {
            const boot = await invoke('getState');
            state.product = boot.product || 'VRCX-Pro';
            state.version = boot.version || '';
            state.defaultInstallDir = boot.defaultInstallDir || 'C:\\Program Files\\VRCX-Pro';
            state.installDir = state.defaultInstallDir;
        } catch (error) {
            errorMessage.value = error?.message || t('installer.errors.load_failed');
        }

        unsubscribe = onEvent((msg) => {
            if (!msg || typeof msg !== 'object') return;
            if (msg.event === 'installProgress') {
                state.progress = Number(msg.percent) || 0;
                state.progressMessage = msg.message || '';
                if (step.value === 'options' || step.value === 'welcome') {
                    step.value = 'progress';
                }
                return;
            }
            if (msg.event === 'installComplete') {
                stopMockProgress();
                busy.value = false;
                if (msg.success) {
                    errorMessage.value = '';
                    state.progress = 100;
                    step.value = 'finish';
                } else {
                    step.value = 'options';
                    errorMessage.value = msg.error || t('installer.errors.install_failed');
                }
            }
        });
    });

    onUnmounted(() => {
        if (unsubscribe) unsubscribe();
        stopMockProgress();
    });

    function stopMockProgress() {
        if (mockTimer) {
            clearInterval(mockTimer);
            mockTimer = null;
        }
    }

    function goBack() {
        if (busy.value) return;
        errorMessage.value = '';
        if (step.value === 'directory') step.value = 'welcome';
        else if (step.value === 'options') step.value = 'directory';
    }

    async function goNext() {
        errorMessage.value = '';
        if (step.value === 'welcome') {
            step.value = 'directory';
            return;
        }
        if (step.value === 'directory') {
            step.value = 'options';
            return;
        }
        if (step.value === 'options') {
            await startInstall();
        }
    }

    async function pickDirectory() {
        try {
            const result = await invoke('browseDirectory', {
                current: state.installDir
            });
            if (result?.path) state.installDir = result.path;
        } catch (error) {
            errorMessage.value = error?.message || String(error);
        }
    }

    async function startInstall() {
        busy.value = true;
        errorMessage.value = '';
        state.progress = 0;
        state.progressMessage = t('installer.progress.preparing');
        step.value = 'progress';

        try {
            await invoke('startInstall', {
                installDir: state.installDir.trim(),
                desktopShortcut: state.desktopShortcut,
                startMenuShortcut: state.startMenuShortcut,
                runAfterInstall: state.runAfterInstall
            });
        } catch (error) {
            busy.value = false;
            step.value = 'options';
            errorMessage.value = error?.message || String(error);
            return;
        }

        // Browser preview: no host drives progress — simulate a short run.
        if (!hasRealHost()) {
            mockTimer = setInterval(() => {
                state.progress = Math.min(100, state.progress + 4);
                if (state.progress >= 100) {
                    stopMockProgress();
                    busy.value = false;
                    step.value = 'finish';
                }
            }, 90);
        }
    }

    function hasRealHost() {
        return typeof window !== 'undefined' && !!window.chrome?.webView?.postMessage;
    }

    async function abortInstall() {
        stopMockProgress();
        try {
            await invoke('abortInstall');
        } catch {
            // ignore
        }
        busy.value = false;
        step.value = 'options';
    }

    function finish() {
        open.value = false;
        invoke('close').catch(() => {});
    }

    function quit() {
        open.value = false;
        invoke('close').catch(() => {});
    }
</script>

<template>
    <div class="flex h-full w-full items-center justify-center bg-background p-4">
        <Dialog v-model:open="open">
            <DialogContent
                class="sm:max-w-lg border border-border bg-background/85 shadow-lg backdrop-blur-xl backdrop-saturate-[1.4]"
                :show-close-button="step === 'progress'"
                @escape-key-down="step === 'welcome' ? quit() : undefined"
                @interact-outside.prevent>
                <!-- Welcome header: same composition as WelcomeDialog (centered logo + title) -->
                <template v-if="step === 'welcome'">
                    <div class="flex flex-col items-center pt-2 text-center">
                        <img
                            src="/assets/VRCX.png"
                            alt=""
                            class="mb-3 size-16 rounded-full"
                            draggable="false"
                            @error="$event.target.style.display = 'none'" />
                        <DialogTitle class="text-[22px] font-bold tracking-tight">
                            {{ title }}
                        </DialogTitle>
                        <DialogDescription class="mt-1.5 text-sm text-muted-foreground">
                            {{ description }}
                        </DialogDescription>
                    </div>

                    <Panel variant="subtle" padding="md">
                        <p class="text-sm text-muted-foreground">
                            {{ t('installer.welcome.path_hint', { path: state.defaultInstallDir }) }}
                        </p>
                    </Panel>

                    <Alert>
                        <AlertDescription>
                            {{ t('installer.welcome.note') }}
                        </AlertDescription>
                    </Alert>
                </template>

                <template v-else>
                    <DialogHeader>
                        <DialogTitle class="flex items-center gap-2">
                            {{ title }}
                            <Badge v-if="state.version && step !== 'progress'" variant="secondary">
                                v{{ state.version }}
                            </Badge>
                        </DialogTitle>
                        <DialogDescription>{{ description }}</DialogDescription>
                    </DialogHeader>

                    <!-- Directory -->
                    <div v-if="step === 'directory'" class="flex flex-col gap-4">
                        <FieldGroup class="gap-3">
                            <Field>
                                <FieldLabel for="install-dir">
                                    {{ t('installer.directory.label') }}
                                </FieldLabel>
                                <FieldContent class="flex-row items-center gap-2">
                                    <InputGroupField
                                        id="install-dir"
                                        v-model="state.installDir"
                                        :disabled="busy"
                                        spellcheck="false"
                                        autocomplete="off">
                                        <template #trailing>
                                            <InputGroupButton
                                                variant="outline"
                                                size="sm"
                                                :disabled="busy"
                                                @click="pickDirectory">
                                                {{ t('installer.directory.browse') }}
                                            </InputGroupButton>
                                        </template>
                                    </InputGroupField>
                                </FieldContent>
                                <FieldDescription>
                                    {{ t('installer.directory.hint') }}
                                </FieldDescription>
                            </Field>
                        </FieldGroup>
                    </div>

                    <!-- Options -->
                    <div v-else-if="step === 'options'" class="flex flex-col gap-4">
                        <FieldGroup class="gap-4">
                            <Field orientation="horizontal">
                                <FieldLabel for="opt-desktop">
                                    {{ t('installer.options.desktop') }}
                                </FieldLabel>
                                <FieldContent>
                                    <Checkbox id="opt-desktop" v-model="state.desktopShortcut" :disabled="busy" />
                                    <FieldDescription class="ml-2">
                                        {{ t('installer.options.desktop_hint') }}
                                    </FieldDescription>
                                </FieldContent>
                            </Field>
                            <Field orientation="horizontal">
                                <FieldLabel for="opt-menu">
                                    {{ t('installer.options.start_menu') }}
                                </FieldLabel>
                                <FieldContent>
                                    <Checkbox id="opt-menu" v-model="state.startMenuShortcut" :disabled="busy" />
                                    <FieldDescription class="ml-2">
                                        {{ t('installer.options.start_menu_hint') }}
                                    </FieldDescription>
                                </FieldContent>
                            </Field>
                            <Field orientation="horizontal">
                                <FieldLabel for="opt-run">
                                    {{ t('installer.options.run_after') }}
                                </FieldLabel>
                                <FieldContent>
                                    <Checkbox id="opt-run" v-model="state.runAfterInstall" :disabled="busy" />
                                    <FieldDescription class="ml-2">
                                        {{ t('installer.options.run_after_hint') }}
                                    </FieldDescription>
                                </FieldContent>
                            </Field>
                        </FieldGroup>

                        <Panel variant="muted" padding="sm">
                            <div class="flex flex-wrap items-center gap-2 text-xs">
                                <span class="text-muted-foreground">
                                    {{ t('installer.options.target') }}
                                </span>
                                <Badge variant="outline" class="font-mono">
                                    {{ state.installDir }}
                                </Badge>
                            </div>
                        </Panel>
                    </div>

                    <!-- Progress -->
                    <div v-else-if="step === 'progress'" class="flex flex-col gap-4">
                        <div class="flex items-start gap-3">
                            <Spinner class="mt-0.5 size-4 text-muted-foreground" />
                            <p class="text-sm text-muted-foreground">
                                {{ state.progressMessage || description }}
                            </p>
                        </div>
                        <div class="flex items-center justify-between gap-3">
                            <span class="truncate text-sm text-muted-foreground">
                                {{ state.progressMessage || t('installer.progress.preparing') }}
                            </span>
                            <Badge variant="secondary" class="tabular-nums"> {{ state.progress }}% </Badge>
                        </div>
                        <Progress
                            :model-value="state.progress"
                            class="h-2 w-full"
                            :aria-label="t('installer.progress.title')" />
                    </div>

                    <!-- Finish -->
                    <div v-else-if="step === 'finish'" class="flex flex-col gap-4">
                        <Panel variant="subtle" padding="md">
                            <div class="flex flex-wrap items-center gap-2 text-sm">
                                <span class="text-muted-foreground">
                                    {{ t('installer.finish.location') }}
                                </span>
                                <Badge variant="outline" class="font-mono">
                                    {{ state.installDir }}
                                </Badge>
                            </div>
                        </Panel>
                        <p class="text-sm text-muted-foreground">
                            {{ t('installer.finish.uninstall_note') }}
                        </p>
                    </div>

                    <Alert v-if="errorMessage && step !== 'progress'" variant="destructive">
                        <AlertDescription>{{ errorMessage }}</AlertDescription>
                    </Alert>
                </template>

                <DialogFooter>
                    <template v-if="step === 'welcome'">
                        <Button variant="outline" size="sm" @click="quit">
                            {{ t('installer.welcome.quit') }}
                        </Button>
                        <Button size="sm" @click="goNext">
                            {{ t('installer.welcome.continue') }}
                        </Button>
                    </template>
                    <template v-else-if="step === 'directory' || step === 'options'">
                        <Button v-if="canGoBack" variant="outline" size="sm" @click="goBack">
                            {{ t('installer.actions.back') }}
                        </Button>
                        <Button size="sm" :disabled="!canContinue" @click="goNext">
                            {{ step === 'options' ? t('installer.actions.install') : t('installer.actions.next') }}
                        </Button>
                    </template>
                    <template v-else-if="step === 'progress'">
                        <Button variant="outline" size="sm" :disabled="!busy" @click="abortInstall">
                            {{ t('installer.actions.cancel') }}
                        </Button>
                    </template>
                    <template v-else-if="step === 'finish'">
                        <Button size="sm" @click="finish">
                            {{ t('installer.finish.done') }}
                        </Button>
                    </template>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    </div>
</template>
