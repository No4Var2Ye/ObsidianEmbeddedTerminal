const path = require("path");
const readline = require("readline");

const pty = require(
    path.join(__dirname, "node_modules", "node-pty")
);

let terminal = null;

function send(message) {
    process.stdout.write(
        `${JSON.stringify(message)}\n`
    );
}

function shutdown() {
    try {
        terminal?.kill();
    } catch {
        // Process may already be closed.
    }

    terminal = null;
    process.exit(0);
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
                if (terminal) {
                    terminal.kill();
                }

                terminal = pty.spawn(
                    message.shell || "cmd.exe",
                    [],
                    {
                        name: "xterm-256color",
                        cols: message.cols || 80,
                        rows: message.rows || 30,
                        cwd: message.cwd,
                        env: {
                            ...process.env
                        }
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
                });

                send({
                    type: "ready"
                });

                break;
            }

            case "input": {
                terminal?.write(message.data);
                break;
            }

            case "resize": {
                const cols = Number(message.cols);
                const rows = Number(message.rows);

                if (
                    terminal &&
                    Number.isFinite(cols) &&
                    Number.isFinite(rows) &&
                    cols > 0 &&
                    rows > 0
                ) {
                    terminal.resize(cols, rows);
                }

                break;
            }

            case "kill": {
                shutdown();
                break;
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

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

process.on("uncaughtException", (error) => {
    send({
        type: "error",
        message: error.stack || error.message
    });
});