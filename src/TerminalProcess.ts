// TerminalProcess.ts
import {
    ChildProcessWithoutNullStreams,
    spawn
} from "child_process";

import * as readline from "readline";

import * as path from "path";

interface HostMessage {
    type: "data" | "ready" | "exit" | "error";
    data?: string;
    message?: string;
    exitCode?: number;
    signal?: number;
}

export class TerminalProcess {

    private readonly child: ChildProcessWithoutNullStreams;

    private readonly dataListeners:
        Array<(data: string) => void> = [];

    constructor(
        runtimeDirectory: string,
        // hostScriptPath: string,
        cwd: string
    ) {
        /*
         * 使用普通 Node 子进程运行 node-pty。
         * windowsHide 保证不会弹出额外窗口。
         */
        // TODO: Fix runtime
        const nodeExecutable =
            path.join(
                runtimeDirectory,
                "node.exe"
            );

        const hostScriptPath =
            path.join(
                runtimeDirectory,
                "pty-host.cjs"
            );

        this.child = spawn(
            nodeExecutable,
            [hostScriptPath],
            {
                cwd,
                windowsHide: true,
                stdio: [
                    "pipe",
                    "pipe",
                    "pipe"
                ],
                env: {
                    ...process.env,

                    NODE_PATH:
                        path.join(
                            runtimeDirectory,
                            "node_modules"
                        )
                }
            }
        );

        const output = readline.createInterface({
            input: this.child.stdout,
            crlfDelay: Infinity
        });

        output.on("line", (line: string) => {
            this.handleHostMessage(line);
        });

        this.child.stderr.on(
            "data",
            (buffer: Buffer) => {
                this.emitData(
                    `\r\n[PTY host error] ${buffer.toString()}\r\n`
                );
            }
        );

        this.child.on("error", (error: Error) => {
            this.emitData(
                `\r\n[Failed to start PTY host] ${error.message}\r\n`
            );
        });

        this.child.on(
            "exit",
            (code: number | null) => {
                this.emitData(
                    `\r\n[PTY host exited: ${code ?? "unknown"}]\r\n`
                );
            }
        );

        this.send({
            type: "init",
            shell: "cmd.exe",
            cwd,
            cols: 80,
            rows: 30
        });
    }

    onData(
        callback: (data: string) => void
    ): void {
        this.dataListeners.push(callback);
    }

    write(data: string): void {
        this.send({
            type: "input",
            data
        });
    }

    resize(
        cols: number,
        rows: number
    ): void {
        if (cols <= 0 || rows <= 0) {
            return;
        }

        this.send({
            type: "resize",
            cols,
            rows
        });
    }

    kill(): void {
        if (this.child.killed) {
            return;
        }

        this.send({
            type: "kill"
        });

        setTimeout(() => {
            if (!this.child.killed) {
                this.child.kill();
            }
        }, 500);
    }

    private send(
        message: Record<string, unknown>
    ): void {
        if (
            this.child.killed ||
            !this.child.stdin.writable
        ) {
            return;
        }

        this.child.stdin.write(
            `${JSON.stringify(message)}\n`
        );
    }

    private handleHostMessage(
        line: string
    ): void {
        let message: HostMessage;

        try {
            message = JSON.parse(line) as HostMessage;
        } catch {
            this.emitData(
                `\r\n[Invalid PTY host response] ${line}\r\n`
            );
            return;
        }

        if (
            message.type === "data" &&
            typeof message.data === "string"
        ) {
            this.emitData(message.data);
            return;
        }

        if (
            message.type === "error" &&
            message.message
        ) {
            this.emitData(
                `\r\n[PTY error] ${message.message}\r\n`
            );
        }
    }

    private emitData(data: string): void {
        for (const listener of this.dataListeners) {
            listener(data);
        }
    }
}