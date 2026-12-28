// Brings a running game back to the front after the PC wakes from sleep.
// When sleep is started from Big Picture's power menu, Steam's window stays in
// front of the game after waking (often still dark), so the player had to
// hold the guide button to get back to the game. This does what Big Picture's
// own Resume button does (SteamClient.Apps.RaiseWindowForGame).

const TICK_MS = 1000;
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
		console.log(`Couch Mode: woke from sleep (${reason}), no game running`);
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
		console.log(`Couch Mode: woke from sleep (${reason}), brought ${app.display_name ?? app.appid} to the front`);
	} catch (error) {
		console.warn('Couch Mode: could not bring the game to the front after waking', error);
	}
}

function clearPending() {
	for (const id of pending) window.clearTimeout(id);
	pending = [];
}

function scheduleRaise(reason: string) {
	clearPending();
	for (const delay of RAISE_DELAYS_MS) pending.push(window.setTimeout(() => raise(reason), delay));
}

// Steam un-suspends the game first and shows its resume screen meanwhile;
// raising the game before that finishes would be undone.
function resumeDone(): boolean {
	const s = suspendStore();
	if (!s) return true;
	return !s.show_resume_ui && !s.suspending;
}

function onTick() {
	const now = Date.now();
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
