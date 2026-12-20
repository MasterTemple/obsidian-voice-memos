/**
 * Keeps the screen on while recording.
 *
 * The browser drops a wake lock whenever the page is hidden, so it has to be
 * requested again each time Obsidian comes back to the foreground.
 */
export class ScreenWakeLock {
	private sentinel: WakeLockSentinel | null = null;
	private wanted = false;

	get supported(): boolean {
		return typeof navigator !== "undefined" && "wakeLock" in navigator;
	}

	async acquire(): Promise<void> {
		this.wanted = true;
		await this.request();
	}

	/** Call when the page becomes visible again. */
	async reacquire(): Promise<void> {
		if (this.wanted && !this.sentinel) await this.request();
	}

	async release(): Promise<void> {
		this.wanted = false;
		const s = this.sentinel;
		this.sentinel = null;
		try {
			await s?.release();
		} catch {
			// Already released.
		}
	}

	private async request(): Promise<void> {
		if (!this.supported || document.visibilityState !== "visible") return;
		try {
			const sentinel = await navigator.wakeLock.request("screen");
			sentinel.addEventListener("release", () => {
				if (this.sentinel === sentinel) this.sentinel = null;
			});
			this.sentinel = sentinel;
		} catch (e) {
			console.warn("Voice memos: screen wake lock unavailable", e);
		}
	}
}
