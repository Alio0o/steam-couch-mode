// Keeps the player in their game instead of Big Picture's dark page.
// After the PC wakes from sleep it brings a running game back to the front.
// When sleep is started from Big Picture's power menu, Steam's window stays in
// front of the game after waking (often still dark), so the player had to
// hold the guide button to get back to the game. This does what Big Picture's
// own Resume button does (SteamClient.Apps.RaiseWindowForGame).

import { settings } from './config';

const TICK_MS = 250;
const SLEEP_GAP_MS = 15000;   // a timer this late means the PC was asleep
const RESUME_WAIT_MS = 10000; // longest wait for Steam to un-suspend the game
const RAISE_DELAYS_MS = [0, 1500, 4000];

let tick: number | null = null;
let lastTick = 0;
let wasShowingResume = false;
let pending: number[] = [];
let resumeStarted = 0;

function store(): any {
	return (window as any).SteamUIStore;
}

function suspendStore(): any {
	return (window as any).SuspendResumeStore;
}

function runningGame(): any | null {
	const s = store();
	const app = s?.MainRunningApp ?? (Array.isArray(s?.RunningApps) ? s.RunningApps[0] : null);
	return app && app.gameid ? app : null;
}

function raise(reason: string) {
	const app = runningGame();
	if (!app) {
		console.log(`Couch Mode: ${reason}, no game running`);
		return;
	}
	try {
		const overlays = store()?.WindowStore?.GetOverlayInstances?.(app.appid) ?? [];
		for (const overlay of overlays) overlay?.NavigateToRunningApp?.();
	} catch (error) {
		console.warn('Couch Mode: could not reset the game overlay after waking', error);
	}
	try {
		(window as any).SteamClient.Apps.RaiseWindowForGame(app.gameid);
		console.log(`Couch Mode: ${reason}, brought ${app.display_name ?? app.appid} to the front`);
	} catch (error) {
		console.warn('Couch Mode: could not bring the game to the front after waking', error);
	}
}

function clearPending() {
	for (const id of pending) window.clearTimeout(id);
	pending = [];
}

function enabled(): boolean {
	return settings()?.stay_in_game !== false;
}

function scheduleRaise(reason: string) {
	clearPending();
	if (!enabled()) return;
	for (const delay of RAISE_DELAYS_MS) pending.push(window.setTimeout(() => raise(reason), delay));
}

// Steam un-suspends the game first and shows its resume screen meanwhile;
// raising the game before that finishes would be undone.
function resumeDone(): boolean {
	const s = suspendStore();
	if (!s) return true;
	return !s.show_resume_ui && !s.suspending;
}

// Big Picture's /apprunning page is meant to sit behind the game. On Windows
// it is just a dark page with a spinner, and after 5 seconds its B button
// even quits the game. Whenever Big Picture shows it on screen with no Steam
// menu open, go back to the game, or to Home if no game is running.
const APP_RUNNING = '/apprunning';
const HOME = '/library/home';
const DARK_PAGE_MS = 700;    // how long the page must stay up first
const DARK_RETRY_MS = 3000;  // pause between attempts while it stays up
let darkSince = 0;
let darkLastAction = 0;

function mainWindow(): any {
	return store()?.WindowStore?.GamepadUIMainWindowInstance ?? null;
}

function onDarkPage(): boolean {
	const w = mainWindow();
	const doc: Document | undefined = w?.BrowserWindow?.document;
	// Big Picture stays visible behind the game, so only act when it has focus.
	if (!w || !doc || doc.visibilityState !== 'visible' || !doc.hasFocus()) return false;
	if (w.m_history?.location?.pathname !== APP_RUNNING) return false;
	if (w.MenuStore?.GetOpenSideMenu?.() !== 0) return false; // Steam menu or Quick Access open
	if (w.GetShowingGlobalModal?.()) return false;
	return true;
}

function leaveDarkPage(now: number) {
	if (!enabled() || !onDarkPage()) { darkSince = 0; return; }
	if (darkSince === 0) { darkSince = now; return; }
	if (now - darkSince < DARK_PAGE_MS || now - darkLastAction < DARK_RETRY_MS) return;
	darkLastAction = now;
	const app = runningGame();
	if (app) {
		// Still starting: the game's window is not there yet to show.
		if (app.display_status !== undefined && app.display_status !== 4 && store()?.WindowStore?.BHasAppWindow?.(app.appid) === false) return;
		raise('dark Big Picture page');
	} else {
		console.log('Couch Mode: dark Big Picture page with no game running, going Home');
		try { mainWindow()?.Navigate?.(HOME); } catch (error) { console.warn('Couch Mode: could not go Home', error); }
	}
}

function onTick() {
	const now = Date.now();
	try { leaveDarkPage(now); } catch (error) { console.warn('Couch Mode: dark page check failed', error); }
	const slept = lastTick !== 0 && now - lastTick > SLEEP_GAP_MS;
	lastTick = now;

	// Steam turns on its resume screen when the PC wakes after Steam put it
	// to sleep; the time gap also catches sleep started from Windows.
	const showingResume = !!suspendStore()?.show_resume_ui;
	const steamResumed = !wasShowingResume && showingResume;
	wasShowingResume = showingResume;

	if ((slept || steamResumed) && resumeStarted === 0) resumeStarted = now;
	if (resumeStarted === 0) return;
	if (!resumeDone() && now - resumeStarted < RESUME_WAIT_MS) return;
	const waited = now - resumeStarted;
	resumeStarted = 0;
	scheduleRaise(waited >= RESUME_WAIT_MS ? 'resume screen still up' : 'resume finished');
}

// Steam calls NotifyResumeUIDone on its store once the game is un-suspended;
// the call goes through the object, so a wrapper on the instance sees it.
let patchedStore: any = null;
let originalDone: any = null;

function patchResumeDone() {
	const s = suspendStore();
	if (!s || typeof s.NotifyResumeUIDone !== 'function') return;
	patchedStore = s;
	originalDone = Object.prototype.hasOwnProperty.call(s, 'NotifyResumeUIDone') ? s.NotifyResumeUIDone : null;
	const steamDone = s.NotifyResumeUIDone;
	s.NotifyResumeUIDone = function (this: any, ...args: any[]) {
		const result = steamDone.apply(this, args);
		resumeStarted = 0;
		scheduleRaise('Steam finished resuming');
		return result;
	};
}

function unpatchResumeDone() {
	if (!patchedStore) return;
	if (originalDone) patchedStore.NotifyResumeUIDone = originalDone;
	else delete patchedStore.NotifyResumeUIDone;
	patchedStore = null;
	originalDone = null;
}

export function startResume() {
	lastTick = Date.now();
	try { patchResumeDone(); } catch (error) { console.warn('Couch Mode: could not watch Steam\'s resume', error); }
	wasShowingResume = !!suspendStore()?.show_resume_ui;
	tick = window.setInterval(onTick, TICK_MS);
	if (!suspendStore()) console.warn('Couch Mode: SuspendResumeStore is missing, waking is detected by time only');
	console.log('Couch Mode: will bring the game back after sleep');
}

export function stopResume() {
	if (tick !== null) window.clearInterval(tick);
	tick = null;
	unpatchResumeDone();
	clearPending();
	resumeStarted = 0;
}

// For testing from the console: window.__couchModeTestResume()
(window as any).__couchModeTestResume = () => scheduleRaise('test');
