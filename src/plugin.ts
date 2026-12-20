import { Notice, Platform, Plugin, normalizePath } from "obsidian";
import { DateTime } from "luxon";
import { copyLink, currentInsertTarget, insertEmbed, openFile } from "./actions";
import { findOrphanSessions, readSession, removeSession } from "./recorder/chunk-store";
import { extensionForMimeType } from "./recorder/format";
import { RecordingResult, RecordingSession } from "./recorder/session";
import { DEFAULT_SETTINGS, VoiceMemoSettings, VoiceMemoSettingTab } from "./settings";
import { RecorderOverlay } from "./ui/recorder-overlay";
import { VoiceMemoResultModal } from "./ui/result-modal";
import { formatDuration, saveAudio } from "./utils/paths";

export default class VoiceMemoPlugin extends Plugin {
	settings: VoiceMemoSettings;
	private session: RecordingSession | null = null;
	private overlay: RecorderOverlay | null = null;
	private starting = false;
	private ribbonEl: HTMLElement | null = null;

	get recoveryDir(): string {
		const dir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
		return normalizePath(`${dir}/recovery`);
	}

	get isRecording(): boolean {
		return this.session !== null;
	}

	async onload(): Promise<void> {
		await this.loadSettings();

		// Command IDs are stable; "start-voice-memo" predates the others.
		this.addCommand({
			id: "start-voice-memo",
			name: "Start recording",
			icon: "mic",
			callback: () => void this.startRecording(),
		});
		this.addCommand({
			id: "toggle-voice-memo",
			name: "Start or stop recording",
			icon: "mic",
			callback: () => void this.toggleRecording(),
		});
		this.addCommand({
			id: "stop-voice-memo",
			name: "Stop and save recording",
			icon: "square",
			checkCallback: (checking) => {
				if (!this.session) return false;
				if (!checking) void this.stopRecording();
				return true;
			},
		});
		this.addCommand({
			id: "pause-voice-memo",
			name: "Pause or resume recording",
			icon: "pause",
			checkCallback: (checking) => {
				if (!this.session) return false;
				if (!checking) this.session.togglePause();
				return true;
			},
		});
		this.addCommand({
			id: "discard-voice-memo",
			name: "Discard recording",
			icon: "trash-2",
			checkCallback: (checking) => {
				if (!this.session) return false;
				if (!checking) void this.discardRecording();
				return true;
			},
		});

		this.ribbonEl = this.addRibbonIcon("mic", "Record voice memo", () => void this.toggleRecording());
		this.addSettingTab(new VoiceMemoSettingTab(this.app, this));

		// When iOS locks the screen or backgrounds Obsidian, save what we have right away.
		this.registerDomEvent(document, "visibilitychange", () => {
			this.session?.handleVisibility(document.visibilityState === "visible");
		});
		this.registerDomEvent(window, "pagehide", () => this.session?.handleVisibility(false));
		this.registerDomEvent(window, "blur", () => this.session?.saveProgress());

		this.app.workspace.onLayoutReady(() => void this.recoverOrphans());
	}

	onunload(): void {
		const session = this.session;
		if (session) {
			// Best effort; anything not saved is recovered on next load.
			void session.stop().then((r) => this.saveResult(r, false)).catch((e) => console.error(e));
		}
		this.teardownUi();
	}

	async toggleRecording(): Promise<void> {
		if (this.session) await this.stopRecording();
		else await this.startRecording();
	}

	async startRecording(): Promise<void> {
		if (this.session || this.starting) {
			new Notice("Already recording");
			return;
		}
		// Close the on-screen keyboard so it doesn't cover the recorder.
		(document.activeElement as HTMLElement | null)?.blur();

		this.starting = true;
		try {
			const session = await RecordingSession.start({
				adapter: this.app.vault.adapter,
				recoveryDir: this.recoveryDir,
				format: this.settings.format,
				quality: this.settings.quality,
				keepAwake: this.settings.keepAwake,
			});
			this.session = session;
			this.overlay = new RecorderOverlay(session, {
				onTogglePause: () => session.togglePause(),
				onStop: () => void this.stopRecording(),
				onDiscard: () => void this.discardRecording(),
			});
			session.onChange = () => this.overlay?.update();
			session.onInterrupted = (reason) => {
				new Notice(`${reason}. Saving what was recorded.`, 8000);
				void this.stopRecording();
			};
			this.ribbonEl?.addClass("vm-ribbon-recording");
		} catch (e) {
			console.error("Voice memos: could not start recording", e);
			const name = e instanceof DOMException ? e.name : "";
			if (name === "NotAllowedError" || name === "SecurityError") {
				new Notice(Platform.isIosApp
					? "Microphone access was denied. Allow it in iOS Settings → Obsidian → Microphone."
					: "Microphone access was denied.");
			} else if (name === "NotFoundError") {
				new Notice("No microphone found.");
			} else {
				new Notice(`Couldn't start recording: ${e instanceof Error ? e.message : String(e)}`);
			}
		} finally {
			this.starting = false;
		}
	}

	async stopRecording(): Promise<void> {
		const session = this.session;
		if (!session || session.state === "stopping" || session.state === "stopped") return;
		// Capture the note being edited before anything else gets opened.
		const target = currentInsertTarget(this.app);

		let result: RecordingResult;
		try {
			result = await session.stop();
		} catch (e) {
			console.error("Voice memos: stop failed", e);
			new Notice("Something went wrong while stopping. The recording will be recovered on next launch.", 10000);
			this.finishSession();
			return;
		}
		this.finishSession();

		const file = await this.saveResult(result, true);
		if (!file) return;

		const s = this.settings;
		let inserted = false;
		if (s.autoInsert && target) inserted = insertEmbed(this.app, file, target);
		if (s.autoCopy) await copyLink(this.app, file, target?.sourcePath);
		if (s.showDialog) {
			new VoiceMemoResultModal(this.app, file, result.durationMs, inserted ? null : target).open();
		} else if (!s.autoCopy) {
			new Notice(inserted
				? `Voice memo saved and inserted (${formatDuration(result.durationMs)})`
				: `Voice memo saved (${formatDuration(result.durationMs)})`);
		}
		// Open in a new tab when we just embedded it, so the note stays put.
		if (s.autoOpen) await openFile(this.app, file, inserted).catch((e) => console.error(e));
	}

	/** Save a finished recording to the vault, then remove its recovery copy. */
	private async saveResult(result: RecordingResult, notify: boolean) {
		if (result.data.byteLength === 0) {
			await result.cleanup().catch(() => {});
			if (notify) new Notice("Nothing was recorded.");
			return null;
		}
		try {
			const file = await saveAudio(
				this.app, this.settings.directory, this.settings.name,
				result.startedAt, result.extension, result.data,
			);
			await result.cleanup().catch((e) => console.error(e));
			return file;
		} catch (e) {
			console.error("Voice memos: save failed", e);
			if (notify) new Notice("Couldn't save the voice memo. It will be recovered the next time Obsidian starts.", 10000);
			return null;
		}
	}

	async discardRecording(): Promise<void> {
		const session = this.session;
		if (!session) return;
		this.finishSession();
		await session.cancel().catch((e) => console.error(e));
		new Notice("Recording discarded");
	}

	private finishSession(): void {
		this.session = null;
		this.teardownUi();
	}

	private teardownUi(): void {
		this.overlay?.destroy();
		this.overlay = null;
		this.ribbonEl?.removeClass("vm-ribbon-recording");
	}

	/** Save recordings left behind when Obsidian was closed or killed mid-recording. */
	private async recoverOrphans(): Promise<void> {
		const adapter = this.app.vault.adapter;
		let orphans;
		try {
			orphans = await findOrphanSessions(adapter, this.recoveryDir);
		} catch (e) {
			console.error("Voice memos: recovery scan failed", e);
			return;
		}
		for (const orphan of orphans) {
			if (this.session) break; // Never touch the folder of a live recording.
			try {
				const data = await readSession(adapter, orphan.dir);
				if (data.byteLength === 0) {
					await removeSession(adapter, orphan.dir);
					continue;
				}
				const meta = orphan.meta;
				const startedAt = meta ? DateTime.fromISO(meta.startedAt) : DateTime.now();
				const file = await saveAudio(
					this.app, this.settings.directory, this.settings.name,
					startedAt.isValid ? startedAt : DateTime.now(),
					meta?.extension || extensionForMimeType(meta?.mimeType ?? ""),
					data,
				);
				await removeSession(adapter, orphan.dir);
				new Notice(`Recovered an unsaved voice memo: ${file.path}`, 10000);
			} catch (e) {
				console.error("Voice memos: could not recover", orphan.dir, e);
			}
		}
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) as Partial<VoiceMemoSettings>);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}
}
