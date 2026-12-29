// This version of the app. It must match VERSION in sw.js (a test checks), raised for each release.
export const APP_VERSION = 'fashionscan-4';

// Tests open the app with ?test, so they never touch a real wardrobe.
const isTest = new URLSearchParams(location.search).has('test');
export const DATABASE = isTest ? 'fashionscan-test' : 'fashionscan';

// The key of the app registered at dropbox.com/developers. It is no secret. Without it, the app
// doesn't offer Dropbox.
export const DROPBOX_APP_KEY = isTest ? 'test' : 'j41de2ix74j4yyg';
