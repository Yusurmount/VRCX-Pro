import { request } from '../services/request';

const moderationReportReq = {
    /**
     * @param {{ reportingUserId?: string, type?: string, n?: number, offset?: number }} params
     * @returns {Promise<{ json: any, params: any }>}
     */
    getModerationReports(params) {
        return request('moderationReports', {
            method: 'GET',
            params
        }).then((json) => {
            const args = {
                json,
                params
            };
            return args;
        });
    },

    /**
     * @param {{ type: string, category: string, reason: string, contentId: string, description?: string, details?: object }} params
     * @returns {Promise<{ json: any, params: any }>}
     */
    submitModerationReport(params) {
        return request('moderationReports', {
            method: 'POST',
            params
        }).then((json) => {
            const args = {
                json,
                params
            };
            return args;
        });
    },

    /**
     * @param {{ moderationReportId: string }} params
     * @returns {Promise<{ json: any, params: { moderationReportId: string } }>}
     */
    deleteModerationReport(params) {
        return request(`moderationReports/${params.moderationReportId}`, {
            method: 'DELETE'
        }).then((json) => {
            const args = {
                json,
                params
            };
            return args;
        });
    }
};

export default moderationReportReq;
