import { App, PluginSettingTab, Setting } from "obsidian";
import { DateTime } from "luxon";
import type VoiceMemoPlugin from "./plugin";
import type { AudioFormatPreference, AudioQuality } from "./recorder/format";
import { formatFolder, formatName } from "./utils/paths";

export interface VoiceMemoSettings {
	/** Folder for voice memos, as a Luxon format (literal text in 'quotes'). */
	directory: string;
	/** File name, as a Luxon format. https://moment.github.io/luxon/#/formatting */
	name: string;
	format: AudioFormatPreference;
	quality: AudioQuality;
	keepAwake: boolean;
	autoOpen: boolean;
	autoCopy: boolean;
	autoInsert: boolean;
	showDialog: boolean;
}

export const DEFAULT_SETTINGS: VoiceMemoSettings = {
	directory: "'Voice Memos'",
	name: "yyyy-MM-dd HH.mm.ss",
	format: "auto",
	quality: "standard",
	keepAwake: true,
	autoOpen: true,
	autoCopy: false,
	autoInsert: false,
	showDialog: false,
};

export class VoiceMemoSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: VoiceMemoPlugin) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		const s = this.plugin.settings;
		containerEl.empty();

		const save = async () => this.plugin.saveSettings();

		// ── Saving ─────────────────────────────────────────────
		new Setting(containerEl).setName("Saving").setHeading();

		const preview = (frag: DocumentFragment, value: string) => {
			frag.appendText("Preview: ");
			frag.createEl("code", { text: value || "(vault root)" });
		};

		const formatHelp = (frag: DocumentFragment) => {
			frag.appendText("Uses ");
			frag.createEl("a", {
				text: "Luxon date tokens",
				href: "https://moment.github.io/luxon/#/formatting?id=table-of-tokens",
			});
			frag.appendText(". Put literal text in 'single quotes'.");
			frag.createEl("br");
		};

		const folderDesc = () => {
			const frag = document.createDocumentFragment();
			formatHelp(frag);
			preview(frag, formatFolder(s.directory, DateTime.now()));
			return frag;
		};
		const folderSetting = new Setting(containerEl)
			.setName("Folder")
			.setDesc(folderDesc())
			.addText((text) => text
				.setPlaceholder(DEFAULT_SETTINGS.directory)
				.setValue(s.directory)
				.onChange(async (value) => {
					s.directory = value.trim();
					folderSetting.setDesc(folderDesc());
					await save();
				}));

		const nameDesc = () => {
			const frag = document.createDocumentFragment();
			formatHelp(frag);
			preview(frag, formatName(s.name, DateTime.now()));
			return frag;
		};
		const nameSetting = new Setting(containerEl)
			.setName("File name")
			.setDesc(nameDesc())
			.addText((text) => text
				.setPlaceholder(DEFAULT_SETTINGS.name)
				.setValue(s.name)
				.onChange(async (value) => {
					s.name = value.trim();
					nameSetting.setDesc(nameDesc());
					await save();
				}));

		// ── Recording ──────────────────────────────────────────
		new Setting(containerEl).setName("Recording").setHeading();

		new Setting(containerEl)
			.setName("Audio format")
			.setDesc("Automatic uses M4A on iPhone, iPad and Mac, and WebM elsewhere. Falls back if the format isn't supported.")
			.addDropdown((d) => d
				.addOptions({ auto: "Automatic", m4a: "M4A (AAC)", webm: "WebM (Opus)" })
				.setValue(s.format)
				.onChange(async (value) => {
					s.format = value as AudioFormatPreference;
					await save();
				}));

		new Setting(containerEl)
			.setName("Quality")
			.setDesc("Higher quality makes bigger files. Standard is plenty for speech.")
			.addDropdown((d) => d
				.addOptions({
					low: "Low (32 kbps, ~14 MB/hour)",
					standard: "Standard (64 kbps, ~28 MB/hour)",
					high: "High (128 kbps, ~56 MB/hour)",
				})
				.setValue(s.quality)
				.onChange(async (value) => {
					s.quality = value as AudioQuality;
					await save();
				}));

		new Setting(containerEl)
			.setName("Keep screen awake")
			.setDesc("Stop the screen from locking while recording. On iPhone, a locked screen can pause or end the recording.")
			.addToggle((t) => t.setValue(s.keepAwake).onChange(async (value) => {
				s.keepAwake = value;
				await save();
			}));

		// ── After recording ────────────────────────────────────
		new Setting(containerEl).setName("After recording").setHeading();

		new Setting(containerEl)
			.setName("Insert into current note")
			.setDesc("Embed the recording at the cursor in the note you were editing.")
			.addToggle((t) => t.setValue(s.autoInsert).onChange(async (value) => {
				s.autoInsert = value;
				await save();
			}));

		new Setting(containerEl)
			.setName("Copy link")
			.setDesc("Copy a link to the recording to the clipboard.")
			.addToggle((t) => t.setValue(s.autoCopy).onChange(async (value) => {
				s.autoCopy = value;
				await save();
			}));

		new Setting(containerEl)
			.setName("Open recording")
			.setDesc("Open the saved audio file.")
			.addToggle((t) => t.setValue(s.autoOpen).onChange(async (value) => {
				s.autoOpen = value;
				await save();
			}));

		new Setting(containerEl)
			.setName("Show summary")
			.setDesc("Show a dialog to play back, insert, copy, open or delete the recording.")
			.addToggle((t) => t.setValue(s.showDialog).onChange(async (value) => {
				s.showDialog = value;
				await save();
			}));
	}
}
