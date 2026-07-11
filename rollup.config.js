// rollup.config.js
import typescript from '@rollup/plugin-typescript';
import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import postcss from 'rollup-plugin-postcss';
import copy from "rollup-plugin-copy";

export default {
  input: "src/main.ts",

  output: {
    file: "main.js",
    format: "cjs",
    sourcemap: "inline",
    exports: "default"
  },

  external: [
    "obsidian",
    "path",
    "child_process",
    "readline"
  ],

  plugins: [
    postcss({
      extract: false,
      inject: true,
      minimize: true,
      extensions: ['.css'],
    }),
    resolve({
      browser: false,
      preferBuiltins: true
    }),
    commonjs(),
    typescript({
      tsconfig: "./tsconfig.json"
    }),
    copy({
      targets: [{
        src: "node_modules/node-pty/build/Release/node_pty.node",
        dest: "node_modules/node-pty/build/Release"
      }]
    })
  ]
};