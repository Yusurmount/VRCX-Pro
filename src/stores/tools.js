import { defineStore } from 'pinia';
import { reactive, ref, toRefs } from 'vue';

const initialDialogState = () => ({
    groupCalendar: false,
    blockedGroups: false,
    groupInvites: false,
    noteExport: false,
    exportDiscordNames: false,
    editInviteMessages: false,
    autoChangeStatus: false,
    infoCompletion: false,
    dataExport: false,
    moderationReports: false,
    purchaseHistory: false
});

export const useToolsStore = defineStore('Tools', () => {
    const dialogs = reactive(initialDialogState());
    const activeExportSource = ref(null);

    function setActiveExportSource(source) {
        activeExportSource.value = source;
    }

    function setDialogVisible(dialogKey, value) {
        if (!(dialogKey in dialogs)) {
            console.warn(
                `[toolsStore] Unknown dialog key "${dialogKey}" passed to setDialogVisible`
            );
            return;
        }
        dialogs[dialogKey] = value;
    }

    function openDialog(dialogKey) {
        setDialogVisible(dialogKey, true);
    }

    function closeDialog(dialogKey) {
        setDialogVisible(dialogKey, false);
    }

    function closeAllDialogs() {
        Object.keys(dialogs).forEach((dialogKey) => {
            dialogs[dialogKey] = false;
        });
    }

    return {
        ...toRefs(dialogs),
        activeExportSource,
        setActiveExportSource,
        setDialogVisible,
        openDialog,
        closeDialog,
        closeAllDialogs
    };
});
