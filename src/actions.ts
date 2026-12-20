import { App, Editor, MarkdownView, Notice, TFile } from "obsidian";

/** The editor the user was working in, captured before anything else opens. */
export interface InsertTarget {
	editor: Editor;
	sourcePath: string;
}

export function currentInsertTarget(app: App): InsertTarget | null {
	const view = app.workspace.getActiveViewOfType(MarkdownView);
	if (!view?.file || view.getMode() !== "source") return null;
	return { editor: view.editor, sourcePath: view.file.path };
}

export function linkTo(app: App, file: TFile, sourcePath = ""): string {
	return app.fileManager.generateMarkdownLink(file, sourcePath);
}

export function insertEmbed(app: App, file: TFile, target: InsertTarget): boolean {
	try {
		const link = linkTo(app, file, target.sourcePath);
		const embed = link.startsWith("!") ? link : `!${link}`;
		const { editor } = target;
		const cursor = editor.getCursor();
		const line = editor.getLine(cursor.line);
		// Put the embed on its own line.
		const before = cursor.ch > 0 && line.slice(0, cursor.ch).trim() ? "\n" : "";
		const after = line.slice(cursor.ch).trim() ? "\n" : "";
		editor.replaceSelection(`${before}${embed}${after}`);
		return true;
	} catch (e) {
		console.error("Voice memos: could not insert embed", e);
		return false;
	}
}

export async function copyLink(app: App, file: TFile, sourcePath = ""): Promise<void> {
	try {
		await navigator.clipboard.writeText(linkTo(app, file, sourcePath));
		new Notice("Link copied");
	} catch (e) {
		console.error(e);
		new Notice("Couldn't copy the link");
	}
}

export async function openFile(app: App, file: TFile, newTab = false): Promise<void> {
	await app.workspace.getLeaf(newTab).openFile(file);
}
