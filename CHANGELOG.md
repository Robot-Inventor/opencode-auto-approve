# opencode-auto-approve

## 0.8.5

### Patch Changes

- [#84](https://github.com/Robot-Inventor/opencode-auto-approve/pull/84) [`d23d4d2`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/d23d4d2c439daee1204049b82c4976a74b89e0e4) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - fix: verify hard-link targets instead of refusing every shell command

## 0.8.4

### Patch Changes

- [#75](https://github.com/Robot-Inventor/opencode-auto-approve/pull/75) [`9ff0d12`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/9ff0d12c0ebe3a4e6bf379462c213988ea3a2db5) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - refactor: refactor the codebase

- [#72](https://github.com/Robot-Inventor/opencode-auto-approve/pull/72) [`f3b106c`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/f3b106c000fcd3a3ea07284db01dbfab2877887d) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - fix: block hard-link bypass of sandbox path rules

## 0.8.3

### Patch Changes

- [#69](https://github.com/Robot-Inventor/opencode-auto-approve/pull/69) [`6c34928`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/6c34928fd35962f17746f2578cd6a8f39d3aab56) Thanks [@renovate](https://github.com/apps/renovate)! - fix(deps): update dependency @microsoft/mxc-sdk to ^1.3.0

- [#65](https://github.com/Robot-Inventor/opencode-auto-approve/pull/65) [`f14916a`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/f14916ae74fab7dd3622018a15dfda38135c8720) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - fix: deny Gemini and Copilot CLI credential paths

- [#62](https://github.com/Robot-Inventor/opencode-auto-approve/pull/62) [`02a3883`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/02a388357aa75a965fdc2d3e89be9f173c37fc19) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - fix: deny OpenCode auth and database paths

- [#66](https://github.com/Robot-Inventor/opencode-auto-approve/pull/66) [`bbbf179`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/bbbf179ed0453de8533059b69bdec8c9dd92a9bf) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - fix: deny Windows credential store paths

- [#60](https://github.com/Robot-Inventor/opencode-auto-approve/pull/60) [`fc4ce3d`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/fc4ce3de724a02352071da03f32bd17e94c66ab3) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - fix: deny review failures when `onEscalate: "deny"`

## 0.8.2

### Patch Changes

- [#56](https://github.com/Robot-Inventor/opencode-auto-approve/pull/56) [`34a8184`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/34a818496d222e5a0fbed95b74f449cf5ffaa944) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - fix: bound host process stderr to 8 KiB

- [#58](https://github.com/Robot-Inventor/opencode-auto-approve/pull/58) [`2cc1872`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/2cc1872f7dc47fcff04fa8aa923e566e94394cc0) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - fix: review subagents against root instructions

## 0.8.1

### Patch Changes

- [#50](https://github.com/Robot-Inventor/opencode-auto-approve/pull/50) [`af51254`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/af51254418bcd0ba4b0ea238b04818ef817b314e) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: require the inclusion of an action summary when providing a reason for executing commands outside the sandbox

## 0.8.0

### Minor Changes

- [#47](https://github.com/Robot-Inventor/opencode-auto-approve/pull/47) [`fee9c07`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/fee9c0782f83f808705e597c16533a24289b2070) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: require `reason` on shell_unsandboxed

## 0.7.0

### Minor Changes

- [#45](https://github.com/Robot-Inventor/opencode-auto-approve/pull/45) [`9a025f6`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/9a025f64af430a1ac10a48d8ed0c18c31c0f13dd) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: add `onEscalate` to auto-approve config

### Patch Changes

- [#46](https://github.com/Robot-Inventor/opencode-auto-approve/pull/46) [`f350758`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/f350758d0a3d96020e42342f2201ecb55d994aad) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - docs: add descriptions for each option to the JSON schema

- [#43](https://github.com/Robot-Inventor/opencode-auto-approve/pull/43) [`3d991c1`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/3d991c1dc1dea225d9d5ae2306a913164d559b59) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: save auto-approve review results to logs

## 0.6.0

### Minor Changes

- [#39](https://github.com/Robot-Inventor/opencode-auto-approve/pull/39) [`cb4b389`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/cb4b38909e7efab029ce8dbc114d077dcc7878c5) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: explain command denial reasons

### Patch Changes

- [#42](https://github.com/Robot-Inventor/opencode-auto-approve/pull/42) [`3d101b6`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/3d101b6048041d52bb4cc96c2d8c8d5fa140254f) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - fix: skip restriction scans of broad workspaces

## 0.5.0

### Minor Changes

- [#35](https://github.com/Robot-Inventor/opencode-auto-approve/pull/35) [`3dfc637`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/3dfc6372da48e63ec9a91fbc55efbbc2438e1af3) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: add support for Bubblewrap on Linux

- [#37](https://github.com/Robot-Inventor/opencode-auto-approve/pull/37) [`7890d06`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/7890d06d02cccc45b348c2e3dc5119446b196907) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: improve auto approval system

## 0.4.0

### Minor Changes

- [#27](https://github.com/Robot-Inventor/opencode-auto-approve/pull/27) [`4c7c956`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/4c7c956d5ba07e582bf07daa4e1bafd26031ad5c) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: protect sensitive paths in the sandbox

    Always deny credential and secret paths to built-in file and search tools, and keep agent config read-only. Restrictions cannot be overridden by permission rules, are refreshed before each sandboxed command, and apply to symlink targets.

- [#31](https://github.com/Robot-Inventor/opencode-auto-approve/pull/31) [`d228bc2`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/d228bc20a7636268c12e56f2ccba7d93d746913d) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: add support for auto-approval via Jev

### Patch Changes

- [#25](https://github.com/Robot-Inventor/opencode-auto-approve/pull/25) [`20bb43d`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/20bb43ddd1dd32717e85d9df42977be4a86fb80a) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - docs: improve `README.md`

- [#28](https://github.com/Robot-Inventor/opencode-auto-approve/pull/28) [`8ad03ff`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/8ad03fffe2ae7a20168f9916d415848d1db033ac) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependency @ark/aot to ^3.0.8

- [#30](https://github.com/Robot-Inventor/opencode-auto-approve/pull/30) [`79864ba`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/79864ba40dd389b80b21aa5fe5d8ccb8ca914433) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependency arktype to ^3.0.8

## 0.3.0

### Minor Changes

- [#22](https://github.com/Robot-Inventor/opencode-auto-approve/pull/22) [`1aef18b`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/1aef18b2ee1d56e28a4ea855b7d8485b90e75224) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: load sandbox settings from a JSONC file

- [#20](https://github.com/Robot-Inventor/opencode-auto-approve/pull/20) [`58d0ec0`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/58d0ec041782634ab1b30b1b1559fa9e8c4f09db) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: expose `shell_unsandboxed` as a direct tool and mention it in the `shell` tool description

### Patch Changes

- [#17](https://github.com/Robot-Inventor/opencode-auto-approve/pull/17) [`c3425eb`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/c3425eb641721ddb2a3aa8a60798e23c95457223) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - docs: add `shell_unsandboxed` permission example

- [#19](https://github.com/Robot-Inventor/opencode-auto-approve/pull/19) [`0218b90`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/0218b90b54091e929823b9ab2e3de0cf7051e593) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - docs: clarify that the sandbox network policy does not affect OpenCode's web tools

- [#24](https://github.com/Robot-Inventor/opencode-auto-approve/pull/24) [`3d2cece`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/3d2cececffe0ce61dc79663806a8da71ad0c099d) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: instruct agents to try the sandboxed `shell` tool before `shell_unsandboxed`

## 0.2.1

### Patch Changes

- [#15](https://github.com/Robot-Inventor/opencode-auto-approve/pull/15) [`c8a4351`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/c8a43515b5987831b1a40b81090fd90dbd18863d) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - ci: fix build

## 0.2.0

### Minor Changes

- [#12](https://github.com/Robot-Inventor/opencode-auto-approve/pull/12) [`dff7099`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/dff7099e5e4d7f7219278f6f23d0d028ede76d22) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: support background execution for `shell_unsandboxed`

## 0.1.0

### Minor Changes

- [#11](https://github.com/Robot-Inventor/opencode-auto-approve/pull/11) [`63ce5cb`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/63ce5cbc6e60e4de9bbbed49d4c41d38706c8cf5) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: run grep and glob searches inside the MXC sandbox

- [#9](https://github.com/Robot-Inventor/opencode-auto-approve/pull/9) [`962357d`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/962357dbdc403d438db71c71222e39a5e19821bd) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: restrict the built-in file tools to the sandbox paths

- [#10](https://github.com/Robot-Inventor/opencode-auto-approve/pull/10) [`b1e444a`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/b1e444a6c68cac837d34acedfa075d1bab7922df) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: make built-in file tool behavior on unpermitted paths configurable

- [#2](https://github.com/Robot-Inventor/opencode-auto-approve/pull/2) [`649e837`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/649e837d6b638464870ae886e2af71f4fae82e03) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - feat: add support for MXC

### Patch Changes

- [#7](https://github.com/Robot-Inventor/opencode-auto-approve/pull/7) [`f44eba1`](https://github.com/Robot-Inventor/opencode-auto-approve/commit/f44eba1805aad5ddeb309c6d03dd41c76c6d208f) Thanks [@Robot-Inventor](https://github.com/Robot-Inventor)! - perf: precompile ArkType
