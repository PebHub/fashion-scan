// This version of the app. It must match VERSION in sw.js (a test checks), raised for each release.
export const APP_VERSION = 'fashionscan-2';

// Tests open the app with ?test, so they never touch a real wardrobe.
export const DATABASE = new URLSearchParams(location.search).has('test') ? 'fashionscan-test' : 'fashionscan';
