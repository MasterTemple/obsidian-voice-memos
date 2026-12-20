import { DataAdapter, normalizePath } from "obsidian";

/** Saved alongside the audio so an interrupted session can be rebuilt later. */
export interface SessionMeta {
	id: string;
	mimeType: string;
	extension: string;
	/** ISO timestamp of when recording started. */
	startedAt: string;
	/** Recorded (active) duration in ms, updated as the session runs. */
	durationMs: number;
}

/** Roll over to a new segment file once the current one reaches this size. */
const SEGMENT_BYTES = 256 * 1024;
const META_FILE = "meta.json";

function segmentName(index: number): string {
	return `${String(index).padStart(5, "0")}.part`;
}

/**
 * Crash-safe storage for an in-progress recording.
 *
 * Audio chunks are written to disk every couple of seconds in small segment
 * files inside the plugin folder. If iOS suspends or kills Obsidian while the
 * screen is off, everything up to the last flush survives and is recovered
 * the next time the plugin loads.
 */
export class ChunkStore {
	readonly dir: string;
	private segmentIndex = 0;
	private segmentBlobs: Blob[] = [];
	private segmentSize = 0;
	private pending: Blob[] = [];
	/** In-memory copy, used if writing to disk fails. */
	private all: Blob[] = [];
	private queue: Promise<void> = Promise.resolve();
	private failed = false;

	constructor(private adapter: DataAdapter, root: string, public meta: SessionMeta) {
		this.dir = normalizePath(`${root}/${meta.id}`);
	}

	async init(): Promise<void> {
		await ensureDir(this.adapter, this.dir);
		await this.writeMeta();
	}

	push(blob: Blob): void {
		if (blob.size === 0) return;
		this.pending.push(blob);
		this.all.push(blob);
	}

	/** Write any pending chunks to disk. Calls are serialized. */
	flush(): Promise<void> {
		this.queue = this.queue.then(() => this.doFlush()).catch((e) => {
			// Keep going: audio is still held in memory for the final save.
			if (!this.failed) console.error("Voice memos: could not write recovery data", e);
			this.failed = true;
		});
		return this.queue;
	}

	private async doFlush(): Promise<void> {
		if (this.pending.length === 0) return;
		const batch = this.pending;
		this.pending = [];
		for (const b of batch) {
			this.segmentBlobs.push(b);
			this.segmentSize += b.size;
		}
		const data = await new Blob(this.segmentBlobs).arrayBuffer();
		await this.adapter.writeBinary(`${this.dir}/${segmentName(this.segmentIndex)}`, data);
		await this.writeMeta();
		if (this.segmentSize >= SEGMENT_BYTES) {
			this.segmentIndex++;
			this.segmentBlobs = [];
			this.segmentSize = 0;
		}
	}

	private async writeMeta(): Promise<void> {
		await this.adapter.write(`${this.dir}/${META_FILE}`, JSON.stringify(this.meta));
	}

	/** Flush and return the complete recording. */
	async finish(): Promise<ArrayBuffer> {
		await this.flush();
		if (!this.failed) {
			try {
				return await readSession(this.adapter, this.dir);
			} catch (e) {
				console.error("Voice memos: could not read recovery data", e);
			}
		}
		return new Blob(this.all).arrayBuffer();
	}

	async discard(): Promise<void> {
		await this.queue;
		await removeDir(this.adapter, this.dir);
	}
}

async function ensureDir(adapter: DataAdapter, dir: string): Promise<void> {
	const parts = dir.split("/");
	let current = "";
	for (const part of parts) {
		current = current ? `${current}/${part}` : part;
		if (!(await adapter.exists(current))) await adapter.mkdir(current);
	}
}

async function removeDir(adapter: DataAdapter, dir: string): Promise<void> {
	if (await adapter.exists(dir)) await adapter.rmdir(dir, true);
}

/** Concatenate all segment files of a session in order. */
export async function readSession(adapter: DataAdapter, dir: string): Promise<ArrayBuffer> {
	const listing = await adapter.list(dir);
	const segments = listing.files.filter((f) => f.endsWith(".part")).sort();
	const parts: ArrayBuffer[] = [];
	for (const seg of segments) parts.push(await adapter.readBinary(seg));
	return new Blob(parts).arrayBuffer();
}

export interface OrphanSession {
	dir: string;
	meta: SessionMeta | null;
}

/** Find sessions left behind by a crash or a force-quit. */
export async function findOrphanSessions(adapter: DataAdapter, root: string): Promise<OrphanSession[]> {
	if (!(await adapter.exists(root))) return [];
	const listing = await adapter.list(root);
	const result: OrphanSession[] = [];
	for (const dir of listing.folders) {
		let meta: SessionMeta | null = null;
		try {
			meta = JSON.parse(await adapter.read(`${dir}/${META_FILE}`)) as SessionMeta;
		} catch {
			meta = null;
		}
		result.push({ dir, meta });
	}
	return result;
}

export async function removeSession(adapter: DataAdapter, dir: string): Promise<void> {
	await removeDir(adapter, dir);
}
