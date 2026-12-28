// Settings page in Millennium's plugin list (desktop Steam > Millennium > Plugins).
//
// Every row is a Steam Field, which Millennium draws as a card: the title
// with its control on the right in one line, and the description under them
// across the whole card (a control beside the description would squeeze it
// into a narrow column). Sliders are Steam's own slider rows, which span the
// card; inside a Field they collapse. Section titles are plain text between
// the cards, all in one style. Features are grouped, and a feature's extra
// settings fold open under its card.
import { DialogButton, Dropdown, Field, SliderField, TextField, Toggle } from 'millennium';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { loadSettings, onSettings, saveSetting, Settings } from './config';
import { listMusic, MusicList } from './music';

const HOLD_MIN = 200, HOLD_MAX = 2000, HOLD_STEP = 50;
// Steam's slider ignores `step` while dragging, so values are snapped here.
const snap = (v: number) => Math.min(HOLD_MAX, Math.max(HOLD_MIN, Math.round(v / HOLD_STEP) * HOLD_STEP));

const GROUP_GAP = 28;
const CARD_BG = 'rgb(35, 38, 46)'; // Millennium's settings card
const SUB = 'couchModeSub';

// Folded-out settings sit inside their feature's card, as plain rows with a
// thin line between them instead of cards inside a card.
const SUB_CSS = `
.${SUB} { background: transparent !important; margin: 0 !important; padding: 12px 0 !important; border-top: 1px solid rgba(255, 255, 255, 0.07); }
.${SUB}:first-child { border-top-color: rgba(255, 255, 255, 0.12); }
.${SUB} .DialogInput_Wrapper { flex: 1 1 auto; width: 100% !important; }
.${SUB} .DialogInput { width: 100% !important; box-sizing: border-box; }
`;

const HEADER_STYLE = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', minHeight: '36px', flex: '1 1 auto', width: '100%' } as const;

// The page is grouped (Controller, While playing, Music). Each feature is one
// card with its on/off switch; its extra settings fold open inside the card
// with the arrow button and start closed, so the page lists just the features.
function Group({ title, first }: { title: string; first?: boolean }) {
	return (
		<div style={{ margin: `${first ? 0 : GROUP_GAP}px 0 4px`, fontSize: '18px', fontWeight: 700, lineHeight: 1.3, color: '#fff' }}>
			{title}
		</div>
	);
}

function Chevron({ open }: { open: boolean }) {
	return (
		<svg width="16" height="16" viewBox="0 0 16 16" style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }}>
			<path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	);
}

function Feature(props: { label: string; description?: ReactNode; control: ReactNode; children?: ReactNode }) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<Field
				label={
					<div style={HEADER_STYLE}>
						<span style={{ fontWeight: 600, color: '#fff' }}>{props.label}</span>
						<div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: '8px' }}>
							{props.children && (
								<DialogButton
									style={{ minWidth: 0, width: '32px', height: '32px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', color: '#8b929a' }}
									onClick={() => setOpen(o => !o)}
								>
									<Chevron open={open} />
								</DialogButton>
							)}
							{props.control}
						</div>
					</div>
				}
				description={props.description}
				focusable={false}
				bottomSeparator="none"
			/>
			{open && (
				<div style={{ background: CARD_BG, padding: '0 20px 8px', marginTop: '-2px' }}>
					<style>{SUB_CSS}</style>
					{props.children}
				</div>
			)}
		</>
	);
}

// Steam's slider shows its label in small capitals; this keeps it like the
// other titles.
function Label({ children }: { children: ReactNode }) {
	return <span style={{ textTransform: 'none', letterSpacing: 'normal', fontSize: '14px', color: 'rgb(220, 222, 223)' }}>{children}</span>;
}

// A folded-out setting: the title and its control in one line, the
// description below. The row itself is not focusable; the control is.
function Row(props: { label: string; description?: ReactNode; disabled?: boolean; children: ReactNode }) {
	return (
		<Field
			className={SUB}
			label={
				<div style={HEADER_STYLE}>
					<span>{props.label}</span>
					<div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center' }}>{props.children}</div>
				</div>
			}
			description={props.description}
			disabled={props.disabled}
			focusable={false}
			bottomSeparator="none"
		/>
	);
}

// A folded-out setting with its control below the title, full width.
function WideRow(props: { label: string; description?: ReactNode; disabled?: boolean; children: ReactNode }) {
	return (
		<Field
			className={SUB}
			label={props.label}
			description={props.description}
			disabled={props.disabled}
			childrenLayout="below"
			childrenContainerWidth="max"
			bottomSeparator="none"
		>
			{props.children}
		</Field>
	);
}

function musicDescription(music: MusicList | null) {
	if (!music) return 'Checking...';
	const folder = music.folder ? `Put music files in ${music.folder}.` : '';
	if (!music.chosen) return `${music.error || 'No music yet.'} ${music.error?.startsWith('Put music') ? '' : folder}`.trim();
	const others = music.files > 1 ? ` ${music.files} files in the folder; Browse picks another.` : '';
	return `${music.chosen}.${others} ${folder}`.trim();
}

export function SettingsPage() {
	const [settings, setSettings] = useState<Settings | null>(null);
	const [error, setError] = useState('');
	const [keysDraft, setKeysDraft] = useState('');
	const [shotKeysDraft, setShotKeysDraft] = useState('');
	const [music, setMusic] = useState<MusicList | null>(null);
	const [browsing, setBrowsing] = useState(false);
	const pending = useRef<Record<string, number>>({});
	const [access, setAccess] = useState<'on' | 'off' | 'waiting' | ''>('');

	const checkMusic = () => { listMusic().then(setMusic).catch(e => setMusic({ folder: '', tracks: [], files: 0, chosen: '', error: String(e) })); };

	useEffect(() => {
		loadSettings()
			.then(s => { setSettings(s); setKeysDraft(s.keys); setShotKeysDraft(s.screenshot_keys); })
			.catch(e => setError(String(e)));
		backend.getXboxModeAccess().then(v => setAccess(v === 'on' ? 'on' : 'off')).catch(() => {});
		checkMusic();
		return () => Object.values(pending.current).forEach(id => window.clearTimeout(id));
	}, []);

	// The music icon in Big Picture's top bar can pause the music while this page is open.
	useEffect(() => onSettings(s => setSettings(cur => (cur && cur.music_paused !== s.music_paused ? { ...cur, music_paused: s.music_paused } : cur))), []);

	// Saves after a short pause, so a slider drag writes once.
	const save = <K extends keyof Settings>(key: K, value: Settings[K], delay = 0, then?: () => void) => {
		setSettings(s => (s ? { ...s, [key]: value } : s));
		window.clearTimeout(pending.current[key]);
		pending.current[key] = window.setTimeout(async () => {
			try {
				const result = await saveSetting(key, value);
				setError(result === 'ok' ? '' : result);
				if (result === 'ok') then?.();
			} catch (e) {
				setError(String(e));
			}
		}, delay);
	};

	// Windows shows its own admin prompt; reg.exe then runs on its own, so check again a few times.
	const changeAccess = async (state: 'on' | 'off') => {
		const result = await backend.setXboxModeAccess(state).catch(() => 'error');
		if (result !== 'started') { setError(result === 'cancelled' ? 'Windows did not get permission.' : 'Could not change Xbox mode access.'); return; }
		setError('');
		setAccess('waiting');
		for (let i = 0; i < 10; i++) {
			await new Promise(r => window.setTimeout(r, 1000));
			const now = await backend.getXboxModeAccess().catch(() => 'off');
			if (now === state) { setAccess(now); return; }
		}
		setAccess(state === 'on' ? 'off' : 'on');
		setError('Xbox mode access did not change.');
	};

	// The backend waits while Windows' dialog is open, then returns the file
	// name in the music folder (a file from elsewhere is copied in).
	const browse = async () => {
		setBrowsing(true);
		try {
			const result = await backend.browseMusic();
			if (result.startsWith('error: ')) setError(result.slice(7));
			else if (result) save('music_file', result, 0, checkMusic);
			else checkMusic();
		} catch (e) {
			setError(String(e));
		} finally {
			setBrowsing(false);
		}
	};

	if (!settings) return <Field label={error || 'Loading settings...'} />;
	if (!settings.windows) return <Field label="Not available" description={settings.unavailable_reason} />;

	const shortcut = settings.overlay_shortcut;
	return (
		<>
			{error && <Field label="Not saved" description={error} bottomSeparator="standard" />}

			<Group title="Controller" first />
			<Feature
				label="Battery next to the clock"
				description="Bluetooth controller battery in Big Picture and the game overlay."
				control={<Toggle value={settings.battery_badge} onChange={checked => save('battery_badge', checked)} />}
			/>
			<Feature
				label="Hold to open the Steam overlay"
				description="Hold a button in a game to open the overlay, for when the guide button goes to Game Bar."
				control={<Toggle value={shortcut} onChange={checked => save('overlay_shortcut', checked)} />}
			>
				<SliderField
					label={<Label>Hold time</Label>}
					value={settings.hold_ms}
					min={HOLD_MIN}
					max={HOLD_MAX}
					step={HOLD_STEP}
					showValue
					valueSuffix=" ms"
					disabled={!shortcut}
					className={SUB}
					bottomSeparator="none"
					onChange={v => { const hold = snap(v); if (hold !== settings.hold_ms) save('hold_ms', hold, 400); }}
				/>
				<Row label="Button" disabled={!shortcut}>
					<Dropdown
						rgOptions={[{ label: 'Menu', data: 'Menu' }, { label: 'View', data: 'View' }]}
						selectedOption={settings.button}
						disabled={!shortcut}
						onChange={option => save('button', option.data)}
					/>
				</Row>
				<WideRow label="Overlay keys" description="Same as Steam's overlay shortcut keys (Settings > In Game)." disabled={!shortcut}>
					<TextField
						value={keysDraft}
						disabled={!shortcut}
						onChange={e => { setKeysDraft(e.target.value); save('keys', e.target.value, 800); }}
					/>
				</WideRow>
				<WideRow
					label="Xbox mode controller access"
					description={
						access === 'on' ? 'On. The shortcut also works in Windows Xbox mode.'
						: access === 'waiting' ? 'Waiting for Windows...'
						: 'Needed in Windows Xbox mode, which hides the controller from plugins. Asks for administrator rights once.'
					}
				>
					<DialogButton
						style={{ width: '100%' }}
						disabled={access === '' || access === 'waiting'}
						onClick={() => changeAccess(access === 'on' ? 'off' : 'on')}
					>
						{access === 'on' ? 'Turn off' : 'Turn on'}
					</DialogButton>
				</WideRow>
			</Feature>
			<Feature
				label="DualSense mic button screenshot"
				description="Press the mic button in a game to take a Steam screenshot."
				control={<Toggle value={settings.mic_screenshot} onChange={checked => save('mic_screenshot', checked)} />}
			>
				<WideRow label="Screenshot keys" description="Same as Steam's screenshot keys (Settings > In Game), F12 by default." disabled={!settings.mic_screenshot}>
					<TextField
						value={shotKeysDraft}
						disabled={!settings.mic_screenshot}
						onChange={e => { setShotKeysDraft(e.target.value); save('screenshot_keys', e.target.value, 800); }}
					/>
				</WideRow>
			</Feature>

			<Group title="While playing" />
			<Feature
				label="Stay in the game"
				description="Leaves Steam's dark screen for the running game, also after waking the PC."
				control={<Toggle value={settings.stay_in_game} onChange={checked => save('stay_in_game', checked)} />}
			/>
			<Feature
				label="Game Bar takes the controller"
				description="While Game Bar or the on-screen keyboard is open, Big Picture ignores the controller."
				control={<Toggle value={settings.gamebar_block} onChange={checked => save('gamebar_block', checked)} />}
			/>
			<Feature
				label="Mute the game in the overlay"
				description="Sound comes back when the overlay closes."
				control={<Toggle value={settings.game_mute} onChange={checked => save('game_mute', checked)} />}
			/>

			<Group title="Music" />
			<Feature
				label="Music in Big Picture"
				description="Background music in Big Picture. Fades out for videos, the store and games."
				control={<Toggle value={settings.music} onChange={checked => save('music', checked)} />}
			>
				<Row label="Playing" description="Same as the music icon next to the clock." disabled={!settings.music}>
					<Toggle value={!settings.music_paused} disabled={!settings.music} onChange={checked => save('music_paused', !checked)} />
				</Row>
				<Row label="Music in the game overlay" description="Also plays in the overlay over a muted game. Needs game mute." disabled={!settings.music}>
					<Toggle value={settings.music_in_overlay} disabled={!settings.music} onChange={checked => save('music_in_overlay', checked)} />
				</Row>
				<WideRow label="Music file" description={musicDescription(music)}>
					<DialogButton style={{ width: '100%' }} disabled={browsing} onClick={browse}>
						{browsing ? 'Choosing...' : 'Browse...'}
					</DialogButton>
				</WideRow>
				<SliderField
					label={<Label>Music volume</Label>}
					value={settings.music_volume}
					min={0}
					max={100}
					step={5}
					showValue
					valueSuffix="%"
					className={SUB}
					bottomSeparator="none"
					onChange={v => { const volume = Math.round(v / 5) * 5; if (volume !== settings.music_volume) save('music_volume', volume, 300); }}
				/>
			</Feature>
		</>
	);
}
