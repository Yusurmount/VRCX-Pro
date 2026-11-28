import { reactive } from 'vue';
const watchState = reactive({
    isAuthenticated: false,
    isLoggedIn: false,
    isFriendsLoaded: false,
    isFavoritesLoaded: false,
    // Bumped on every logout so in-flight /auth/user responses that resolve
    // afterwards cannot resurrect the session (see runLogoutFlow).
    sessionEpoch: 0
});

export { watchState };
