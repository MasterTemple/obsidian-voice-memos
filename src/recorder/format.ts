import { Platform } from "obsidian";

export type AudioFormatPreference = "auto" | "m4a" | "webm";
export type AudioQuality = "low" | "standard" | "high";

export interface AudioFormat {
	/** MIME type passed to MediaRecorder ("" lets the browser decide). */
	mimeType: string;
	/** File extension used for the saved file. */
	extension: string;
}

const M4A: AudioFormat[] = [
	{ mimeType: "audio/mp4;codecs=mp4a.40.2", extension: "m4a" },
	{ mimeType: "audio/mp4", extension: "m4a" },
];

const WEBM: AudioFormat[] = [
	{ mimeType: "audio/webm;codecs=opus", extension: "webm" },
	{ mimeType: "audio/webm", extension: "webm" },
	{ mimeType: "audio/ogg;codecs=opus", extension: "ogg" },
];

export const BITRATES: Record<AudioQuality, number> = {
	low: 32_000,
	standard: 64_000,
	high: 128_000,
};

function isSupported(mimeType: string): boolean {
	try {
		return typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(mimeType);
	} catch {
		return false;
	}
}

/**
 * Pick a container/codec the current device can actually record.
 * iOS gets M4A (AAC) first: it's what WebKit records natively and it plays
 * everywhere. Other platforms prefer WebM/Opus.
 */
export function pickAudioFormat(preference: AudioFormatPreference): AudioFormat {
	const apple = Platform.isIosApp || Platform.isMacOS;
	let order: AudioFormat[];
	if (preference === "m4a") order = [...M4A, ...WEBM];
	else if (preference === "webm") order = [...WEBM, ...M4A];
	else order = apple ? [...M4A, ...WEBM] : [...WEBM, ...M4A];

	const found = order.find((f) => isSupported(f.mimeType));
	if (found) return found;

	// Let the browser choose; we fix the extension once we know the real type.
	return { mimeType: "", extension: "" };
}

export function extensionForMimeType(mimeType: string): string {
	const type = mimeType.toLowerCase();
	if (type.includes("mp4") || type.includes("aac") || type.includes("m4a")) return "m4a";
	if (type.includes("ogg")) return "ogg";
	if (type.includes("wav")) return "wav";
	if (type.includes("mpeg")) return "mp3";
	return "webm";
}
