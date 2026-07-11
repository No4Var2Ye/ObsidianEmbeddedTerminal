import {
    FileSystemAdapter,
    ItemView,
    WorkspaceLeaf
} from "obsidian";

import {
    Terminal
} from "xterm";

import {
    FitAddon
} from "xterm-addon-fit";

import * as path from "path";

import {
    TerminalProcess
} from "./TerminalProcess";

export const VIEW_TYPE_TERMINAL =
    "embedded-terminal-view";

export class TerminalView extends ItemView {

    /**
     * xterm.js 终端实例。
     */
    private terminal: Terminal | null = null;

    /**
     * xterm.js 自适应尺寸插件。
     */
    private fitAddon: FitAddon | null = null;

    /**
     * 隐藏的 PTY 后台进程。
     */
    private process: TerminalProcess | null = null;

    /**
     * 监听 Obsidian 底部面板尺寸变化。
     */
    private resizeObserver: ResizeObserver | null = null;

    /**
     * 用于合并短时间内连续发生的尺寸变化。
     */
    private resizeAnimationFrame: number | null = null;

    /**
     * 当前终端是否被 Ctrl + ` 隐藏。
     *
     * 隐藏并不关闭终端进程。
     */
    private hidden = false;

    /**
     * Terminal 所在的底部 WorkspaceTabs 容器。
     *
     * 隐藏这个容器即可隐藏整个底栏，
     * 同时保留 TerminalView 和 CMD 会话。
     */
    private tabGroupEl: HTMLElement | null = null;

    /**
     * @param leaf Obsidian Workspace Leaf
     * @param pluginDirectory 插件安装目录的绝对路径
     * @param onToggleTerminal Ctrl + ` 的切换回调
     */
    constructor(
        leaf: WorkspaceLeaf,
        private readonly pluginDirectory: string,
        private readonly onToggleTerminal: () => void
    ) {
        super(leaf);
    }

    getViewType(): string {
        return VIEW_TYPE_TERMINAL;
    }

    getDisplayText(): string {
        return "Terminal";
    }

    getIcon(): string {
        return "terminal";
    }

    private getTerminalTheme(): any {

        const root =
            this.contentEl.closest(
                ".embedded-terminal-view"
            ) ?? document.body;


        const css =
            getComputedStyle(root);


        const get = (
            name: string,
            fallback: string
        ): string => {

            const value =
                css.getPropertyValue(name)
                    .trim();

            return value || fallback;
        };


        return {

            background:
                get(
                    "--terminal-background",
                    "#4b5966"
                ),

            foreground:
                get(
                    "--terminal-foreground",
                    "#2d9ebb"
                ),

            cursor:
                get(
                    "--terminal-cursor",
                    "#D8D8D8"
                ),

            cursorAccent:
                get(
                    "--terminal-cursor",
                    "#D8D8D8"
                ),


            black:
                get(
                    "--terminal-black",
                    "#181818"
                ),

            brightBlack:
                get(
                    "--terminal-bright-black",
                    "#585858"
                ),


            blue:
                get(
                    "--terminal-blue",
                    "#7CAFC2"
                ),

            brightBlue:
                get(
                    "--terminal-bright-blue",
                    "#7CAFC2"
                ),


            cyan:
                get(
                    "--terminal-cyan",
                    "#86C1B9"
                ),

            brightCyan:
                get(
                    "--terminal-bright-cyan",
                    "#86C1B9"
                ),


            green:
                get(
                    "--terminal-green",
                    "#A1B56C"
                ),

            brightGreen:
                get(
                    "--terminal-bright-green",
                    "#A1B56C"
                ),


            magenta:
                get(
                    "--terminal-magenta",
                    "#BA8BAF"
                ),

            brightMagenta:
                get(
                    "--terminal-bright-magenta",
                    "#BA8BAF"
                ),


            red:
                get(
                    "--terminal-red",
                    "#AB4642"
                ),

            brightRed:
                get(
                    "--terminal-bright-red",
                    "#AB4642"
                ),


            yellow:
                get(
                    "--terminal-yellow",
                    "#F7CA88"
                ),

            brightYellow:
                get(
                    "--terminal-bright-yellow",
                    "#F7CA88"
                ),


            white:
                get(
                    "--terminal-white",
                    "#D8D8D8"
                ),

            brightWhite:
                get(
                    "--terminal-bright-white",
                    "#F8F8F8"
                )
        };
    }

    async onOpen(): Promise<void> {

        /*
         * 清除可能存在的旧内容。
         */
        this.contentEl.empty();
        this.contentEl.addClass(
            "embedded-terminal-view"
        );

        /*
         * 创建 xterm.js 挂载容器。
         */
        const container =
            this.contentEl.createDiv({
                cls: "terminal-container"
            });

        /*
         * TODO: 创建终端界面。
         */
        this.terminal =
            new Terminal({

                theme:
                    this.getTerminalTheme(),

                cursorBlink: true,

                cursorStyle: "block",

                fontSize: 14,

                fontFamily:
                    '"Lucida Console", Consolas, monospace',

                lineHeight: 1.3,

                letterSpacing: 0,

                scrollback: 10000
            });

        /*
         * 加载终端尺寸适配插件。
         */
        this.fitAddon =
            new FitAddon();

        this.terminal.loadAddon(this.fitAddon);
        this.terminal.open(container);

        /*
         * 记录 Terminal 所在的底部 Tab Group。
         *
         * Ctrl + ` 隐藏这个元素时，
         * 不会销毁 TerminalView，也不会触发 onClose()。
         */
        this.tabGroupEl =
            this.containerEl.closest(
                ".workspace-tabs"
            ) as HTMLElement | null;

        /*
         * 当输入焦点位于 xterm.js 中时，
         * xterm 会优先处理键盘事件。
         *
         * 因此需要单独拦截 Ctrl + `，
         * 防止快捷键被传递给 cmd.exe。
         */
        this.terminal.attachCustomKeyEventHandler(
            (event: KeyboardEvent): boolean => {

                const isToggleShortcut =
                    event.type === "keydown" &&
                    event.ctrlKey &&
                    !event.altKey &&
                    !event.shiftKey &&
                    !event.metaKey &&
                    event.code === "Backquote";

                if (!isToggleShortcut) {
                    return true;
                }

                event.preventDefault();
                event.stopPropagation();

                this.onToggleTerminal();

                /*
                 * false 表示该按键不再传递给 xterm 和 cmd.exe。
                 */
                return false;
            }
        );

        /*
         * Embedded Terminal 只支持桌面文件系统 Vault。
         */
        const adapter =
            this.app.vault.adapter;

        if (
            !(adapter instanceof FileSystemAdapter)
        ) {
            this.terminal.write(
                "\r\nEmbedded Terminal only supports desktop file-system vaults.\r\n"
            );

            throw new Error(
                "Embedded Terminal requires FileSystemAdapter."
            );
        }

        /*
         * 默认将 Vault 根目录作为 CMD 工作目录。
         */
        const vaultPath =
            adapter.getBasePath();

        /*
         * PTY 后台服务脚本的绝对路径。
         */
        const hostScriptPath =
            path.join(
                this.pluginDirectory,
                "pty-host.cjs"
            );

        /*
         * 启动隐藏的 Node PTY 子进程。
         */
        try {
            this.process =
                new TerminalProcess(
                    hostScriptPath,
                    vaultPath
                );
        } catch (error) {

            const message =
                error instanceof Error
                    ? error.stack || error.message
                    : String(error);

            this.terminal.write(
                `\r\nFailed to start terminal process:\r\n${message}\r\n`
            );

            console.error(
                "[embedded-terminal] Failed to start terminal process:",
                error
            );

            return;
        }

        this.process.onData(
            (data: string): void => {
                this.terminal?.write(data);
            }
        );

        this.terminal.onData(
            (data: string): void => {
                this.process?.write(data);
            }
        );

        /*
         * 监听 Obsidian 底部面板尺寸变化。
         *
         * 这里只创建一个 ResizeObserver。
         */
        this.resizeObserver =
            new ResizeObserver(() => {

                /*
                 * 隐藏状态下容器尺寸为 0，
                 * 不执行 fit。
                 */
                if (this.hidden) {
                    return;
                }

                /*
                 * 合并短时间内连续发生的尺寸变化。
                 */
                if (
                    this.resizeAnimationFrame !== null
                ) {
                    cancelAnimationFrame(
                        this.resizeAnimationFrame
                    );
                }

                this.resizeAnimationFrame =
                    requestAnimationFrame(() => {
                        this.resizeAnimationFrame = null;
                        this.fitAndResize();
                    });
            });

        this.resizeObserver.observe(container);

        /*
         * 等待 Obsidian 完成底栏布局后，
         * 再进行第一次尺寸计算。
         */
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                this.fitAndResize();
                this.terminal?.focus();
            });
        });

        /*
         * 点击终端区域时重新聚焦输入框。
         */
        this.registerDomEvent(
            container,
            "mousedown",
            () => { this.terminal?.focus(); }
        );
    }

    /**
     * 返回终端是否处于快捷键隐藏状态。
     */
    public isHidden(): boolean {
        return this.hidden;
    }

    /**
     * 隐藏或显示底部终端。
     * 该方法不会：
     * - 关闭 TerminalView；
     * - 结束 cmd.exe；
     * - 结束 pty-host；
     * - 触发 onClose()。
     */
    public setHidden(hidden: boolean): void {

        /*
         * 优先使用之前记录的 Tab Group。
         * 如果不存在，则重新从 DOM 查找。
         */
        const tabGroup =
            this.tabGroupEl ??
            (
                this.containerEl.closest(".workspace-tabs") as HTMLElement | null
            );

        if (!tabGroup) {
            console.error("[embedded-terminal] Unable to find terminal workspace tab group.");
            return;
        }

        this.tabGroupEl = tabGroup;

        /*
         * 确认 DOM 容器存在后再更新状态，
         * 避免状态和实际布局不一致。
         */
        this.hidden = hidden;

        if (hidden) {
            this.terminal?.blur();

            /*
             * 从 Obsidian 的 Flex 布局中暂时移除底栏。
             *
             * TerminalView 和后台 CMD 会话仍然保留。
             */
            tabGroup.style.display = "none";

            return;
        }

        /*
         * 恢复 Obsidian 原有布局样式。
         */
        tabGroup.style.removeProperty("display");

        /*
         * 从 display:none 恢复后，
         * 需要等待布局重新计算完成。
         */
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                this.fitAndResize();
                this.terminal?.focus();
            });
        });
    }

    /**
     * 聚焦终端输入。
     */
    public focusTerminal(): void {

        if (this.hidden) {
            return;
        }

        requestAnimationFrame(() => {
            this.terminal?.focus();
        });
    }

    /**
     * 根据容器大小调整：
     * 1. xterm.js 的列数和行数；
     * 2. 后端 ConPTY 的列数和行数。
     */
    private fitAndResize(): void {

        if (
            !this.terminal || !this.fitAddon || !this.process
        ) {
            return;
        }

        const terminalElement =
            this.terminal.element;

        /*
         * 面板隐藏或尚未完成布局时，
         * 不执行 fit。
         */
        if (
            !terminalElement || terminalElement.clientWidth <= 0 || terminalElement.clientHeight <= 0
        ) {
            return;
        }

        try {
            this.fitAddon.fit();

            const cols = this.terminal.cols;
            const rows = this.terminal.rows;

            if (cols > 0 && rows > 0) {
                this.process.resize(cols, rows);
            }
        } catch (error) {
            console.error(
                "[embedded-terminal] Failed to resize terminal:",
                error
            );
        }
    }

    /**
     * 只有真正关闭 Leaf、点击 X 或卸载插件时，
     * 才会执行此方法并结束 CMD 会话。
     */
    async onClose(): Promise<void> {
        /*
         * 如果终端关闭前处于隐藏状态，
         * 先恢复 DOM，避免残留 display:none。
         */
        this.tabGroupEl?.style.removeProperty("display");
        this.hidden = false;

        /*
         * 停止尺寸监听。
         */
        this.resizeObserver?.disconnect();
        this.resizeObserver = null;

        /*
         * 取消尚未执行的尺寸调整任务。
         */
        if (
            this.resizeAnimationFrame !== null
        ) {
            cancelAnimationFrame(
                this.resizeAnimationFrame
            );
            this.resizeAnimationFrame = null;
        }

        /*
         * 点击 X 或关闭 Leaf 时，
         * 真正结束后台 CMD 会话。
         */
        try {
            this.process?.kill();
        } catch (error) {
            console.error(
                "[embedded-terminal] Failed to stop terminal process:",
                error
            );
        }

        this.process = null;

        /*
         * 销毁 xterm.js。
         */
        try {
            this.terminal?.dispose();
        } catch (error) {
            console.error(
                "[embedded-terminal] Failed to dispose terminal:",
                error
            );
        }

        this.terminal = null;
        this.fitAddon = null;
        this.tabGroupEl = null;

        this.contentEl.removeClass("embedded-terminal-view");
        this.contentEl.empty();
    }
}