import {
    FileSystemAdapter,
    Plugin
} from "obsidian";

import {
    TerminalView,
    VIEW_TYPE_TERMINAL
} from "./TerminalView";

export default class EmbeddedTerminalPlugin
    extends Plugin {

    async onload(): Promise<void> {
        const adapter = this.app.vault.adapter;

        if (!(adapter instanceof FileSystemAdapter)) {
            throw new Error(
                "Embedded Terminal only supports desktop vaults."
            );
        }

        if (!this.manifest.dir) {
            throw new Error(
                "Cannot determine plugin directory."
            );
        }

        const pluginDirectory =
            adapter.getFullPath(this.manifest.dir);

        this.registerView(
            VIEW_TYPE_TERMINAL,
            leaf => new TerminalView(
                leaf,
                pluginDirectory
            )
        );

        this.addCommand({
            id: "open-terminal",
            name: "Open Terminal",
            callback: async () => {
                const leaf =
                    this.app.workspace.getLeaf(true);

                await leaf.setViewState({
                    type: VIEW_TYPE_TERMINAL,
                    active: true
                });
            }
        });
    }
}