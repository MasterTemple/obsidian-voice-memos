import { App, ButtonComponent, Modal, Notice, TFile } from "obsidian";
import { copyLink, insertEmbed, InsertTarget, openFile } from "../actions";
import { formatDuration } from "../utils/paths";

/** Shown after saving: play back, insert, copy, open or delete the recording. */
export class VoiceMemoResultModal extends Modal {
	constructor(
		app: App,
		private file: TFile,
		private durationMs: number,
		private target: InsertTarget | null,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl, modalEl } = this;
		modalEl.addClass("vm-result-modal");
		this.titleEl.setText("Voice memo saved");

		const info = contentEl.createDiv({ cls: "vm-result-info" });
		info.createDiv({ cls: "vm-result-name", text: this.file.basename });
		info.createDiv({
			cls: "vm-result-meta",
			text: `${formatDuration(this.durationMs)} · ${formatSize(this.file.stat.size)} · ${this.file.parent?.path ?? ""}`,
		});

		contentEl.createEl("audio", {
			cls: "vm-result-audio",
			attr: { controls: "", preload: "metadata", src: this.app.vault.getResourcePath(this.file) },
		});

		const buttons = contentEl.createDiv({ cls: "vm-result-buttons" });

		if (this.target) {
			const target = this.target;
			new ButtonComponent(buttons)
				.setButtonText("Insert into note")
				.setIcon("file-input")
				.setCta()
				.onClick(() => {
					if (insertEmbed(this.app, this.file, target)) new Notice("Inserted into note");
					this.close();
				});
		}

		new ButtonComponent(buttons)
			.setButtonText("Copy link")
			.setIcon("link")
			.onClick(async () => {
				await copyLink(this.app, this.file, this.target?.sourcePath);
				this.close();
			});

		new ButtonComponent(buttons)
			.setButtonText("Open")
			.setIcon("external-link")
			.onClick(async () => {
				this.close();
				await openFile(this.app, this.file);
			});

		const del = new ButtonComponent(buttons)
			.setButtonText("Delete")
			.setIcon("trash-2")
			.setWarning();
		let armed = false;
		del.onClick(async () => {
			if (!armed) {
				armed = true;
				del.setButtonText("Tap again to delete");
				return;
			}
			await this.app.fileManager.trashFile(this.file);
			new Notice("Voice memo deleted");
			this.close();
		});
	}

	onClose(): void {
		this.contentEl.findAll("audio").forEach((a) => (a as HTMLAudioElement).pause());
		this.contentEl.empty();
	}
}

function formatSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
