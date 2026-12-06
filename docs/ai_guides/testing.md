# 测试指南

> 适用范围：写测试、跑测试、补用例时必读。AGENTS.md 只留一句"测试见此"，细节都在这里。

## 框架与运行

项目使用 Node.js 内置的 `node:test` 测试框架（无需引入第三方 runner），测试文件统一放在 `tests/` 目录，命名为 `*.test.ts`。运行全部测试用 `npm test`（等价于 `node --import tsx --test tests/*.test.ts`）。`tsx` 负责加载现有的 TypeScript enum、TSX 和无扩展名导入。

- 每次修改后运行 `npm run compile` 做 TypeScript 校验；涉及 background、manifest 或打包行为的修改，还要运行 `npm run build`。
- 涉及业务逻辑、领域计算、适配器解析、repository 行为的改动，应补 `node:test` 用例并跑 `npm test`。
- 测试通过 `import test from 'node:test'` 和 `import assert from 'node:assert/strict'` 编写；需要 IndexedDB 时引入 `fake-indexeddb/auto`。
- 新增测试时，可以与功能代码放在一起，也可以放到 `tests/` 目录。

## CI

CI（`.github/workflows/build.yml`）目前只跑 `compile` 和 `build`，**暂未跑测试**。所以本地 `npm test` 是唯一的回归保障，改了业务逻辑务必主动跑。
