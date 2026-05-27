#!/usr/bin/env node

/**
 * detect-low-hanging-fruit.mjs
 *
 * 递归扫描 monorepo 中的源代码文件，查找常见的低悬果实改进点：
 * - TODO / FIXME / HACK / XXX 注释
 * - 存在但未包含在测试目录中的文件（简单启发式）
 * - 缺少 JSDoc 类型标注（仅检测函数声明）
 *
 * 输出格式化为可读的 issue 列表，每个 issue 包含标题、描述和位置。
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

// 要扫描的顶层目录（相对于根）
const SCAN_DIRS = ["apps", "packages", "scripts"];

// 排除的目录/文件（常用模式）
const EXCLUDE = ["node_modules", ".next", "dist", "build", "coverage", "*.test.*", "*.spec.*", "__tests__"];

/** 检查路径是否应该被排除 */
function shouldExclude(p) {
  const basename = path.basename(p);
  if (EXCLUDE.some((pat) => basename === pat || basename.match(pat))) return true;
  // 忽略以点开头的隐藏文件和目录
  if (basename.startsWith(".")) return true;
  // 忽略 package-lock.json 等大文件
  if (basename === "package-lock.json") return true;
  return false;
}

/** 判断文件扩展名是否属于可扫描的源代码 */
function isSourceFile(filePath) {
  const ext = path.extname(filePath);
  return [".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".json", ".prisma"].includes(ext);
}

/**
 * 收集所有源代码文件路径
 */
function collectFiles(dir) {
  let results = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (shouldExclude(fullPath)) continue;
    if (entry.isDirectory()) {
      results = results.concat(collectFiles(fullPath));
    } else if (entry.isFile() && isSourceFile(fullPath)) {
      results.push(fullPath);
    }
  }
  return results;
}

/**
 * 从文件内容中提取 TODO / FIXME / HACK / XXX 注释及其行号
 */
function extractTodoComments(content, filePath) {
  const lines = content.split("\n");
  const issues = [];
  const regex = /\b(TODO|FIXME|HACK|XXX)\b.*/gi;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // 只检查注释行（// 或 /* 或 # 或 --）
    const commentMatch = line.match(/\/\/|\/\*|#|--/);
    if (commentMatch) {
      const keywordMatch = line.match(regex);
      if (keywordMatch) {
        const relativePath = path.relative(ROOT, filePath);
        const title = `${keywordMatch[0]} in ${relativePath}:${i + 1}`;
        const description = `**Location**: \`${relativePath}:${i + 1}\`\n\n${line.trim()}\n\nThis issue is limited only to the creator of this issue. This means that only the issue author can attempt to solve this issue.`;
        issues.push({
          title,
          description,
          severity: "low",
        });
      }
    }
  }
  return issues;
}

/**
 * 简单启发式：检测是否有对应的测试文件缺失
 * 例如 src/foo.ts 对应 src/__tests__/foo.test.ts 或 src/foo.test.ts
 */
function detectMissingTests(files) {
  const issues = [];
  const srcFiles = files.filter((f) => !f.includes("__tests__") && !f.match(/\.test\.|spec\./));
  const testFiles = files.filter((f) => f.includes("__tests__") || f.match(/\.test\.|spec\./));

  for (const src of srcFiles) {
    // 跳过非模块文件（如配置文件、样式、prisma schema 等）
    const ext = path.extname(src);
    if (![".ts", ".tsx", ".js", ".jsx"].includes(ext)) continue;
    const basename = path.basename(src, ext);
    const dir = path.dirname(src);
    // 检查常见测试路径
    const possibleTests = [
      path.join(dir, `__tests__`, `${basename}.test${ext}`),
      path.join(dir, `__tests__`, `${basename}.spec${ext}`),
      path.join(dir, `${basename}.test${ext}`),
      path.join(dir, `${basename}.spec${ext}`),
    ];
    const hasTest = possibleTests.some((p) => files.includes(p));
    if (!hasTest) {
      const relativePath = path.relative(ROOT, src);
      issues.push({
        title: `Missing test file for ${relativePath}`,
        description: `**File**: \`${relativePath}\`\n\nThis module has no corresponding test file. Consider adding tests for better coverage.\n\nThis issue is limited only to the creator of this issue. This means that only the issue author can attempt to solve this issue.`,
        severity: "low",
      });
    }
  }
  return issues;
}

/** 主流程 */
function main() {
  console.log("🔍 Detecting low-hanging fruit in the codebase...\n");

  let allFiles = [];
  for (const dir of SCAN_DIRS) {
    const fullDir = path.join(ROOT, dir);
    if (fs.existsSync(fullDir)) {
      allFiles = allFiles.concat(collectFiles(fullDir));
    }
  }

  let allIssues = [];

  // 提取 TODO 注释
  for (const file of allFiles) {
    try {
      const content = fs.readFileSync(file, "utf-8");
      const todoIssues = extractTodoComments(content, file);
      allIssues = allIssues.concat(todoIssues);
    } catch (err) {
      console.error(`⚠️  Could not read ${file}: ${err.message}`);
    }
  }

  // 检测缺失测试
  const testIssues = detectMissingTests(allFiles);
  allIssues = allIssues.concat(testIssues);

  // 输出结果
  if (allIssues.length === 0) {
    console.log("🎉 No obvious low-hanging fruit found. Codebase looks clean!");
    return;
  }

  console.log(`📋 Found ${allIssues.length} potential low-hanging fruit issue(s):\n`);

  allIssues.forEach((issue, index) => {
    console.log(`--- Issue #${index + 1} ---`);
    console.log(`Title: ${issue.title}`);
    console.log(`Severity: ${issue.severity}`);
    console.log(`Description:\n${issue.description}`);
    console.log("\n");
  });

  // 可选：写入 JSON 报告供 CI 使用
  const reportPath = path.join(ROOT, "low-hanging-fruit-report.json");
  fs.writeFileSync(reportPath, JSON.stringify(allIssues, null, 2));
  console.log(`📁 Report saved to ${reportPath}\n`);
}

main();
