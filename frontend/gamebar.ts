// Big Picture ignores the controller while Xbox Game Bar or Windows'
// on-screen keyboard is open. Both show over Big Picture, but Steam keeps
// reading the controller in the background, so Big Picture used to move and
// click along. The backend tells what is showing (backend/gamebar.lua),
// whichever window has the focus.
//
// Steam's focus navigation asks its "catch all" handlers before it acts on a
// button; one that returns true swallows the button (Steam uses the same hook
// to keep Big Picture still in VR). Only buttons from the controller are
// swallowed: keys typed with the on-screen keyboard arrive through Steam's
// keyboard input and still work. To tell the two apart, the controller
// source's dispatch is wrapped so it marks the presses it delivers (they reach
// the catch-all handlers synchronously, checked live 2026-12-28).
import { settings } from './config';

const POLL_MS = 150;
const GAMEPAD_SOURCE = 1; // Steam's navigation source type for controllers

let timer: number | null = null;
let alive = false;
let covered: string | null = null; // 'gamebar', 'keyboard' or null
let registration: { Unregister: () => void } | null = null;
let fromGamepad = false;
let wrapped: { source: any; restore: () => void } | null = null;
// Buttons pressed while covered: their release is swallowed too, even when
// Game Bar has closed by then (B closes Game Bar on its press).
const heldWhileCovered = new Set<number>();

function enabled(): boolean {
	return settings()?.gamebar_block !== false;
}

function blocking(): boolean {
	return covered !== null && enabled();
}

function catchAll(button: number, down: boolean): boolean {
	if (!fromGamepad) return false;
	if (down) {
		if (!blocking()) return false;
		heldWhileCovered.add(button);
		return true;
	}
	return heldWhileCovered.delete(button);
}

function gamepadSource(): any {
	const sources: any[] = (window as any).FocusNavController?.m_rgGamepadInputSources ?? [];
	return sources.find(s => s?.GetSourceType?.() === GAMEPAD_SOURCE) ?? null;
}

// Marks presses from the controller, and drops its stick input (scrolling)
// while blocking. Wraps the instance's callback lists; Steam's own methods
// on their prototype stay as they are.
function wrapSource() {
	const source = gamepadSource();
	if (!source || wrapped?.source === source) return;
	unwrapSource();
	const lists = [source.m_ButtonDownCallbacks, source.m_ButtonUpCallbacks, source.m_AnalogCallbacks];
	if (lists.some(list => typeof list?.Dispatch !== 'function')) return;
	const [down, up, analog] = lists;
	const mark = (list: any) => {
		const steam = list.Dispatch;
		list.Dispatch = function (this: any, ...args: any[]) {
			fromGamepad = true;
			try { return steam.apply(this, args); } finally { fromGamepad = false; }
		};
	};
	mark(down);
	mark(up);
	const steamAnalog = analog.Dispatch;
	analog.Dispatch = function (this: any, ...args: any[]) {
		if (blocking()) return;
		return steamAnalog.apply(this, args);
	};
	wrapped = {
		source,
		restore: () => { for (const list of lists) delete list.Dispatch; },
	};
}

function unwrapSource() {
	wrapped?.restore();
	wrapped = null;
	fromGamepad = false;
}

function setCovered(what: string | null) {
	if (what === covered) return;
	covered = what;
	console.log(what
		? `Couch Mode: ${what === 'gamebar' ? 'Game Bar' : 'on-screen keyboard'} is open, Big Picture ignores the controller`
		: 'Couch Mode: Big Picture follows the controller again');
}

async function tick() {
	if (!alive) return;
	try { wrapSource(); } catch (error) { console.warn('Couch Mode: could not watch the controller input', error); }
	try {
		const answer = await backend.gameBarOpen();
		setCovered(answer === 'gamebar' || answer === 'keyboard' ? answer : null);
	} catch (error) {
		setCovered(null);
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
	unwrapSource();
	covered = null;
	heldWhileCovered.clear();
}

// For checking from the console: what the backend says is showing.
(window as any).__couchModeCovered = () => covered;
