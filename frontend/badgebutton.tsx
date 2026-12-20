// The battery badge as a button in Big Picture's top bar: the D-pad reaches
// it next to the music icon, and A (or a click) opens Windows Settings >
// Bluetooth & devices > Devices, which lists every connected device (headsets
// too) with its battery level.
//
// Like the music icon it is a Steam Focusable rendered into the top bar's
// own controller row (see musicbutton.tsx), in Big Picture and in the in-game
// overlay. Where that row is not found, battery.ts shows the plain badge instead.
import { Focusable } from 'millennium';
import { useState } from 'react';
import { findNav } from './musicbutton';

export const BADGE_BUTTON_ID = 'couch-mode-badge-button';
const FOCUS_CLASS = 'gpfocus';

export type BadgeState = { percent: number; name: string } | null;
type Placed = { host: HTMLElement; root: any; node: any; key: string };

const placed = new Map<Document, Placed>();

async function openDeviceSettings() {
	try {
		const result = await backend.openDeviceSettings();
		if (result !== 'ok') console.warn('Couch Mode: could not open the device settings:', result);
	} catch (error) {
		console.warn('Couch Mode: could not open the device settings', error);
	}
}

// The same controller outline as the plain badge.
function Controller() {
	return (
		<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" style={{ flex: '0 0 auto', width: '20px', height: '20px' }}>
			<path d="M7 7h10c2 0 3 2 4 7l.5 3c.3 2-2 3-3 1l-2-3h-9l-2 3c-1 2-3.3 1-3-1L3 14c1-5 2-7 4-7Z" fill="none" stroke="currentColor" strokeWidth="1.5" />
			<path d="M7 10v4m-2-2h4m7-1h.1m2 2h.1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
		</svg>
	);
}

function BadgeButton({ className, state }: { className: string; state: NonNullable<BadgeState> }) {
	const [focused, setFocused] = useState(false);
	const text = `${state.percent}%`;
	const label = `${state.name}: ${text}. Open Bluetooth & devices`;
	return (
		<Focusable
			className={className}
			role="button"
			aria-label={label}
			title={label}
			noFocusRing
			focusClassName={FOCUS_CLASS}
			onFocus={() => setFocused(true)}
			onBlur={() => setFocused(false)}
			onActivate={() => void openDeviceSettings()}
			onClick={() => void openDeviceSettings()}
			style={{
				display: 'inline-flex', alignItems: 'center', alignSelf: 'stretch', gap: '5px', padding: '0 8px',
				fontFamily: 'inherit', fontSize: '14px', fontWeight: 600, lineHeight: 'normal', whiteSpace: 'nowrap',
				userSelect: 'none', flex: '0 0 auto', boxSizing: 'border-box', minWidth: 0, maxWidth: '86px', overflow: 'hidden',
				cursor: 'pointer',
				// The same white box as Steam's focused top bar items, in case its class is not applied.
				...(focused ? { background: 'rgb(255, 255, 255)', color: 'rgb(0, 0, 0)' } : { color: 'inherit' }),
			}}
		>
			<Controller />
			<span>{text}</span>
		</Focusable>
	);
}

export function removeBadgeButton(doc: Document) {
	const entry = placed.get(doc);
	placed.delete(doc);
	try { entry?.root?.unmount(); } catch { /* the window may be gone */ }
	entry?.host.remove();
}

// Puts the button in the row before `before`. Returns its host element (the
// place to put the music icon before) and the button (null while there is
// nothing to show), or null when the row has no focus node, in which case
// the caller shows the plain badge.
export function placeBadgeButton(doc: Document, row: HTMLElement, before: Element, className: string, state: BadgeState):
	{ host: HTMLElement; button: HTMLElement | null } | null {
	const nav = findNav(row);
	const dom = (window as any).SP_REACTDOM;
	let entry = placed.get(doc);
	if (entry && entry.node !== (nav?.node ?? null)) {
		removeBadgeButton(doc);
		entry = undefined;
	}
	if (!nav || typeof dom?.createRoot !== 'function') return null;
	if (!entry) {
		const host = doc.createElement('div');
		host.id = BADGE_BUTTON_ID;
		host.style.display = 'contents';
		entry = { host, root: dom.createRoot(host), node: nav.node, key: '' };
		placed.set(doc, entry);
	}
	const { host } = entry;
	if (host.parentElement !== row || host.nextElementSibling !== before) row.insertBefore(host, before);
	// Render only when something shown changed, so the row is not rebuilt on every check.
	const key = state ? `${state.percent}|${state.name}|${className}` : '';
	if (key !== entry.key) {
		entry.key = key;
		const tree = <nav.Context value={nav.node}>{state && <BadgeButton className={className} state={state} />}</nav.Context>;
		if (typeof dom.flushSync === 'function') dom.flushSync(() => entry!.root.render(tree));
		else entry.root.render(tree);
	}
	host.style.display = state ? 'contents' : 'none';
	return { host, button: state ? host.firstElementChild as HTMLElement | null : null };
}

export function hideBadgeButton(doc: Document) {
	const entry = placed.get(doc);
	if (entry) entry.host.style.display = 'none';
}
