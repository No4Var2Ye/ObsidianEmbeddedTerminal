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

/*
 * 由 rollup-plugin-postcss 在构建阶段处理。
 * 确保 rollup.config.js 已经配置 postcss。
 */
import "./xterm.css";


export const VIEW_TYPE_TERMINAL =
    "embedded-terminal-view";


export class TerminalView extends ItemView {

    private terminal: Terminal | null = null;

    private fitAddon: FitAddon | null = null;

    private process: TerminalProcess | null = null;

    private resizeObserver: ResizeObserver | null = null;

    private resizeAnimationFrame: number | null = null;


    /**
     * 插件安装目录的绝对路径。
     *
     * 例如：
     * D:\ObsidianVaults\SubNoVarYe\.obsidian\plugins\embedded-terminal
     */
    constructor(
        leaf: WorkspaceLeaf,
        private readonly pluginDirectory: string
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


    async onOpen(): Promise<void> {

        /*
         * 防止 View 被重复打开时残留旧内容。
         */
        this.contentEl.empty();

        this.contentEl.addClass(
            "embedded-terminal-view"
        );


        /*
         * xterm.js 的挂载容器。
         */
        const container =
            this.contentEl.createDiv({
                cls: "terminal-container"
            });


        /*
         * 创建 xterm.js 终端界面。
         */
        this.terminal =
            new Terminal({
                cursorBlink: true,
                cursorStyle: "block",

                fontSize: 14,

                fontFamily:
                    '"Cascadia Mono", Consolas, "Courier New", monospace',

                scrollback: 5000,

                tabStopWidth: 4,

                allowTransparency: true
            });


        /*
         * 自动根据 Obsidian 面板尺寸计算终端行列数。
         */
        this.fitAddon =
            new FitAddon();

        this.terminal.loadAddon(
            this.fitAddon
        );

        this.terminal.open(
            container
        );


        /*
         * 只有桌面端 FileSystemAdapter 才能取得 Vault 的
         * 本地文件系统路径。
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
         * cmd.exe 默认工作目录。
         *
         * 例如：
         * D:\ObsidianVaults\SubNoVarYe
         */
        const vaultPath =
            adapter.getBasePath();


        /*
         * 隐藏 Node PTY 服务脚本的绝对路径。
         *
         * 例如：
         * D:\...\embedded-terminal\pty-host.cjs
         */
        const hostScriptPath =
            path.join(
                this.pluginDirectory,
                "pty-host.cjs"
            );


        /*
         * 创建隐藏的 Node 子进程。
         *
         * TerminalProcess 内部应该通过：
         *
         * node.exe pty-host.cjs
         *
         * 启动 node-pty，而不是在 Obsidian Renderer
         * 中直接加载 node-pty。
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


        /*
         * cmd.exe 输出：
         *
         * node-pty
         *   → pty-host.cjs
         *   → TerminalProcess
         *   → xterm.js
         */
        this.process.onData(
            (data: string) => {
                this.terminal?.write(data);
            }
        );


        /*
         * 用户在 xterm.js 中输入：
         *
         * xterm.js
         *   → TerminalProcess
         *   → pty-host.cjs
         *   → node-pty
         *   → cmd.exe
         */
        this.terminal.onData(
            (data: string) => {
                this.process?.write(data);
            }
        );


        /*
         * 根据 Obsidian Pane 的实际大小调整：
         *
         * 1. xterm.js 行列数
         * 2. 后端 ConPTY 行列数
         */
        const resizeTerminal = (): void => {

            if (
                !this.terminal ||
                !this.fitAddon ||
                !this.process
            ) {
                return;
            }

            /*
             * 面板隐藏、正在切换或者尺寸尚未初始化时，
             * 不调用 fit()，避免得到无效尺寸。
             */
            if (
                container.clientWidth <= 0 ||
                container.clientHeight <= 0
            ) {
                return;
            }

            try {
                this.fitAddon.fit();

                const cols =
                    this.terminal.cols;

                const rows =
                    this.terminal.rows;

                if (
                    cols > 0 &&
                    rows > 0
                ) {
                    this.process.resize(
                        cols,
                        rows
                    );
                }
            } catch (error) {
                console.error(
                    "[embedded-terminal] Failed to resize terminal:",
                    error
                );
            }
        };


        /*
         * 使用 requestAnimationFrame 合并短时间内的多次
         * ResizeObserver 回调，避免频繁调用 ConPTY resize。
         */
        const scheduleResize = (): void => {

            if (
                this.resizeAnimationFrame !== null
            ) {
                cancelAnimationFrame(
                    this.resizeAnimationFrame
                );
            }

            this.resizeAnimationFrame =
                requestAnimationFrame(() => {

                    this.resizeAnimationFrame =
                        null;

                    resizeTerminal();
                });
        };


        this.resizeObserver =
            new ResizeObserver(() => {
                scheduleResize();
            });

        this.resizeObserver.observe(
            container
        );


        /*
         * 等待 Obsidian 将 Pane 插入并完成布局后，
         * 再执行第一次 fit。
         */
        requestAnimationFrame(() => {

            requestAnimationFrame(() => {

                resizeTerminal();

                this.terminal?.focus();
            });
        });


        /*
         * 点击终端区域时重新聚焦输入。
         */
        this.registerDomEvent(
            container,
            "mousedown",
            () => {
                this.terminal?.focus();
            }
        );
    }


    async onClose(): Promise<void> {

        /*
         * 停止尺寸监听。
         */
        this.resizeObserver?.disconnect();

        this.resizeObserver =
            null;


        if (
            this.resizeAnimationFrame !== null
        ) {
            cancelAnimationFrame(
                this.resizeAnimationFrame
            );

            this.resizeAnimationFrame =
                null;
        }


        /*
         * 先结束后台 PTY 进程，再销毁终端界面。
         */
        try {
            this.process?.kill();
        } catch (error) {
            console.error(
                "[embedded-terminal] Failed to stop terminal process:",
                error
            );
        }

        this.process =
            null;


        try {
            this.terminal?.dispose();
        } catch (error) {
            console.error(
                "[embedded-terminal] Failed to dispose xterm:",
                error
            );
        }

        this.terminal =
            null;

        this.fitAddon =
            null;


        this.contentEl.empty();
    }
}