// Big Picture ignores the controller while Xbox Game Bar is open.
// Game Bar opens in front of Big Picture, but Steam keeps reading the
// controller in the background, so both used to move and click at once.
// The backend tells whether Game Bar is open on screen (backend/gamebar.lua),
// whichever window has the focus. Steam's focus navigation asks its "catch all"
// handlers before it acts on a button; one that returns true swallows the
// button (Steam uses the same hook to keep Big Picture still in VR).
import { settings } from './config';

const POLL_MS = 150;

let timer: number | null = null;
let alive = false;
let gameBarOpen = false;
let registration: { Unregister: () => void } | null = null;
// Buttons pressed while Game Bar was open: their release is swallowed too,
// even when Game Bar has closed by then (B closes Game Bar on its press).
const heldInGameBar = new Set<number>();

function enabled(): boolean {
	return settings()?.gamebar_block !== false;
}

function catchAll(button: number, down: boolean): boolean {
	if (down) {
		if (!gameBarOpen || !enabled()) return false;
		heldInGameBar.add(button);
		return true;
	}
	return heldInGameBar.delete(button);
}

function setOpen(open: boolean) {
	if (open === gameBarOpen) return;
	gameBarOpen = open;
	console.log(`Couch Mode: Game Bar ${open ? 'opened, Big Picture ignores the controller' : 'closed'}`);
}

async function tick() {
	if (!alive) return;
	try {
		const answer = await backend.gameBarOpen();
		setOpen(answer === 'yes');
	} catch (error) {
		setOpen(false);
	}
	if (alive) timer = window.setTimeout(tick, POLL_MS);
}

export function startGameBar() {
	const nav = (window as any).FocusNavController;
	if (typeof nav?.SetCatchAllGamepadInput !== 'function') {
		console.warn('Couch Mode: Steam\'s FocusNavController is missing, cannot ignore the controller under Game Bar');
		return;
	}
	registration = nav.SetCatchAllGamepadInput(catchAll);
	alive = true;
	void tick();
}

export function stopGameBar() {
	alive = false;
	if (timer !== null) window.clearTimeout(timer);
	timer = null;
	registration?.Unregister();
	registration = null;
	gameBarOpen = false;
	heldInGameBar.clear();
}
