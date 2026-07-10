const pty = require("node-pty");


const shell = "cmd.exe";


const terminal = pty.spawn(
    shell,
    [],
    {
        name:"xterm-color",
        cols:80,
        rows:30
    }
);


terminal.onData(data=>{
    console.log(data);
});


terminal.write("dir\r");