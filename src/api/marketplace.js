import { request } from '../services/request';
import { useUserStore } from '../stores';

/**
 *
 */
function getCurrentUserId() {
    return useUserStore().currentUser.id;
}

const marketplaceReq = {
    /**
     * @param {object} params
     * @returns {Promise<{json: any, params: object}>}
     */
    searchAvatars(params) {
        const query = Object.fromEntries(
            Object.entries(params).filter(([, value]) => value !== undefined)
        );
        return request('avatars', {
            method: 'GET',
            params: query
        }).then((json) => {
            const args = {
                json,
                params
            };
            return args;
        });
    },

    /**
     * @param {object} params
     * @returns {Promise<{json: any[], params: object}>}
     */
    getStoreShelves(params) {
        return request('economy/store/shelves', {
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
     * @param {object} params
     * @returns {Promise<{json: any[], params: object}>}
     */
    getProductPurchases(params) {
        return request('economy/purchases', {
            method: 'GET',
            params
        }).then((json) => {
            useUserStore().setCachedPurchases(json);
            const args = {
                json,
                params
            };
            return args;
        });
    },

    /**
     * @param {{listingId: string}} params
     * @returns {Promise<{json: any, params: {listingId: string}}>}
     */
    getProductListing(params) {
        return request(`listing/${params.listingId}`, {
            method: 'GET',
            params: { hydrate: true }
        }).then((json) => {
            const args = {
                json,
                params
            };
            return args;
        });
    },

    /**
     * @param {{listingId: string, totalPrice: number, quantity: number}} params
     * @returns {Promise<{json: any, params: object}>}
     */
    purchaseListing(params) {
        return request('economy/purchase/listing', {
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
     * @param {{subscriberId: string, n?: number, offset?: number}} params
     * @returns {Promise<{json: any, params: object}>}
     */
    getEconomySubscriptions(params) {
        return request('economy/subscriptions', {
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
     * @param {object} params
     * @returns {Promise<{json: any, params: object}>}
     */
    getEconomyTransactions(params) {
        return request(
            `user/${getCurrentUserId()}/economy/transactions`,
            {
                method: 'GET',
                params
            }
        ).then((json) => {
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
    getVRChatCredits() {
        return request(`user/${getCurrentUserId()}/economy/balance`, {
            method: 'GET'
        }).then((json) => {
            const args = {
                json
            };
            return args;
        });
    }
};

export default marketplaceReq;
