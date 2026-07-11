// pty-host.cjs
const path = require("path");
const readline = require("readline");

const pty = require(
    path.join(__dirname, "node_modules", "node-pty")
);

const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 30;

/*
 * 拖动 Obsidian 分栏时会产生大量连续 resize 消息。
 * 只在尺寸短暂稳定后把最后一次尺寸发送给 ConPTY，
 * 避免同一次拖动触发多次屏幕重绘。
 */
const RESIZE_DEBOUNCE_MS = 100;

let terminal = null;

let lastCols = DEFAULT_COLS;
let lastRows = DEFAULT_ROWS;

let pendingCols = DEFAULT_COLS;
let pendingRows = DEFAULT_ROWS;

let resizeTimer = null;
let shuttingDown = false;


function send(message) {
    if (!process.stdout.writable) {
        return;
    }

    try {
        process.stdout.write(
            `${JSON.stringify(message)}\n`
        );
    } catch {
        // Obsidian 端已经关闭管道时无需继续输出。
    }
}

function toPositiveInteger(value, fallback) {
    const number = Number(value);

    if (!Number.isFinite(number)) {
        return fallback;
    }

    return Math.max(
        1,
        Math.floor(number)
    );
}


function clearResizeTimer() {
    if (resizeTimer === null) {
        return;
    }

    clearTimeout(resizeTimer);
    resizeTimer = null;
}


function applyPendingResize() {
    resizeTimer = null;

    if (!terminal) {
        return;
    }

    if (
        pendingCols === lastCols &&
        pendingRows === lastRows
    ) {
        return;
    }

    try {
        terminal.resize(
            pendingCols,
            pendingRows
        );

        lastCols = pendingCols;
        lastRows = pendingRows;

        send({
            type: "resized",
            cols: lastCols,
            rows: lastRows
        });
    } catch (error) {
        send({
            type: "error",
            message:
                error instanceof Error
                    ? error.stack || error.message
                    : String(error)
        });
    }
}

function scheduleResize(cols, rows) {
    pendingCols = cols;
    pendingRows = rows;

    /*
     * 如果尺寸没有变化，并且没有等待执行的 resize，
     * 就完全忽略该消息。
     */
    if (
        resizeTimer === null &&
        pendingCols === lastCols &&
        pendingRows === lastRows
    ) {
        return;
    }

    clearResizeTimer();

    resizeTimer = setTimeout(
        applyPendingResize,
        RESIZE_DEBOUNCE_MS
    );
}

function disposeTerminal() {
    clearResizeTimer();

    if (!terminal) {
        return;
    }

    try {
        terminal.kill();
    } catch {
        // 进程可能已经退出。
    }

    terminal = null;
}

function startTerminal(message) {
    disposeTerminal();

    const cols = toPositiveInteger(
        message.cols,
        DEFAULT_COLS
    );

    const rows = toPositiveInteger(
        message.rows,
        DEFAULT_ROWS
    );

    lastCols = cols;
    lastRows = rows;
    pendingCols = cols;
    pendingRows = rows;

    terminal = pty.spawn(
        message.shell || "cmd.exe",
        [],
        {
            name: "xterm-256color",
            cols,
            rows,
            cwd: message.cwd,
            env: {
                ...process.env
            },

            /*
             * Windows 下使用 node-pty 随包提供的 ConPTY 实现，
             * 避免部分系统 ConPTY 在 resize 时重复回放屏幕内容。
             */
            useConptyDll: false,

            /*
             * 不继承父控制台光标状态，避免嵌入式终端初始化时
             * 出现额外的光标定位副作用。
             */
            conptyInheritCursor: false
        }
    );

    terminal.onData((data) => {
        send({
            type: "data",
            data
        });
    });

    terminal.onExit((event) => {
        send({
            type: "exit",
            exitCode: event.exitCode,
            signal: event.signal
        });

        terminal = null;
    });

    send({
        type: "ready",
        cols,
        rows
    });
}

function shutdown(exitCode = 0) {
    if (shuttingDown) {
        return;
    }

    shuttingDown = true;

    clearResizeTimer();
    disposeTerminal();

    process.exit(exitCode);
}

const input = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity
});

input.on("line", (line) => {
    let message;

    try {
        message = JSON.parse(line);
    } catch (error) {
        send({
            type: "error",
            message: `Invalid message: ${String(error)}`
        });
        return;
    }

    try {
        switch (message.type) {
            case "init": {
                startTerminal(message);
                break;
            }

            case "input": {
                if (
                    terminal &&
                    typeof message.data === "string"
                ) {
                    terminal.write(message.data);
                }
                break;
            }

            case "resize": {
                if (!terminal) {
                    break;
                }

                const cols = toPositiveInteger(
                    message.cols,
                    lastCols
                );

                const rows = toPositiveInteger(
                    message.rows,
                    lastRows
                );

                scheduleResize(
                    cols,
                    rows
                );

                break;
            }

            case "kill": {
                shutdown(0);
                break;
            }

            default: {
                send({
                    type: "error",
                    message:
                        `Unknown message type: ${String(message.type)}`
                });
            }
        }
    } catch (error) {
        send({
            type: "error",
            message:
                error instanceof Error
                    ? error.stack || error.message
                    : String(error)
        });
    }
});

input.on("close", () => {
    shutdown(0);
});


process.on("SIGINT", () => {
    shutdown(0);
});

process.on("SIGTERM", () => {
    shutdown(0);
});

process.on("uncaughtException", (error) => {
    send({
        type: "error",
        message: error.stack || error.message
    });

    shutdown(1);
});

process.on("unhandledRejection", (reason) => {
    send({
        type: "error",
        message:
            reason instanceof Error
                ? reason.stack || reason.message
                : String(reason)
    });

    shutdown(1);
});