import { request } from '../services/request';
import { handleConfig } from '../coordinators/userCoordinator';

const loginReq = {
    /**
     * @param {{ code: string }} params One-time password
     * @returns {Promise<{json: any, params: { code: string }}>}
     */
    verifyOTP(params) {
        return request('auth/twofactorauth/otp/verify', {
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
     * @param {{ code: string }} params One-time token
     * @returns {Promise<{json: any, params: { code: string }}>}
     */
    verifyTOTP(params) {
        return request('auth/twofactorauth/totp/verify', {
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
     * @param {{ code: string }} params One-time token
     * @returns {Promise<{json: any, params: { code: string }}>}
     */
    verifyEmailOTP(params) {
        return request('auth/twofactorauth/emailotp/verify', {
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
     * @returns {Promise<{json: any}>}
     */
    getConfig() {
        return request('config', {
            method: 'GET'
        }).then((json) => {
            const args = {
                json
            };
            handleConfig(args);
            return args;
        });
    },

    /**
     * @returns {Promise<{ json: { deviceCode: string, verificationUrlComplete: string, interval: number, expiresIn: number } }>}
     */
    getDeviceCode() {
        return request('auth/device/code', {
            method: 'POST'
        }).then((json) => {
            const args = {
                json
            };
            return args;
        });
    },

    /**
     * @param {{ deviceCode: string }} params
     * @returns {Promise<{ json: { user?: object }, params: { deviceCode: string } }>}
     */
    getDeviceStatus(params) {
        return request('auth/device/status', {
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
     * @param {{ email: string }} params
     * @returns {Promise<{ json: any, params: { email: string } }>}
     */
    resetPassword(params) {
        return request('auth/password', {
            method: 'PUT',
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
     * @returns {Promise<{ json: any }>}
     */
    getPermissions() {
        return request('auth/permissions', {
            method: 'GET',
            params: { condensed: true }
        }).then((json) => {
            const args = {
                json
            };
            return args;
        });
    }
};

export default loginReq;
