import { setIcon, setTooltip } from "obsidian";
import type { RecordingSession } from "../recorder/session";
import { formatDuration } from "../utils/paths";

export interface OverlayHandlers {
	onTogglePause: () => void;
	onStop: () => void;
	onDiscard: () => void;
}

const BAR_WIDTH = 3;
const BAR_GAP = 2;
const SAMPLE_MS = 70;

/** Floating recorder pill: live level meter, timer, pause, stop and discard. */
export class RecorderOverlay {
	readonly el: HTMLElement;
	private timeEl: HTMLElement;
	private labelEl: HTMLElement;
	private canvas: HTMLCanvasElement;
	private pauseBtn: HTMLButtonElement;
	private stopBtn: HTMLButtonElement;
	private discardBtn: HTMLButtonElement;
	private levels: number[] = [];
	private lastSample = 0;
	private frame: number | null = null;
	private discardArmed: number | null = null;
	private message: string | null = null;
	private color = "red";

	constructor(private session: RecordingSession, private handlers: OverlayHandlers) {
		this.el = document.body.createDiv({ cls: "vm-recorder", attr: { role: "region", "aria-label": "Voice memo recorder" } });

		const status = this.el.createDiv({ cls: "vm-status" });
		status.createSpan({ cls: "vm-dot" });
		const text = status.createDiv({ cls: "vm-text" });
		this.timeEl = text.createDiv({ cls: "vm-time", text: "00:00" });
		this.labelEl = text.createDiv({ cls: "vm-label", text: "Recording" });
		status.addEventListener("click", () => this.el.toggleClass("is-compact", !this.el.hasClass("is-compact")));

		this.canvas = this.el.createEl("canvas", { cls: "vm-meter" });

		const actions = this.el.createDiv({ cls: "vm-actions" });
		this.discardBtn = actions.createEl("button", { cls: "vm-btn vm-discard clickable-icon" });
		setIcon(this.discardBtn, "trash-2");
		setTooltip(this.discardBtn, "Discard");
		this.discardBtn.addEventListener("click", () => this.onDiscardClick());

		this.pauseBtn = actions.createEl("button", { cls: "vm-btn vm-pause" });
		this.pauseBtn.addEventListener("click", () => this.handlers.onTogglePause());

		this.stopBtn = actions.createEl("button", { cls: "vm-btn vm-stop", attr: { "aria-label": "Stop and save" } });
		this.stopBtn.createSpan({ cls: "vm-stop-square" });
		this.stopBtn.addEventListener("click", () => this.handlers.onStop());

		this.color = getComputedStyle(this.el).getPropertyValue("--vm-accent").trim() || "red";
		this.update();
		this.loop();
	}

	/** Reflect the session state in the UI. */
	update(): void {
		const { state, micMuted } = this.session;
		this.el.dataset.state = state === "recording" && micMuted ? "muted" : state;

		const paused = state === "paused";
		this.pauseBtn.empty();
		setIcon(this.pauseBtn, paused ? "play" : "pause");
		this.pauseBtn.setAttr("aria-label", paused ? "Resume" : "Pause");

		const busy = state === "stopping" || state === "stopped";
		this.pauseBtn.disabled = busy;
		this.stopBtn.disabled = busy;
		this.discardBtn.disabled = busy;

		this.labelEl.setText(this.label());
		this.timeEl.setText(formatDuration(this.session.elapsedMs()));
	}

	private label(): string {
		if (this.message) return this.message;
		if (this.discardArmed !== null) return "Tap again to discard";
		switch (this.session.state) {
			case "paused": return "Paused";
			case "stopping":
			case "stopped": return "Saving…";
			default: return this.session.micMuted ? "Mic interrupted" : "Recording";
		}
	}

	showMessage(message: string | null): void {
		this.message = message;
		this.update();
	}

	private onDiscardClick(): void {
		if (this.discardArmed !== null) {
			window.clearTimeout(this.discardArmed);
			this.discardArmed = null;
			this.handlers.onDiscard();
			return;
		}
		this.discardArmed = window.setTimeout(() => {
			this.discardArmed = null;
			this.el.removeClass("is-confirming");
			this.update();
		}, 3000);
		this.el.addClass("is-confirming");
		this.update();
	}

	private loop = (): void => {
		this.frame = window.requestAnimationFrame(this.loop);
		const now = performance.now();
		if (now - this.lastSample < SAMPLE_MS) return;
		this.lastSample = now;

		this.timeEl.setText(formatDuration(this.session.elapsedMs()));
		if (this.session.state === "recording") {
			this.levels.push(this.session.level());
			if (this.levels.length > 200) this.levels.shift();
		}
		this.draw();
	};

	private draw(): void {
		const canvas = this.canvas;
		const dpr = window.devicePixelRatio || 1;
		const w = canvas.clientWidth;
		const h = canvas.clientHeight;
		if (!w || !h) return;
		if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
			canvas.width = Math.round(w * dpr);
			canvas.height = Math.round(h * dpr);
		}
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, w, h);
		ctx.fillStyle = this.color;
		ctx.globalAlpha = this.session.state === "recording" && !this.session.micMuted ? 1 : 0.35;

		const step = BAR_WIDTH + BAR_GAP;
		const count = Math.floor(w / step);
		const start = this.levels.length - count;
		for (let i = 0; i < count; i++) {
			const level = this.levels[start + i] ?? 0;
			const barH = Math.max(2, level * h);
			const x = w - (count - i) * step;
			const y = (h - barH) / 2;
			roundRect(ctx, x, y, BAR_WIDTH, barH, BAR_WIDTH / 2);
		}
	}

	destroy(): void {
		if (this.frame !== null) window.cancelAnimationFrame(this.frame);
		this.frame = null;
		if (this.discardArmed !== null) window.clearTimeout(this.discardArmed);
		this.el.addClass("is-leaving");
		const el = this.el;
		window.setTimeout(() => el.remove(), 180);
	}
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
	ctx.beginPath();
	ctx.moveTo(x + r, y);
	ctx.arcTo(x + w, y, x + w, y + h, r);
	ctx.arcTo(x + w, y + h, x, y + h, r);
	ctx.arcTo(x, y + h, x, y, r);
	ctx.arcTo(x, y, x + w, y, r);
	ctx.closePath();
	ctx.fill();
}
