import { App, normalizePath, TFile } from "obsidian";
import { DateTime } from "luxon";

/**
 * Format a folder template with Luxon, one path segment at a time so that
 * "/" never has to be escaped. Literal text goes in single quotes.
 */
export function formatFolder(template: string, when: DateTime): string {
	const folder = template
		.split("/")
		.map((segment) => (segment.trim() ? safeFormat(when, segment) : ""))
		.filter((segment) => segment.length > 0)
		.join("/");
	return folder ? normalizePath(folder) : "";
}

export function formatName(template: string, when: DateTime): string {
	const name = safeFormat(when, template.trim() || "yyyy-MM-dd HH.mm.ss");
	// Characters that are invalid in file names on at least one platform.
	return name.replace(/[\\/:*?"<>|#^[\]]/g, "-").trim() || "Voice memo";
}

function safeFormat(when: DateTime, format: string): string {
	try {
		return when.toFormat(format);
	} catch {
		return format;
	}
}

export async function ensureFolder(app: App, folder: string): Promise<void> {
	if (!folder) return;
	let current = "";
	for (const part of folder.split("/")) {
		current = current ? `${current}/${part}` : part;
		if (!app.vault.getAbstractFileByPath(current)) {
			try {
				await app.vault.createFolder(current);
			} catch {
				// Created concurrently or exists on disk but isn't indexed yet.
			}
		}
	}
}

/** "Folder/name.ext", or "Folder/name 2.ext" etc. if that already exists. */
export async function availablePath(app: App, folder: string, name: string, ext: string): Promise<string> {
	const prefix = folder ? `${folder}/` : "";
	let candidate = normalizePath(`${prefix}${name}.${ext}`);
	for (let i = 2; await pathTaken(app, candidate); i++) {
		candidate = normalizePath(`${prefix}${name} ${i}.${ext}`);
	}
	return candidate;
}

async function pathTaken(app: App, path: string): Promise<boolean> {
	return !!app.vault.getAbstractFileByPath(path) || (await app.vault.adapter.exists(path));
}

export async function saveAudio(
	app: App,
	folderTemplate: string,
	nameTemplate: string,
	when: DateTime,
	extension: string,
	data: ArrayBuffer,
): Promise<TFile> {
	const folder = formatFolder(folderTemplate, when);
	await ensureFolder(app, folder);
	const path = await availablePath(app, folder, formatName(nameTemplate, when), extension);
	return app.vault.createBinary(path, data);
}

export function formatDuration(ms: number): string {
	const total = Math.max(0, Math.floor(ms / 1000));
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	const mm = String(m).padStart(2, "0");
	const ss = String(s).padStart(2, "0");
	return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
