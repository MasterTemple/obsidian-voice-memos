import { DataAdapter } from "obsidian";
import { DateTime } from "luxon";
import { ChunkStore } from "./chunk-store";
import { AudioFormatPreference, AudioQuality, BITRATES, extensionForMimeType, pickAudioFormat } from "./format";
import { ScreenWakeLock } from "./wake-lock";

export type SessionState = "recording" | "paused" | "stopping" | "stopped";

export interface SessionOptions {
	adapter: DataAdapter;
	recoveryDir: string;
	format: AudioFormatPreference;
	quality: AudioQuality;
	keepAwake: boolean;
}

export interface RecordingResult {
	data: ArrayBuffer;
	extension: string;
	mimeType: string;
	startedAt: DateTime;
	durationMs: number;
	/** Delete the crash-recovery copy once the audio is safely in the vault. */
	cleanup: () => Promise<void>;
}

/** How often MediaRecorder hands us data, which is then written to disk. */
const TIMESLICE_MS = 2000;

export class RecordingSession {
	state: SessionState = "recording";
	/** The OS took the microphone away (phone call, Siri, app in background...). */
	micMuted = false;
	readonly startedAt: DateTime;

	/** Called whenever state, mute status or anything shown in the UI changes. */
	onChange: () => void = () => {};
	/** Called when recording can't continue; the owner should call stop(). */
	onInterrupted: (reason: string) => void = () => {};

	private activeMs = 0;
	private runningSince: number | null = null;
	private stopPromise: Promise<RecordingResult> | null = null;
	private wakeLock = new ScreenWakeLock();
	private audioCtx: AudioContext | null = null;
	private analyser: AnalyserNode | null = null;
	private levelBuffer: Uint8Array<ArrayBuffer> | null = null;
	private interrupted = false;

	private constructor(
		private stream: MediaStream,
		private recorder: MediaRecorder,
		private store: ChunkStore,
		private keepAwake: boolean,
	) {
		this.startedAt = DateTime.fromISO(store.meta.startedAt);
	}

	static async start(opts: SessionOptions): Promise<RecordingSession> {
		if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
			throw new Error("Audio recording isn't supported on this device");
		}

		// Keep the browser's default voice processing. On iOS, turning off
		// echoCancellation bypasses the system's voice-processing unit, and
		// with it the automatic gain, which makes recordings very quiet.
		const stream = await navigator.mediaDevices.getUserMedia({
			audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
		}).catch(() => navigator.mediaDevices.getUserMedia({ audio: true }));

		try {
			const format = pickAudioFormat(opts.format);
			let recorder: MediaRecorder;
			try {
				recorder = new MediaRecorder(stream, {
					...(format.mimeType ? { mimeType: format.mimeType } : {}),
					audioBitsPerSecond: BITRATES[opts.quality],
				});
			} catch {
				recorder = new MediaRecorder(stream);
			}

			const mimeType = recorder.mimeType || format.mimeType;
			const store = new ChunkStore(opts.adapter, opts.recoveryDir, {
				id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
				mimeType,
				extension: format.extension || extensionForMimeType(mimeType),
				startedAt: DateTime.now().toISO() ?? new Date().toISOString(),
				durationMs: 0,
			});
			await store.init();

			const session = new RecordingSession(stream, recorder, store, opts.keepAwake);
			session.begin();
			return session;
		} catch (e) {
			stream.getTracks().forEach((t) => t.stop());
			throw e;
		}
	}

	private begin(): void {
		const { recorder, store } = this;

		recorder.addEventListener("dataavailable", (e: BlobEvent) => {
			if (!e.data || e.data.size === 0) return;
			// Some engines only report the real type once data exists.
			if (e.data.type && e.data.type !== store.meta.mimeType) {
				store.meta.mimeType = e.data.type;
				store.meta.extension = extensionForMimeType(e.data.type);
			}
			store.meta.durationMs = this.elapsedMs();
			store.push(e.data);
			void store.flush();
		});

		recorder.addEventListener("error", (e) => {
			console.error("Voice memos: recorder error", e);
			this.interrupt("The recorder stopped unexpectedly");
		});

		recorder.addEventListener("stop", () => {
			if (this.state !== "stopping") this.interrupt("Recording was stopped by the system");
		});

		for (const track of this.stream.getAudioTracks()) {
			track.addEventListener("ended", () => {
				if (this.state !== "stopping") this.interrupt("The microphone was disconnected");
			});
			track.addEventListener("mute", () => this.setMicMuted(true));
			track.addEventListener("unmute", () => this.setMicMuted(false));
			if (track.muted) this.micMuted = true;
		}

		recorder.start(TIMESLICE_MS);
		this.runningSince = this.micMuted ? null : Date.now();
		this.setupAnalyser();
		if (this.keepAwake) void this.wakeLock.acquire();
	}

	private setupAnalyser(): void {
		try {
			const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
			if (!Ctx) return;
			const ctx = new Ctx();
			const analyser = ctx.createAnalyser();
			analyser.fftSize = 512;
			analyser.smoothingTimeConstant = 0.3;
			ctx.createMediaStreamSource(this.stream).connect(analyser);
			this.audioCtx = ctx;
			this.analyser = analyser;
			this.levelBuffer = new Uint8Array(new ArrayBuffer(analyser.fftSize));
			if (ctx.state === "suspended") void ctx.resume().catch(() => {});
		} catch (e) {
			// The level meter is cosmetic; recording works without it.
			console.warn("Voice memos: level meter unavailable", e);
		}
	}

	/** Current input level, roughly 0..1. */
	level(): number {
		if (!this.analyser || !this.levelBuffer || this.state !== "recording" || this.micMuted) return 0;
		this.analyser.getByteTimeDomainData(this.levelBuffer);
		let sum = 0;
		for (const v of this.levelBuffer) {
			const x = (v - 128) / 128;
			sum += x * x;
		}
		const rms = Math.sqrt(sum / this.levelBuffer.length);
		// Perceptual-ish curve so quiet speech still shows movement.
		return Math.min(1, Math.pow(rms * 4, 0.7));
	}

	elapsedMs(): number {
		return this.activeMs + (this.runningSince !== null ? Date.now() - this.runningSince : 0);
	}

	private markRunning(): void {
		if (this.runningSince === null && this.state === "recording" && !this.micMuted) {
			this.runningSince = Date.now();
		}
	}

	private markStopped(): void {
		if (this.runningSince !== null) {
			this.activeMs += Date.now() - this.runningSince;
			this.runningSince = null;
		}
	}

	private setMicMuted(muted: boolean): void {
		if (this.micMuted === muted) return;
		this.micMuted = muted;
		if (muted) this.markStopped();
		else this.markRunning();
		this.onChange();
	}

	pause(): void {
		if (this.state !== "recording" || this.recorder.state !== "recording") return;
		this.recorder.pause();
		this.markStopped();
		this.state = "paused";
		// Make sure everything so far is on disk.
		this.saveProgress();
		this.onChange();
	}

	resume(): void {
		if (this.state !== "paused" || this.recorder.state !== "paused") return;
		this.recorder.resume();
		this.state = "recording";
		this.markRunning();
		this.onChange();
	}

	togglePause(): void {
		if (this.state === "recording") this.pause();
		else if (this.state === "paused") this.resume();
	}

	/** Push buffered audio to disk now (e.g. before the app is suspended). */
	saveProgress(): void {
		try {
			if (this.recorder.state === "recording") this.recorder.requestData();
		} catch {
			// Not supported in this state.
		}
		this.store.meta.durationMs = this.elapsedMs();
		void this.store.flush();
	}

	/** Call on visibilitychange. */
	handleVisibility(visible: boolean): void {
		if (this.state === "stopping" || this.state === "stopped") return;
		if (!visible) {
			this.saveProgress();
			return;
		}
		if (this.keepAwake) void this.wakeLock.reacquire();
		if (this.audioCtx && this.audioCtx.state !== "running" && this.audioCtx.state !== "closed") {
			void this.audioCtx.resume().catch(() => {});
		}
		const track = this.stream.getAudioTracks()[0];
		if (this.recorder.state === "inactive" || !track || track.readyState === "ended") {
			this.interrupt("Recording was interrupted while Obsidian was in the background");
			return;
		}
		this.setMicMuted(track.muted);
		this.onChange();
	}

	private interrupt(reason: string): void {
		if (this.interrupted || this.state === "stopping" || this.state === "stopped") return;
		this.interrupted = true;
		this.onInterrupted(reason);
	}

	/** Stop recording and return the audio. Safe to call more than once. */
	stop(): Promise<RecordingResult> {
		if (!this.stopPromise) this.stopPromise = this.doStop();
		return this.stopPromise;
	}

	private async doStop(): Promise<RecordingResult> {
		this.markStopped();
		this.state = "stopping";
		this.onChange();

		await this.stopRecorder();
		this.releaseDevices();

		this.store.meta.durationMs = this.activeMs;
		const data = await this.store.finish();
		this.state = "stopped";
		this.onChange();

		const { meta } = this.store;
		return {
			data,
			extension: meta.extension || extensionForMimeType(meta.mimeType),
			mimeType: meta.mimeType,
			startedAt: this.startedAt,
			durationMs: this.activeMs,
			cleanup: () => this.store.discard(),
		};
	}

	/** Stop and throw the audio away. */
	async cancel(): Promise<void> {
		this.markStopped();
		this.state = "stopping";
		await this.stopRecorder();
		this.releaseDevices();
		this.state = "stopped";
		await this.store.discard();
		this.onChange();
	}

	private stopRecorder(): Promise<void> {
		return new Promise<void>((resolve) => {
			if (this.recorder.state === "inactive") {
				resolve();
				return;
			}
			// Some WebKit versions never fire "stop" after an interruption.
			const timeout = window.setTimeout(resolve, 4000);
			this.recorder.addEventListener("stop", () => {
				window.clearTimeout(timeout);
				resolve();
			}, { once: true });
			try {
				this.recorder.stop();
			} catch {
				window.clearTimeout(timeout);
				resolve();
			}
		});
	}

	private releaseDevices(): void {
		this.stream.getTracks().forEach((t) => t.stop());
		void this.wakeLock.release();
		if (this.audioCtx && this.audioCtx.state !== "closed") void this.audioCtx.close().catch(() => {});
		this.audioCtx = null;
		this.analyser = null;
	}
}
