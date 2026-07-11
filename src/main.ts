// main.ts
import {
    FileSystemAdapter,
    Plugin,
    WorkspaceLeaf
} from "obsidian";

import {
    TerminalView,
    VIEW_TYPE_TERMINAL
} from "./TerminalView";

export default class EmbeddedTerminalPlugin extends Plugin {

    /**
     * 插件安装目录的绝对路径。
     */
    private pluginDirectory = "";

    /**
     * 最近使用的主编辑区非终端 Leaf。
     *
     * Ctrl + ` 隐藏终端以后，
     * 焦点会回到该 Leaf。
     */
    private lastNonTerminalLeaf: WorkspaceLeaf | null = null;

    /**
     * 防止一次快捷键事件被 Obsidian 和 xterm.js
     * 同时捕获后发生重复切换。
     */
    private toggleInProgress = false;


    async onload(): Promise<void> {

        const adapter =
            this.app.vault.adapter;

        if (
            !(adapter instanceof FileSystemAdapter)
        ) {
            throw new Error(
                "Embedded Terminal only supports desktop file-system vaults."
            );
        }

        if (!this.manifest.dir) {
            throw new Error(
                "Unable to determine the plugin directory."
            );
        }

        /*
         * 取得插件目录的绝对路径。
         */
        this.pluginDirectory = adapter.getFullPath(
            this.manifest.dir
        );

        /*
         * 注册终端 View。
         */
        this.registerView(
            VIEW_TYPE_TERMINAL,

            (leaf: WorkspaceLeaf) =>
                new TerminalView(
                    leaf,
                    this.pluginDirectory,

                    () => { void this.toggleTerminal(); }
                )
        );

        /*
         * 仅记录主编辑区域中的非终端 Leaf。
         *
         * 不记录：
         * - 左侧文件浏览器；
         * - 右侧边栏；
         * - Terminal 自身；
         * - 弹出窗口中的 Leaf。
         */
        this.registerEvent(
            this.app.workspace.on(
                "active-leaf-change",

                (
                    leaf: WorkspaceLeaf | null
                ) => {

                    if (!leaf) {
                        return;
                    }

                    if (
                        leaf.getViewState().type ===
                        VIEW_TYPE_TERMINAL
                    ) {
                        return;
                    }

                    if (!this.isMainAreaLeaf(leaf)) {
                        return;
                    }

                    this.lastNonTerminalLeaf =
                        leaf;
                }
            )
        );

        /*
         * VS Code 风格快捷键：
         *
         * Ctrl + `
         */
        this.addCommand({
            id: "toggle-terminal",

            name: "Toggle terminal",

            hotkeys: [
                {
                    modifiers: [
                        "Ctrl"
                    ],

                    key: "`"
                }
            ],

            callback: async (): Promise<void> => {
                await this.toggleTerminal();
            }
        });

        /*
         * 只打开或聚焦终端，不负责隐藏。
         */
        this.addCommand({
            id: "open-terminal-at-bottom",

            name: "Open terminal at bottom",

            callback: async (): Promise<void> => {
                await this.openTerminalAtBottom();
            }
        });
    }

    /**
     * 判断 Leaf 是否属于当前主编辑区域。
     */
    private isMainAreaLeaf(
        leaf: WorkspaceLeaf
    ): boolean {

        return (
            leaf.getRoot() === this.app.workspace.rootSplit
        );
    }

    /**
     * 获取一个适合作为终端分割基准的主区域 Leaf。
     */
    private getReferenceLeaf():
        WorkspaceLeaf | null {

        const workspace =
            this.app.workspace;

        /*
         * 优先使用记住的非终端 Leaf。
         */
        if (
            this.lastNonTerminalLeaf &&
            this.isMainAreaLeaf(
                this.lastNonTerminalLeaf
            ) &&
            this.lastNonTerminalLeaf
                .getViewState()
                .type !== VIEW_TYPE_TERMINAL
        ) {
            return this.lastNonTerminalLeaf;
        }

        /*
         * 再尝试获取主编辑区最近使用的 Leaf。
         */
        const recentLeaf = workspace.getMostRecentLeaf(
            workspace.rootSplit
        );

        if (
            recentLeaf && recentLeaf.getViewState().type !== VIEW_TYPE_TERMINAL
        ) {
            this.lastNonTerminalLeaf = recentLeaf;

            return recentLeaf;
        }

        /*
         * 如果最近使用的是终端，
         * 则遍历主编辑区域寻找其他 Leaf。
         */
        let fallbackLeaf:
            WorkspaceLeaf | null = null;

        workspace.iterateRootLeaves(
            (leaf: WorkspaceLeaf) => {

                if (fallbackLeaf) {
                    return;
                }

                if (
                    leaf.getViewState().type === VIEW_TYPE_TERMINAL
                ) {
                    return;
                }

                fallbackLeaf = leaf;
            }
        );

        if (fallbackLeaf) {
            this.lastNonTerminalLeaf =
                fallbackLeaf;
        }

        return fallbackLeaf;
    }

    /**
     * 确保终端 Leaf 已经完成加载，
     * 然后取得 TerminalView。
     */
    private async getTerminalView(
        leaf: WorkspaceLeaf
    ): Promise<TerminalView | null> {

        /*
         * Obsidian 恢复工作区时，
         * 后台 Leaf 可能处于 deferred 状态。
         */
        if (
            leaf.isDeferred &&
            typeof leaf.loadIfDeferred === "function"
        ) {
            await leaf.loadIfDeferred();
        }

        if (
            leaf.view instanceof TerminalView
        ) {
            return leaf.view;
        }

        console.error("[embedded-terminal] Invalid terminal view instance.");
        return null;
    }


    /**
     * Ctrl + ` 切换终端。
     *
     * 显示状态：
     * 仅隐藏底部 DOM，保留 CMD 会话。
     *
     * 隐藏状态：
     * 恢复原来的 TerminalView 和 CMD 会话。
     */
    private async toggleTerminal():
        Promise<void> {

        /*
         * 防止一次按键造成打开后立即关闭，
         * 或快速重复创建两个终端 Leaf。
         */
        if (this.toggleInProgress) {
            return;
        }

        this.toggleInProgress = true;

        try {

            const workspace = this.app.workspace;

            const terminalLeaves = workspace.getLeavesOfType(
                VIEW_TYPE_TERMINAL
            );

            /*
             * 尚未创建终端：
             * 在主编辑区底部创建。
             */
            if (
                terminalLeaves.length === 0
            ) {
                await this.openTerminalAtBottom();

                return;
            }

            const terminalLeaf =
                terminalLeaves[0];

            const terminalView =
                await this.getTerminalView(
                    terminalLeaf
                );

            if (!terminalView) {
                return;
            }

            /*
             * 当前隐藏：
             * 恢复底栏并聚焦终端。
             */
            if (terminalView.isHidden()) {

                terminalView.setHidden(
                    false
                );

                await workspace.revealLeaf(
                    terminalLeaf
                );

                workspace.setActiveLeaf(
                    terminalLeaf,
                    {
                        focus: true
                    }
                );

                terminalView.focusTerminal();
                return;
            }

            /*
             * 当前显示：
             * 只隐藏底部布局，不 detach Leaf。
             *
             * CMD、node-pty 和 pty-host 均继续运行。
             */
            terminalView.setHidden(
                true
            );

            /*
             * 将焦点还给之前使用的主编辑 Leaf。
             */
            const referenceLeaf =
                this.getReferenceLeaf();

            if (referenceLeaf) {
                workspace.setActiveLeaf(
                    referenceLeaf,
                    {
                        focus: true
                    }
                );
            }

        } catch (error) {
            console.error(
                "[embedded-terminal] Failed to toggle terminal:",
                error
            );

        } finally {
            this.toggleInProgress =
                false;
        }
    }

    /**
     * 在主编辑区下方创建或显示终端。
     */
    private async openTerminalAtBottom():
        Promise<void> {

        const workspace =
            this.app.workspace;

        /*
         * 已经存在终端：
         * 不创建新实例，直接显示并聚焦。
         */
        const existingLeaves =
            workspace.getLeavesOfType(
                VIEW_TYPE_TERMINAL
            );

        if (
            existingLeaves.length > 0
        ) {

            const existingLeaf =
                existingLeaves[0];

            const existingView =
                await this.getTerminalView(
                    existingLeaf
                );

            if (!existingView) {
                return;
            }

            existingView.setHidden(
                false
            );

            await workspace.revealLeaf(
                existingLeaf
            );

            workspace.setActiveLeaf(
                existingLeaf,
                {
                    focus: true
                }
            );

            existingView.focusTerminal();

            return;
        }

        /*
         * 获取主编辑区参考 Leaf。
         */
        const referenceLeaf =
            this.getReferenceLeaf();

        if (!referenceLeaf) {
            throw new Error(
                "Unable to find a main workspace leaf."
            );
        }

        this.lastNonTerminalLeaf =
            referenceLeaf;

        /*
         * horizontal：
         * 上下分割。
         *
         * false：
         * 新 Leaf 放到参考 Leaf 后方，即下方。
         */
        const terminalLeaf =
            workspace.createLeafBySplit(
                referenceLeaf,
                "horizontal",
                false
            );

        await terminalLeaf.setViewState({
            type: VIEW_TYPE_TERMINAL,
            active: true
        });

        await workspace.revealLeaf(
            terminalLeaf
        );

        workspace.setActiveLeaf(
            terminalLeaf,
            {
                focus: true
            }
        );

        const terminalView =
            await this.getTerminalView(
                terminalLeaf
            );
        terminalView?.focusTerminal();
    }

    /**
     * 插件卸载时真正关闭所有终端会话。
     */
    // onunload(): void {
    //     this.app.workspace.detachLeavesOfType(
    //         VIEW_TYPE_TERMINAL
    //     );
    // }

    async onunload(): Promise<void> {

        console.log(
            "[embedded-terminal] unloaded"
        );

    }
}